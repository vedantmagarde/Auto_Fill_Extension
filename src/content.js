(function (g) {
  if (g.__AF_LOADED) return;
  g.__AF_LOADED = true;
  const AF = g.AF;
  const HOST = location.hostname || 'local';

  const DEFAULT_SETTINGS = {
    overwrite: false,
    highlight: true,
    learn: true,
    floatingWidget: false,
    autoAttachResume: true,
    blockedHosts: [],
  };

  function getWidgetConfig() {
    return new Promise((resolve) => {
      chrome.runtime.sendMessage({ type: 'get-widget-config' }, (res) => {
        if (chrome.runtime.lastError || !res) {
          resolve({ floatingWidget: false, blockedHosts: [], activeProfileName: 'Default', pendingCount: 0 });
          return;
        }
        resolve(res);
      });
    });
  }

  function isHostBlocked(settings) {
    const list = Array.isArray(settings?.blockedHosts) ? settings.blockedHosts : [];
    return list.some((h) => h && (HOST === h || HOST.endsWith('.' + h)));
  }

  function deepQueryAll(root, selector, out = []) {
    try {
      root.querySelectorAll(selector).forEach((n) => out.push(n));
    } catch {}
    const all = root.querySelectorAll('*');
    for (let i = 0; i < all.length; i++) {
      if (all[i].shadowRoot) deepQueryAll(all[i].shadowRoot, selector, out);
    }
    return out;
  }

  const SKIP_TYPES = new Set(['hidden', 'password', 'submit', 'button', 'image', 'reset', 'search', 'range', 'color']);

  function isVisible(el) {
    if (!el || !el.isConnected) return false;
    const r = el.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) return false;
    const cs = getComputedStyle(el);
    return cs.visibility !== 'hidden' && cs.display !== 'none' && cs.opacity !== '0';
  }

  function isFileInputVisibleOrWrapped(el) {
    if (!el || !el.isConnected) return false;
    if (isVisible(el)) return true;
    const dropzone = el.closest('label, [data-automation-id*="upload"], [class*="upload"], [class*="drop"], .field, .form-field');
    return !!(dropzone && isVisible(dropzone));
  }

  function isSearchField(el) {
    if (!el || !(el instanceof HTMLElement)) return false;
    const type = (el.getAttribute('type') || '').toLowerCase();
    const role = (el.getAttribute('role') || '').toLowerCase();
    const hint = (el.getAttribute('enterkeyhint') || '').toLowerCase();
    if (type === 'search' || role === 'searchbox' || hint === 'search') return true;
    if (el.closest && el.closest('[role="search"], search')) return true;
    const nameOrId = ((el.getAttribute('name') || '') + ' ' + (el.id || '')).trim();
    if (/\b(q|search_query|searchquery)\b/i.test(nameOrId)) return true;
    if (el.closest && el.closest('header, nav, [role="banner"], [role="navigation"]')) {
      const labelHint = (
        (el.getAttribute('aria-label') || '') + ' ' +
        (el.getAttribute('placeholder') || '') + ' ' +
        nameOrId
      ).toLowerCase();
      if (/\b(search|find|ask|filter|lookup)\b/.test(labelHint)) return true;
    }
    return false;
  }

  function isComboboxInput(el) {
    const role = (el.getAttribute('role') || '').toLowerCase();
    const ac = (el.getAttribute('aria-autocomplete') || '').toLowerCase();
    const hasPopup = (el.getAttribute('aria-haspopup') || '').toLowerCase();
    if (role === 'combobox' || hasPopup === 'listbox' || ac === 'list' || ac === 'both') return true;
    return !!(el.closest && el.closest('[class*="select__input"], .react-select, [data-baseweb="select"]'));
  }

  function getPageMeta() {
    const meta = { company: '', role: '' };
    const ogSite = document.querySelector('meta[property="og:site_name"]')?.getAttribute('content');
    const h1 = document.querySelector('h1')?.textContent?.trim();
    const title = document.title || '';
    if (ogSite && ogSite.length < 60) meta.company = ogSite.trim();
    else {
      const m = title.match(/\bat\s+([^|\-–—]+)/i) || title.match(/[-–|]\s*([^|\-–—]+)$/);
      if (m) meta.company = m[1].trim();
    }
    if (h1 && h1.length < 100 && !/application|apply|form/i.test(h1)) meta.role = h1;
    else if (title) {
      const parts = title.split(/\s+[-–|]\s+/);
      if (parts[0] && parts[0].length < 90) meta.role = parts[0].trim();
    }
    return meta;
  }

  function collectFields() {
    const fields = [];
    const seenRadioGroups = new Set();
    const seenCheckGroups = new Set();
    const seenElements = new WeakSet();

    deepQueryAll(document, 'input, textarea, select').forEach((el) => {
      if (seenElements.has(el)) return;
      const type = (el.getAttribute('type') || el.tagName).toLowerCase();
      if (el.disabled || el.readOnly) return;

      if (type === 'file') {
        if (!isFileInputVisibleOrWrapped(el)) return;
        seenElements.add(el);
        fields.push({ kind: 'file', el, type: 'file', info: AF.getLabel(el) });
        return;
      }

      if (type === 'radio') {
        const name = el.name;
        if (!name) return;
        const formKey = (el.form ? (el.form.id || 'f') : '') + ':' + name;
        if (seenRadioGroups.has(formKey)) return;
        seenRadioGroups.add(formKey);
        const scope = el.form || el.getRootNode();
        const radios = Array.from(scope.querySelectorAll('input[type="radio"]')).filter((r) => r.name === name);
        radios.forEach((r) => seenElements.add(r));
        if (!radios.some(isVisible) && !radios.some((r) => r.labels && r.labels[0] && isVisible(r.labels[0]))) return;
        fields.push({
          kind: 'radio',
          el: radios[0],
          radios,
          info: groupInfo(radios[0]),
          options: radios.map((r) => ({ text: (r.labels && r.labels[0] && r.labels[0].textContent) || r.value, value: r.value })),
        });
        return;
      }

      if (type === 'checkbox') {
        if (!isVisible(el) && !(el.labels && el.labels[0] && isVisible(el.labels[0]))) return;
        const container = el.closest('fieldset, [role="group"], [role="listitem"], [data-automation-id="questionItem"], .form-group, .field, .question');
        const siblings = container ? Array.from(container.querySelectorAll('input[type="checkbox"]')).filter((c) => !c.disabled) : [el];
        if (siblings.length > 1 && container) {
          if (seenCheckGroups.has(container)) return;
          seenCheckGroups.add(container);
          siblings.forEach((c) => seenElements.add(c));
          fields.push({
            kind: 'checkgroup',
            el: container,
            boxes: siblings,
            info: groupInfo(siblings[0]),
            options: siblings.map((c) => ({ text: (c.labels && c.labels[0] && c.labels[0].textContent) || c.value, value: c.value })),
          });
        } else {
          seenElements.add(el);
          fields.push({ kind: 'checkbox', el, type: 'checkbox', info: AF.getLabel(el) });
        }
        return;
      }

      if (SKIP_TYPES.has(type) || isSearchField(el)) return;
      if (!isVisible(el)) return;
      seenElements.add(el);

      if (el.tagName === 'SELECT') {
        fields.push({ kind: 'select', el, type: 'select', info: AF.getLabel(el) });
      } else if (isComboboxInput(el)) {
        fields.push({ kind: 'combobox', el, inputEl: el, type: 'combobox', info: AF.getLabel(el) });
      } else {
        fields.push({ kind: 'text', el, type, info: AF.getLabel(el) });
      }
    });

    deepQueryAll(document, '[role="radiogroup"]').forEach((group) => {
      const radios = Array.from(group.querySelectorAll('[role="radio"]'));
      if (!radios.length || !isVisible(group)) return;
      if (radios.some((r) => r.tagName === 'INPUT')) return;
      fields.push({
        kind: 'ariaradio',
        el: group,
        radios,
        info: AF.getLabel(group),
        options: radios.map((r) => ({
          text: r.getAttribute('aria-label') || r.getAttribute('data-value') || r.textContent,
          value: r.getAttribute('data-value') || '',
        })),
      });
    });

    deepQueryAll(document, '[role="combobox"], [aria-haspopup="listbox"]').forEach((el) => {
      if (seenElements.has(el) || el.tagName === 'INPUT' || el.tagName === 'SELECT' || !isVisible(el) || isSearchField(el)) return;
      if (el.closest('[role="combobox"]') && el.closest('[role="combobox"]') !== el) return;
      const innerInput = el.querySelector('input');
      if (innerInput) seenElements.add(innerInput);
      seenElements.add(el);
      fields.push({
        kind: 'combobox',
        el,
        inputEl: innerInput || null,
        type: 'combobox',
        info: AF.getLabel(el),
      });
    });

    deepQueryAll(document, '[role="group"], [role="listitem"]').forEach((group) => {
      if (seenCheckGroups.has(group)) return;
      const boxes = Array.from(group.querySelectorAll('[role="checkbox"]'));
      if (!boxes.length || !isVisible(group) || boxes.some((b) => b.tagName === 'INPUT')) return;
      seenCheckGroups.add(group);
      if (boxes.length === 1) {
        fields.push({ kind: 'ariacheckbox', el: boxes[0], info: AF.getLabel(boxes[0]) });
      } else {
        fields.push({
          kind: 'ariacheckgroup',
          el: group,
          boxes,
          info: AF.getLabel(group),
          options: boxes.map((b) => ({
            text: b.getAttribute('aria-label') || b.getAttribute('data-value') || b.textContent,
            value: b.getAttribute('data-value') || '',
          })),
        });
      }
    });

    deepQueryAll(document, '[contenteditable="true"], [contenteditable=""]').forEach((el) => {
      if (seenElements.has(el) || !isVisible(el)) return;
      if (el.parentElement && el.parentElement.closest('[contenteditable="true"], [contenteditable=""]')) return;
      const rect = el.getBoundingClientRect();
      if (rect.height < 24 || rect.width < 60) return;
      seenElements.add(el);
      fields.push({ kind: 'richtext', el, type: 'textarea', info: AF.getLabel(el) });
    });

    return fields;
  }

  function groupInfo(el) {
    const holder = el.closest('fieldset, [role="radiogroup"], [role="group"], [role="listitem"], [data-automation-id="questionItem"], .form-group, .field, .question, .application-question');
    const info = holder ? AF.getLabel(holder) : AF.getLabel(el);
    if (holder && holder.tagName === 'FIELDSET') {
      const lg = holder.querySelector('legend');
      if (lg) info.label = lg.textContent.replace(/\s+/g, ' ').trim();
    }
    if (!info.label) {
      let n = el.parentElement;
      for (let i = 0; i < 4 && n && !info.label; i++, n = n.parentElement) {
        const p = n.previousElementSibling;
        if (p && p.textContent.trim().length < 200) info.label = p.textContent.replace(/\s+/g, ' ').trim();
      }
    }
    info.nameId = el.name || '';
    return info;
  }

  // React overrides element `.value`; invoke the native prototype setter so framework state updates.
  function setNativeValue(el, value) {
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype
      : el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
    el.focus({ preventScroll: true });
    if (setter) setter.call(el, value);
    else el.value = value;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    el.dispatchEvent(new Event('blur', { bubbles: true }));
  }

  const userTouchedSelects = new WeakSet();

  function hasValue(f) {
    if (f.kind === 'text') return !!f.el.value.trim();
    if (f.kind === 'richtext') return !!f.el.textContent.trim();
    if (f.kind === 'file') return !!(f.el.files && f.el.files.length > 0);
    if (f.kind === 'select') {
      if (f.el.selectedIndex > 0 && !!f.el.value) return true;
      if (f.el.selectedIndex === 0 && userTouchedSelects.has(f.el)) return true;
      const opt0 = f.el.options[0];
      if (!opt0) return false;
      const t0 = (opt0.textContent || '').trim();
      return !!opt0.value && !/^(-+|select|choose|pick|please|none|--)/i.test(t0) && userTouchedSelects.has(f.el);
    }
    if (f.kind === 'combobox') {
      if (f.inputEl && f.inputEl.value.trim()) return true;
      const txt = (f.el.textContent || '').trim();
      return !!txt && !/^(select|choose|pick|search|none|-+)/i.test(txt) && txt !== f.info.placeholder;
    }
    if (f.kind === 'checkbox') return !!f.el.checked;
    if (f.kind === 'ariacheckbox') return f.el.getAttribute('aria-checked') === 'true';
    if (f.kind === 'checkgroup') return f.boxes.some((b) => b.checked);
    if (f.kind === 'ariacheckgroup') return f.boxes.some((b) => b.getAttribute('aria-checked') === 'true');
    if (f.kind === 'radio') return f.radios.some((r) => r.checked);
    if (f.kind === 'ariaradio') return f.radios.some((r) => r.getAttribute('aria-checked') === 'true');
    return false;
  }

  function parseDateParts(value) {
    const s = String(value || '').trim();
    let m = s.match(/^(\d{4})-(\d{1,2})(?:-(\d{1,2}))?$/);
    if (m) return { y: m[1], m: m[2].padStart(2, '0'), d: (m[3] || '01').padStart(2, '0') };
    m = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
    if (m) {
      const a = Number(m[1]), b = Number(m[2]);
      const day = a > 12 ? a : b > 12 ? b : a;
      const mon = a > 12 ? b : b > 12 ? a : b;
      return { y: m[3], m: String(mon).padStart(2, '0'), d: String(day).padStart(2, '0') };
    }
    const parsed = new Date(s);
    if (!isNaN(parsed)) return { y: String(parsed.getFullYear()), m: String(parsed.getMonth() + 1).padStart(2, '0'), d: String(parsed.getDate()).padStart(2, '0') };
    return null;
  }

  function formatFor(el, type, value) {
    if (type === 'date') {
      const p = parseDateParts(value);
      return p ? `${p.y}-${p.m}-${p.d}` : '';
    }
    if (type === 'month') {
      const p = parseDateParts(value);
      return p ? `${p.y}-${p.m}` : '';
    }
    if (type === 'number') {
      const m = String(value).match(/-?\d+(\.\d+)?/);
      return m ? m[0] : '';
    }
    if (type === 'tel' && el.maxLength > 0 && value.length > el.maxLength) {
      return value.replace(/\D/g, '').slice(-el.maxLength);
    }
    return value;
  }

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  function clickLikeUser(el) {
    el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    el.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true }));
    el.click();
  }

  function findOpenListboxOptions(trigger) {
    const controlledId = trigger.getAttribute('aria-controls') || trigger.getAttribute('aria-owns');
    const containers = [];
    if (controlledId) {
      controlledId.split(/\s+/).forEach((id) => {
        const node = document.getElementById(id);
        if (node) containers.push(node);
      });
    }
    if (!containers.length) {
      deepQueryAll(document, '[role="listbox"], .select__menu-list, [data-baseweb="menu"], [data-automation-id="selectWidgetDropdown"]').forEach((c) => {
        if (isVisible(c)) containers.push(c);
      });
    }
    const opts = [];
    for (const c of containers) {
      c.querySelectorAll('[role="option"], .select__option, li[data-value]').forEach((o) => {
        if (!isVisible(o)) return;
        const text = (o.textContent || o.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim();
        const val = o.getAttribute('data-value') || text;
        if (text && !/^no options$/i.test(text)) opts.push({ el: o, text, value: val });
      });
    }
    return opts;
  }

  async function applyCombobox(f, value) {
    const trigger = f.el;
    trigger.focus({ preventScroll: true });
    clickLikeUser(trigger);

    let opts = [];
    for (let t = 0; t < 8; t++) {
      await sleep(55);
      opts = findOpenListboxOptions(trigger);
      if (opts.length) break;
    }

    let idx = opts.length ? AF.pickOption(opts, value) : -1;
    if (idx < 0 && f.inputEl) {
      setNativeValue(f.inputEl, value);
      for (let t = 0; t < 8; t++) {
        await sleep(60);
        opts = findOpenListboxOptions(trigger);
        if (opts.length) {
          idx = AF.pickOption(opts, value);
          if (idx >= 0) break;
        }
      }
    }

    if (idx < 0) {
      trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      return false;
    }
    clickLikeUser(opts[idx].el);
    return true;
  }

  const undoStack = [];

  function captureSnapshot(f) {
    if (f.kind === 'text') return { kind: 'text', el: f.el, prevValue: f.el.value };
    if (f.kind === 'richtext') return { kind: 'richtext', el: f.el, prevHtml: f.el.innerHTML };
    if (f.kind === 'select') return { kind: 'select', el: f.el, prevIndex: f.el.selectedIndex, prevValue: f.el.value };
    if (f.kind === 'checkbox') return { kind: 'checkbox', el: f.el, prevChecked: f.el.checked };
    if (f.kind === 'radio') return { kind: 'radio', radios: f.radios, prevIndex: f.radios.findIndex((r) => r.checked) };
    if (f.kind === 'ariaradio') return { kind: 'ariaradio', radios: f.radios, prevIndex: f.radios.findIndex((r) => r.getAttribute('aria-checked') === 'true') };
    if (f.kind === 'checkgroup') return { kind: 'checkgroup', boxes: f.boxes, prevStates: f.boxes.map((b) => b.checked) };
    if (f.kind === 'ariacheckgroup') return { kind: 'ariacheckgroup', boxes: f.boxes, prevStates: f.boxes.map((b) => b.getAttribute('aria-checked') === 'true') };
    if (f.kind === 'ariacheckbox') return { kind: 'ariacheckbox', el: f.el, prevChecked: f.el.getAttribute('aria-checked') === 'true' };
    return null;
  }

  function undoLastFill() {
    const batch = undoStack.pop();
    if (!batch || !batch.length) {
      updateWidget({ lastStatus: 'Nothing to undo' });
      return 0;
    }
    let restored = 0;
    for (const s of batch) {
      try {
        if (s.kind === 'text') setNativeValue(s.el, s.prevValue);
        else if (s.kind === 'richtext') { s.el.innerHTML = s.prevHtml; s.el.dispatchEvent(new Event('input', { bubbles: true })); }
        else if (s.kind === 'select') { s.el.selectedIndex = s.prevIndex; s.el.dispatchEvent(new Event('change', { bubbles: true })); }
        else if (s.kind === 'checkbox') { if (s.el.checked !== s.prevChecked) s.el.click(); }
        else if (s.kind === 'radio') {
          if (s.prevIndex >= 0) s.radios[s.prevIndex].click();
          else s.radios.forEach((r) => { r.checked = false; r.dispatchEvent(new Event('change', { bubbles: true })); });
        } else if (s.kind === 'ariaradio' && s.prevIndex >= 0) {
          clickLikeUser(s.radios[s.prevIndex]);
        } else if (s.kind === 'checkgroup') {
          s.boxes.forEach((b, i) => { if (b.checked !== s.prevStates[i]) b.click(); });
        } else if (s.kind === 'ariacheckbox') {
          const cur = s.el.getAttribute('aria-checked') === 'true';
          if (cur !== s.prevChecked) clickLikeUser(s.el);
        }
        restored++;
      } catch {}
    }
    clearMarks();
    updateWidget({ lastStatus: `Undid ${restored} field${restored === 1 ? '' : 's'}` });
    return restored;
  }

  const TRUTH_YES = /^(yes|true|1|checked|agree|i agree)$/i;
  const TRUTH_NO = /^(no|false|0|unchecked|decline)$/i;

  async function applyValue(f, value) {
    if (f.kind === 'text') {
      const v = formatFor(f.el, f.type, value);
      if (!v) return false;
      setNativeValue(f.el, v);
      return true;
    }
    if (f.kind === 'richtext') {
      f.el.focus({ preventScroll: true });
      try {
        document.execCommand('selectAll', false, null);
        document.execCommand('insertText', false, value);
      } catch {
        f.el.textContent = value;
      }
      if (!f.el.textContent.trim()) f.el.textContent = value;
      f.el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: value }));
      f.el.dispatchEvent(new Event('blur', { bubbles: true }));
      return true;
    }
    if (f.kind === 'select') {
      const opts = Array.from(f.el.options).map((o) => ({ text: o.textContent, value: o.value }));
      const i = AF.pickOption(opts, value);
      if (i < 0) return false;
      setNativeValue(f.el, f.el.options[i].value);
      return true;
    }
    if (f.kind === 'combobox') {
      return applyCombobox(f, value);
    }
    if (f.kind === 'checkbox') {
      const want = TRUTH_YES.test(String(value).trim()) ? true : TRUTH_NO.test(String(value).trim()) ? false : null;
      if (want === null) return false;
      if (f.el.checked !== want) f.el.click();
      return true;
    }
    if (f.kind === 'ariacheckbox') {
      const want = TRUTH_YES.test(String(value).trim()) ? true : TRUTH_NO.test(String(value).trim()) ? false : null;
      if (want === null) return false;
      const cur = f.el.getAttribute('aria-checked') === 'true';
      if (cur !== want) clickLikeUser(f.el);
      return true;
    }
    if (f.kind === 'checkgroup' || f.kind === 'ariacheckgroup') {
      const indices = AF.pickMultiOptions(f.options, value);
      if (!indices.length) return false;
      indices.forEach((idx) => {
        const box = f.boxes[idx];
        const isChecked = f.kind === 'checkgroup' ? box.checked : box.getAttribute('aria-checked') === 'true';
        if (!isChecked) {
          if (f.kind === 'checkgroup' && box.labels && box.labels[0]) box.labels[0].click();
          else clickLikeUser(box);
        }
      });
      return true;
    }
    if (f.kind === 'radio' || f.kind === 'ariaradio') {
      const i = AF.pickOption(f.options, value);
      if (i < 0) return false;
      const r = f.radios[i];
      if (f.kind === 'radio' && r.labels && r.labels[0]) r.labels[0].click();
      else clickLikeUser(r);
      if (f.kind === 'radio' && !r.checked) {
        r.checked = true;
        r.dispatchEvent(new Event('change', { bubbles: true }));
      }
      return true;
    }
    return false;
  }

  const COLORS = { ok: '#16a34a', check: '#eab308', manual: '#ef4444' };

  function mark(f, kind, title) {
    const el = f.kind === 'radio'
      ? (f.radios[0].closest('fieldset, [role="radiogroup"], div') || f.el)
      : (f.kind === 'file' && !isVisible(f.el) ? (f.el.closest('label, [data-automation-id*="upload"], [class*="upload"], [class*="drop"]') || f.el) : f.el);
    if (!el.hasAttribute('data-af-outline')) el.setAttribute('data-af-outline', el.style.outline || '');
    if (!el.hasAttribute('data-af-title')) el.setAttribute('data-af-title', el.getAttribute('title') ?? '__NONE__');
    el.style.outline = `2px solid ${COLORS[kind]}`;
    el.style.outlineOffset = '2px';
    el.setAttribute('data-af-mark', kind);
    if (title) el.title = title;
  }

  function clearMarks() {
    deepQueryAll(document, '[data-af-mark]').forEach((el) => {
      el.style.outline = el.getAttribute('data-af-outline') || '';
      el.style.outlineOffset = '';
      const origTitle = el.getAttribute('data-af-title');
      if (origTitle === '__NONE__') el.removeAttribute('title');
      else if (origTitle !== null) el.setAttribute('title', origTitle);
      el.removeAttribute('data-af-outline');
      el.removeAttribute('data-af-title');
      el.removeAttribute('data-af-mark');
    });
  }

  let manualNavIdx = 0;
  function focusNextManual() {
    const targets = deepQueryAll(document, '[data-af-mark="manual"], [data-af-mark="check"]').filter(isVisible);
    if (!targets.length) {
      updateWidget({ lastStatus: 'No flagged fields left' });
      return 0;
    }
    const target = targets[manualNavIdx % targets.length];
    manualNavIdx++;
    target.scrollIntoView({ behavior: 'smooth', block: 'center' });
    const focusable = target.matches('input,textarea,select,[contenteditable],[role="combobox"]')
      ? target
      : target.querySelector('input,textarea,select,[contenteditable],[role="combobox"],[role="radio"]');
    if (focusable) focusable.focus({ preventScroll: true });
    return targets.length;
  }

  const filledByUs = new WeakMap();

  function attachResumeToInput(f, resume) {
    if (!resume || !resume.bytes) return { ok: false };
    const labelText = AF.norm(AF.displayLabel(f.info) + ' ' + f.info.nameId + ' ' + (f.el.getAttribute('accept') || ''));
    if (/\b(cover letter|photo|image|transcript|id card|passport)\b/.test(labelText)) return { ok: false };
    if (!/\b(resume|cv|curriculum|document|attach|upload|pdf)\b/.test(labelText) && !/pdf/.test(f.el.getAttribute('accept') || '')) {
      return { ok: false };
    }
    const file = new File([new Uint8Array(resume.bytes)], resume.name, { type: resume.type || 'application/pdf' });
    const dt = new DataTransfer();
    dt.items.add(file);
    f.el.files = dt.files;
    f.el.dispatchEvent(new Event('input', { bubbles: true }));
    f.el.dispatchEvent(new Event('change', { bubbles: true }));
    return { ok: true, name: resume.name };
  }

  // Payload is injected directly by background.js on explicit Fill so PII is never cached in tabs.
  async function fill(payload) {
    if (!payload) return { frame: HOST, filled: [], check: [], manual: [] };
    const cfg = { ...DEFAULT_SETTINGS, ...(payload.settings || {}) };
    const activeProfile = payload.activeProfile || { fields: {}, experiences: [], educations: [] };
    const rules = payload.rules || [];
    const resume = payload.resume || null;
    const result = { frame: HOST, filled: [], check: [], manual: [], profileName: activeProfile.name || 'Default' };
    const sensitiveKeys = new Set(g.AF_FIELDS.filter((f) => f.sensitive).map((f) => f.key));
    const pageMeta = getPageMeta();
    const undoBatch = [];
    const seenRepeatingContainers = new Map();

    for (const f of collectFields()) {
      const label = AF.displayLabel(f.info);
      if (g.AF_SECRET.test(AF.norm(label + ' ' + f.info.nameId))) continue;
      if (hasValue(f) && !cfg.overwrite) continue;

      if (f.kind === 'file') {
        if (cfg.autoAttachResume !== false && resume) {
          try {
            const attached = attachResumeToInput(f, resume);
            if (attached.ok) {
              result.filled.push(`${label || 'Resume'} → ${attached.name}`);
              if (cfg.highlight) mark(f, 'ok', `AutoFill: attached ${attached.name}`);
              continue;
            }
          } catch {}
        }
        result.manual.push((label || 'File upload') + ' (upload manually)');
        if (cfg.highlight) mark(f, 'manual', 'AutoFill: please attach file');
        continue;
      }

      const learned = AF.matchRule(f.info, rules, HOST);
      const dict = AF.classify(f.info, f.type);

      let entryIndex = AF.detectEntryIndex(f.info);
      if (entryIndex === 0 && dict && ['current_company', 'current_title', 'exp_start_date', 'exp_end_date', 'exp_description', 'university', 'highest_degree', 'major', 'graduation_year', 'gpa'].includes(dict.key)) {
        const container = f.el.closest('fieldset, section, [data-automation-id*="experience"], [data-automation-id*="education"], .experience-item, .education-item');
        if (container) {
          const list = seenRepeatingContainers.get(dict.key) || [];
          let pos = list.indexOf(container);
          if (pos === -1) {
            pos = list.length;
            list.push(container);
            seenRepeatingContainers.set(dict.key, list);
          }
          entryIndex = pos;
        }
      }

      let pick = null;
      if (learned && (!dict || learned.confidence >= dict.confidence - 0.05)) {
        const r = learned.rule;
        const rawVal = r.key ? AF.valueFor(r.key, activeProfile, entryIndex) : r.value;
        pick = {
          key: r.key || null,
          value: AF.renderTemplate(rawVal, activeProfile, pageMeta),
          confidence: learned.confidence,
          source: 'learned',
        };
      } else if (dict) {
        const rawVal = AF.valueFor(dict.key, activeProfile, entryIndex);
        pick = {
          key: dict.key,
          value: AF.renderTemplate(rawVal, activeProfile, pageMeta),
          confidence: dict.confidence,
          source: dict.source,
        };
      }

      if (!pick || pick.confidence < 0.55 || !pick.value) {
        result.manual.push(label || '(unlabelled field)');
        if (cfg.highlight) mark(f, 'manual', 'AutoFill: please fill this one yourself — I will learn it');
        continue;
      }
      if (pick.key && sensitiveKeys.has(pick.key)) {
        result.manual.push(label + ' (sensitive – fill yourself)');
        if (cfg.highlight) mark(f, 'manual', 'AutoFill: sensitive question, not filled automatically');
        continue;
      }

      const snap = captureSnapshot(f);
      let ok = false;
      try {
        ok = await applyValue(f, pick.value);
      } catch {
        ok = false;
      }

      if (!ok) {
        result.manual.push(label);
        if (cfg.highlight) mark(f, 'manual', 'AutoFill: could not set this field');
        continue;
      }

      if (snap) undoBatch.push(snap);
      (f.radios || f.boxes || [f.el]).forEach((el) => filledByUs.set(el, { key: pick.key, value: pick.value }));
      filledByUs.set(f.el, { key: pick.key, value: pick.value });

      const sure = pick.confidence >= 0.8;
      (sure ? result.filled : result.check).push(`${label} → ${pick.value.length > 40 ? pick.value.slice(0, 40) + '…' : pick.value}`);
      if (cfg.highlight) mark(f, sure ? 'ok' : 'check', `AutoFill (${pick.source}, ${Math.round(pick.confidence * 100)}%)`);
    }

    if (undoBatch.length) undoStack.push(undoBatch);
    updateWidget({
      lastStatus: `Filled ${result.filled.length + result.check.length} · ${result.manual.length} left`,
      profileName: result.profileName,
    });
    return result;
  }

  function isEditorOrSheet(el) {
    if (HOST === 'docs.google.com' && !location.pathname.startsWith('/forms/')) return true;
    if (el && el.closest && el.closest('[role="grid"], [role="gridcell"], [role="application"]')) return true;
    return false;
  }

  function remember(el, value, info, kindHint) {
    if (isSearchField(el) || isEditorOrSheet(el)) return;
    const label = AF.displayLabel(info);
    const sig = AF.signature(label);
    value = String(value || '').trim();
    if (!sig || !value || value.length > 3000) return;
    if (g.AF_SECRET.test(AF.norm(label + ' ' + info.nameId))) return;
    if (g.AF_OTHER_PERSON.test(AF.norm(info.context || ''))) return;

    const prev = filledByUs.get(el);
    if (prev && (prev.value === value || AF.pickOption([{ text: value, value }], prev.value) === 0)) return;

    const dict = AF.classify(info, el.type);
    const guessKey = dict && dict.confidence >= 0.55 ? dict.key : '';

    chrome.runtime.sendMessage({
      type: 'remember-pending',
      item: {
        id: Date.now() + Math.random().toString(36).slice(2, 7),
        sig,
        label,
        value,
        host: HOST,
        guessKey,
        correction: !!prev,
        kind: kindHint || 'text',
        time: Date.now(),
      },
    });
  }

  document.addEventListener('change', (e) => {
    if (!e.isTrusted) return;
    const el = e.composedPath ? e.composedPath()[0] : e.target;
    if (!(el instanceof HTMLElement) || !el.matches('input, textarea, select')) return;
    const type = (el.getAttribute('type') || '').toLowerCase();
    if (SKIP_TYPES.has(type) || type === 'file') return;
    if (el.tagName === 'SELECT') userTouchedSelects.add(el);
    if (type === 'radio') {
      const info = groupInfo(el);
      const text = (el.labels && el.labels[0] && el.labels[0].textContent) || el.value;
      remember(el, text, info, 'choice');
      return;
    }
    if (type === 'checkbox') {
      const container = el.closest('fieldset, [role="group"], [role="listitem"], [data-automation-id="questionItem"], .form-group, .field, .question');
      const siblings = container ? Array.from(container.querySelectorAll('input[type="checkbox"]')) : [el];
      if (siblings.length > 1 && container) {
        const picked = siblings
          .filter((b) => b.checked)
          .map((b) => ((b.labels && b.labels[0] && b.labels[0].textContent) || b.value).trim())
          .filter(Boolean)
          .join(', ');
        if (picked) remember(container, picked, groupInfo(el), 'choice');
      } else {
        remember(el, el.checked ? 'Yes' : 'No', AF.getLabel(el), 'choice');
      }
      return;
    }
    const value = el.tagName === 'SELECT' ? (el.options[el.selectedIndex] || {}).textContent : el.value;
    remember(el, value, AF.getLabel(el), el.tagName === 'SELECT' ? 'choice' : 'text');
  }, true);

  document.addEventListener('blur', (e) => {
    if (!e.isTrusted) return;
    const el = e.composedPath ? e.composedPath()[0] : e.target;
    if (!(el instanceof HTMLElement)) return;
    if (el.getAttribute('contenteditable') === 'true' || el.getAttribute('contenteditable') === '') {
      const text = (el.textContent || '').trim();
      if (text) remember(el, text, AF.getLabel(el), 'text');
    }
  }, true);

  document.addEventListener('click', (e) => {
    if (!e.isTrusted) return;
    const path = e.composedPath ? e.composedPath() : [e.target];
    const radio = path.find((n) => n instanceof HTMLElement && n.getAttribute('role') === 'radio');
    if (radio) {
      const group = radio.closest('[role="radiogroup"]');
      if (!group) return;
      const text = radio.getAttribute('aria-label') || radio.getAttribute('data-value') || radio.textContent;
      setTimeout(() => remember(group, text, AF.getLabel(group), 'choice'), 0);
      return;
    }
    const option = path.find((n) => n instanceof HTMLElement && n.getAttribute('role') === 'option');
    if (option) {
      const listbox = option.closest('[role="listbox"]');
      const trigger = listbox?.id
        ? document.querySelector(`[aria-controls~="${CSS.escape(listbox.id)}"], [aria-owns~="${CSS.escape(listbox.id)}"]`)
        : document.activeElement;
      const text = (option.getAttribute('aria-label') || option.textContent || '').trim();
      if (trigger && text) setTimeout(() => remember(trigger, text, AF.getLabel(trigger), 'choice'), 20);
    }
  }, true);

  let widgetHost = null;
  let widgetShadow = null;
  let widgetDismissed = false;

  function ensureWidget() {
    if (window !== window.top || widgetDismissed) return null;
    if (widgetHost && widgetHost.isConnected) return widgetShadow;
    widgetHost = document.createElement('div');
    widgetHost.id = 'af-floating-host';
    widgetHost.style.cssText = 'position:fixed;bottom:16px;right:16px;z-index:2147483647;font-family:system-ui,-apple-system,"Segoe UI",sans-serif;';
    // Closed shadow root + isTrusted checks prevent page JS from reading or triggering AutoFill.
    widgetShadow = widgetHost.attachShadow({ mode: 'closed' });
    widgetShadow.innerHTML = `
      <style>
        .pill { display:flex; align-items:center; gap:6px; background:#18181b; color:#f4f4f5; border:1px solid #3f3f46;
          border-radius:999px; padding:6px 10px; box-shadow:0 8px 24px rgba(0,0,0,.35); font-size:12px; line-height:1; }
        button { all:unset; cursor:pointer; padding:5px 9px; border-radius:999px; font-weight:600; font-size:12px; transition:background .15s; }
        button:hover { background:#27272a; }
        button.primary { background:#2563eb; color:#fff; }
        button.primary:hover { background:#1d4ed8; }
        button:disabled { opacity:.45; cursor:default; }
        .meta { color:#a1a1aa; font-size:11px; padding:0 4px; max-width:150px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
        .badge { background:#16a34a; color:#fff; border-radius:999px; padding:2px 6px; font-size:10px; font-weight:700; display:none; }
        .badge.show { display:inline-block; }
      </style>
      <div class="pill">
        <button id="af-fill" class="primary" title="Fill page (Alt+Shift+F)">AutoFill</button>
        <button id="af-undo" title="Undo last fill (Alt+Shift+Z)" disabled>Undo</button>
        <button id="af-next" title="Jump to next unfilled field (Alt+Shift+N)">Next Red</button>
        <button id="af-panel" title="Open side panel (Alt+Shift+P)">Panel</button>
        <span id="af-status" class="meta"></span>
        <span id="af-pending" class="badge" title="Learned answers waiting"></span>
        <button id="af-close" title="Hide bar on this tab">✕</button>
      </div>`;

    widgetShadow.getElementById('af-fill').addEventListener('click', (e) => {
      if (!e.isTrusted) return;
      chrome.runtime.sendMessage({ type: 'fill-self' });
    });
    widgetShadow.getElementById('af-undo').addEventListener('click', (e) => {
      if (e.isTrusted) undoLastFill();
    });
    widgetShadow.getElementById('af-next').addEventListener('click', (e) => {
      if (e.isTrusted) focusNextManual();
    });
    widgetShadow.getElementById('af-panel').addEventListener('click', (e) => {
      if (!e.isTrusted) return;
      chrome.runtime.sendMessage({ type: 'open-sidepanel' }, (res) => {
        if (chrome.runtime.lastError || !res?.ok) updateWidget({ lastStatus: 'Press Alt+Shift+P' });
      });
    });
    widgetShadow.getElementById('af-close').addEventListener('click', (e) => {
      if (!e.isTrusted) return;
      widgetDismissed = true;
      widgetHost.remove();
    });
    (document.body || document.documentElement).appendChild(widgetHost);
    return widgetShadow;
  }

  function updateWidget({ lastStatus, profileName, pendingCount } = {}) {
    if (window !== window.top || widgetDismissed || !widgetShadow) return;
    const undoBtn = widgetShadow.getElementById('af-undo');
    if (undoBtn) undoBtn.disabled = undoStack.length === 0;
    const statusEl = widgetShadow.getElementById('af-status');
    if (statusEl && (lastStatus || profileName)) statusEl.textContent = lastStatus || profileName;
    const badgeEl = widgetShadow.getElementById('af-pending');
    if (badgeEl && typeof pendingCount === 'number') {
      badgeEl.textContent = pendingCount ? `${pendingCount} new` : '';
      badgeEl.classList.toggle('show', pendingCount > 0);
    }
  }

  let routeObs = null;

  async function initWidget() {
    if (window !== window.top) return;
    const cfg = await getWidgetConfig();
    if (!cfg.floatingWidget || isHostBlocked(cfg)) {
      if (routeObs) { routeObs.disconnect(); routeObs = null; }
      return;
    }
    if (collectFields().length >= 2) {
      ensureWidget();
      updateWidget({ profileName: cfg.activeProfileName || 'Default', pendingCount: cfg.pendingCount || 0 });
      if (routeObs) { routeObs.disconnect(); routeObs = null; }
    }
  }

  if (window === window.top) {
    setTimeout(initWidget, 800);
    let routeTimer = null;
    routeObs = new MutationObserver(() => {
      if (widgetHost || widgetDismissed) return;
      clearTimeout(routeTimer);
      routeTimer = setTimeout(initWidget, 1000);
    });
    if (document.body) routeObs.observe(document.body, { childList: true, subtree: true });
  }

  g.__AF = { fill, undo: undoLastFill, focusNextManual, clearMarks, collectFields };
})(globalThis);
