// Content script: runs inside every page/frame. Finds fields, fills them,
// and watches what you type so it can learn.
(function (g) {
  if (g.__AF_LOADED) return;
  g.__AF_LOADED = true;
  const AF = g.AF;
  const HOST = location.hostname || 'local';

  const store = {
    get: (keys) => new Promise((r) => chrome.storage.local.get(keys, r)),
    set: (obj) => new Promise((r) => chrome.storage.local.set(obj, r)),
  };
  const DEFAULT_SETTINGS = { overwrite: false, highlight: true, learn: true };

  // ---------- finding fields (including inside shadow DOM) ----------
  function deepQueryAll(root, selector, out = []) {
    root.querySelectorAll(selector).forEach((n) => out.push(n));
    root.querySelectorAll('*').forEach((n) => n.shadowRoot && deepQueryAll(n.shadowRoot, selector, out));
    return out;
  }

  const SKIP_TYPES = new Set(['hidden', 'password', 'file', 'submit', 'button', 'image', 'reset', 'checkbox', 'search', 'range', 'color']);

  function isVisible(el) {
    if (!el.isConnected) return false;
    const r = el.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) return false;
    const cs = getComputedStyle(el);
    return cs.visibility !== 'hidden' && cs.display !== 'none';
  }

  // Returns a list of "fields": {kind, el, info, options?}
  function collectFields() {
    const fields = [];
    const seenRadioGroups = new Set();

    deepQueryAll(document, 'input, textarea, select').forEach((el) => {
      const type = (el.getAttribute('type') || el.tagName).toLowerCase();
      if (el.disabled || el.readOnly) return;
      if (type === 'radio') {
        const name = el.name;
        if (!name || seenRadioGroups.has((el.form ? 'f' : '') + name)) return;
        seenRadioGroups.add((el.form ? 'f' : '') + name);
        const scope = el.form || el.getRootNode();
        const radios = Array.from(scope.querySelectorAll('input[type="radio"]')).filter((r) => r.name === name);
        if (!radios.some(isVisible) && !radios.some((r) => r.labels && r.labels[0] && isVisible(r.labels[0]))) return;
        fields.push({ kind: 'radio', el: radios[0], radios, info: groupInfo(radios[0]),
          options: radios.map((r) => ({ text: (r.labels && r.labels[0] && r.labels[0].textContent) || r.value, value: r.value })) });
        return;
      }
      if (SKIP_TYPES.has(type)) return;
      if (!isVisible(el)) return;
      fields.push({ kind: el.tagName === 'SELECT' ? 'select' : 'text', el, type, info: AF.getLabel(el) });
    });

    // ARIA radio groups (Google Forms, Microsoft Forms, many React UIs)
    deepQueryAll(document, '[role="radiogroup"]').forEach((group) => {
      const radios = Array.from(group.querySelectorAll('[role="radio"]'));
      if (!radios.length || !isVisible(group)) return;
      if (radios.some((r) => r.tagName === 'INPUT')) return; // already handled
      fields.push({ kind: 'ariaradio', el: group, radios, info: AF.getLabel(group),
        options: radios.map((r) => ({ text: r.getAttribute('aria-label') || r.getAttribute('data-value') || r.textContent, value: r.getAttribute('data-value') || '' })) });
    });

    return fields;
  }

  // Label for a native radio group = the question, not the option text.
  function groupInfo(radio) {
    const holder = radio.closest('fieldset, [role="radiogroup"], [role="listitem"], [data-automation-id="questionItem"], .form-group, .field, .question, .application-question');
    const info = holder ? AF.getLabel(holder) : AF.getLabel(radio);
    if (holder && holder.tagName === 'FIELDSET') {
      const lg = holder.querySelector('legend');
      if (lg) info.label = lg.textContent.replace(/\s+/g, ' ').trim();
    }
    if (!info.label) {
      // text just before the first radio's wrapper
      let n = radio.parentElement;
      for (let i = 0; i < 4 && n && !info.label; i++, n = n.parentElement) {
        const p = n.previousElementSibling;
        if (p && p.textContent.trim().length < 200) info.label = p.textContent.replace(/\s+/g, ' ').trim();
      }
    }
    info.nameId = radio.name || '';
    return info;
  }

  // ---------- setting values so React/Angular/Vue notice ----------
  function setNativeValue(el, value) {
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype
      : el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
    el.focus({ preventScroll: true });
    setter.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    el.dispatchEvent(new Event('blur', { bubbles: true }));
  }

  function hasValue(f) {
    if (f.kind === 'text') return !!f.el.value.trim();
    if (f.kind === 'select') return f.el.selectedIndex > 0 && !!f.el.value;
    if (f.kind === 'radio') return f.radios.some((r) => r.checked);
    if (f.kind === 'ariaradio') return f.radios.some((r) => r.getAttribute('aria-checked') === 'true');
    return false;
  }

  function formatFor(el, type, value) {
    if (type === 'date') {
      const d = new Date(value);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(value) && !isNaN(d)) return d.toISOString().slice(0, 10);
    }
    if (type === 'number') {
      const m = String(value).match(/-?\d+(\.\d+)?/);
      return m ? m[0] : '';
    }
    if (type === 'tel' && el.maxLength > 0 && value.length > el.maxLength) return value.replace(/\D/g, '').slice(-el.maxLength);
    return value;
  }

  function applyValue(f, value) {
    if (f.kind === 'text') {
      const v = formatFor(f.el, f.type, value);
      if (!v) return false;
      setNativeValue(f.el, v);
      return true;
    }
    if (f.kind === 'select') {
      const opts = Array.from(f.el.options).map((o) => ({ text: o.textContent, value: o.value }));
      const i = AF.pickOption(opts, value);
      if (i < 0) return false;
      setNativeValue(f.el, f.el.options[i].value);
      return true;
    }
    if (f.kind === 'radio' || f.kind === 'ariaradio') {
      const i = AF.pickOption(f.options, value);
      if (i < 0) return false;
      const r = f.radios[i];
      (f.kind === 'radio' && r.labels && r.labels[0] ? r.labels[0] : r).click();
      if (f.kind === 'radio' && !r.checked) { r.checked = true; r.dispatchEvent(new Event('change', { bubbles: true })); }
      return true;
    }
    return false;
  }

  // ---------- highlighting ----------
  const COLORS = { ok: '#16a34a', check: '#eab308', manual: '#ef4444' };
  function mark(f, kind, title) {
    const el = f.kind === 'radio' ? (f.radios[0].closest('fieldset, [role="radiogroup"], div') || f.el) : f.el;
    if (!el.hasAttribute('data-af-outline')) el.setAttribute('data-af-outline', el.style.outline || '');
    el.style.outline = `2px solid ${COLORS[kind]}`;
    el.style.outlineOffset = '2px';
    el.setAttribute('data-af-mark', kind);
    if (title) el.title = title;
  }
  function clearMarks() {
    deepQueryAll(document, '[data-af-mark]').forEach((el) => {
      el.style.outline = el.getAttribute('data-af-outline') || '';
      el.style.outlineOffset = '';
      el.removeAttribute('data-af-outline');
      el.removeAttribute('data-af-mark');
    });
  }

  // ---------- main fill ----------
  const filledByUs = new WeakMap(); // el -> {key, value}

  async function fill() {
    const { profile = {}, rules = [], settings = {} } = await store.get(['profile', 'rules', 'settings']);
    const cfg = { ...DEFAULT_SETTINGS, ...settings };
    const result = { frame: HOST, filled: [], check: [], manual: [] };
    const sensitiveKeys = new Set(g.AF_FIELDS.filter((f) => f.sensitive).map((f) => f.key));

    for (const f of collectFields()) {
      const label = AF.displayLabel(f.info);
      if (g.AF_SECRET.test(AF.norm(label + ' ' + f.info.nameId))) continue;
      if (hasValue(f) && !cfg.overwrite) continue;

      // learned rules first, then the dictionary
      const learned = AF.matchRule(f.info, rules, HOST);
      const dict = AF.classify(f.info, f.type);
      let pick = null;
      if (learned && (!dict || learned.confidence >= dict.confidence - 0.05)) {
        const r = learned.rule;
        pick = { key: r.key || null, value: r.key ? AF.valueFor(r.key, profile) : r.value, confidence: learned.confidence, source: 'learned' };
      } else if (dict) {
        pick = { key: dict.key, value: AF.valueFor(dict.key, profile), confidence: dict.confidence, source: dict.source };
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

      let ok = false;
      try { ok = applyValue(f, pick.value); } catch (e) { ok = false; }
      if (!ok) {
        result.manual.push(label);
        if (cfg.highlight) mark(f, 'manual', 'AutoFill: could not set this field');
        continue;
      }
      (f.radios || [f.el]).forEach((el) => filledByUs.set(el, { key: pick.key, value: pick.value }));
      filledByUs.set(f.el, { key: pick.key, value: pick.value });
      const sure = pick.confidence >= 0.8;
      (sure ? result.filled : result.check).push(`${label} → ${pick.value.length > 40 ? pick.value.slice(0, 40) + '…' : pick.value}`);
      if (cfg.highlight) mark(f, sure ? 'ok' : 'check', `AutoFill (${pick.source}, ${Math.round(pick.confidence * 100)}%)`);
    }
    return result;
  }

  // ---------- learning: watch what you type ----------
  async function remember(el, value, info, kindHint) {
    const { settings = {}, profile = {}, pending = [] } = await store.get(['settings', 'profile', 'pending']);
    if (settings.learn === false) return;
    const label = AF.displayLabel(info);
    const sig = AF.signature(label);
    value = String(value || '').trim();
    if (!sig || !value || value.length > 3000) return;
    if (g.AF_SECRET.test(AF.norm(label + ' ' + info.nameId))) return;

    const prev = filledByUs.get(el);
    if (prev && (prev.value === value || AF.pickOption([{ text: value, value }], prev.value) === 0)) return; // you kept what we filled

    // Guess which profile field this is (dictionary, or a value that matches your profile)
    let guessKey = '';
    const dict = AF.classify(info, el.type);
    if (dict && dict.confidence >= 0.55) guessKey = dict.key;
    else {
      for (const f of g.AF_FIELDS) if (profile[f.key] && String(profile[f.key]).trim().toLowerCase() === value.toLowerCase()) { guessKey = f.key; break; }
    }

    const item = { id: Date.now() + Math.random().toString(36).slice(2, 7), sig, label, value, host: HOST, guessKey,
      correction: !!prev, kind: kindHint || 'text', time: Date.now() };
    const next = pending.filter((p) => !(p.sig === sig && p.host === HOST));
    next.unshift(item);
    await store.set({ pending: next.slice(0, 60) });
  }

  // change fires when you leave a text field or pick a select/radio
  document.addEventListener('change', (e) => {
    if (!e.isTrusted) return;
    const el = e.composedPath ? e.composedPath()[0] : e.target;
    if (!(el instanceof HTMLElement) || !el.matches('input, textarea, select')) return;
    const type = (el.getAttribute('type') || '').toLowerCase();
    if (SKIP_TYPES.has(type)) return;
    if (type === 'radio') {
      const info = groupInfo(el);
      const text = (el.labels && el.labels[0] && el.labels[0].textContent) || el.value;
      remember(el, text, info, 'choice');
      return;
    }
    const value = el.tagName === 'SELECT' ? (el.options[el.selectedIndex] || {}).textContent : el.value;
    remember(el, value, AF.getLabel(el), el.tagName === 'SELECT' ? 'choice' : 'text');
  }, true);

  // ARIA radios (Google / Microsoft Forms) don't fire change — watch clicks
  document.addEventListener('click', (e) => {
    if (!e.isTrusted) return;
    const path = e.composedPath ? e.composedPath() : [e.target];
    const radio = path.find((n) => n instanceof HTMLElement && n.getAttribute('role') === 'radio');
    if (!radio) return;
    const group = radio.closest('[role="radiogroup"]');
    if (!group) return;
    const text = radio.getAttribute('aria-label') || radio.getAttribute('data-value') || radio.textContent;
    setTimeout(() => remember(group, text, AF.getLabel(group), 'choice'), 0);
  }, true);

  // ---------- API used by the popup / keyboard shortcut ----------
  g.__AF = { fill, clearMarks, collectFields };
})(globalThis);
