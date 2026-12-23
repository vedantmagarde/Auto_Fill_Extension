// Matcher: turns a form element into "what is this field asking for?"
(function (g) {
  const AF = (g.AF = g.AF || {});

  // ---------- text helpers ----------
  AF.norm = function norm(s) {
    return String(s || '')
      .replace(/([a-z])([A-Z])/g, '$1 $2') // firstName -> first Name
      .toLowerCase()
      .replace(/[_\-.\[\]\/|]+/g, ' ')
      .replace(/\(\s*(required|optional|mandatory)\s*\)/g, ' ')
      .replace(/\b(required|mandatory)\b/g, ' ')
      .replace(/[*:?!"“”'‘’()]/g, ' ')
      .replace(/[^a-z0-9+ ]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  };

  const STOP = new Set(['the', 'a', 'an', 'your', 'you', 'please', 'enter', 'of', 'in', 'is', 'are', 'do', 'what', 'select', 'provide', 'and', 'or', 'to', 'for', 'this', 'with', 'my']);
  AF.tokens = (s) => AF.norm(s).split(' ').filter((t) => t && !STOP.has(t));

  AF.similarity = function similarity(a, b) {
    const A = new Set(AF.tokens(a));
    const B = new Set(AF.tokens(b));
    if (!A.size || !B.size) return 0;
    let inter = 0;
    A.forEach((t) => B.has(t) && inter++);
    return inter / (A.size + B.size - inter); // Jaccard
  };

  // Signature used to remember a question you answered manually.
  AF.signature = (label) => AF.tokens(label).join(' ').slice(0, 200);

  // ---------- reading labels from the page ----------
  const clean = (t) => String(t || '').replace(/\s+/g, ' ').trim();

  function textOf(el) {
    if (!el) return '';
    // ignore text of inputs nested inside labels
    const clone = el.cloneNode(true);
    clone.querySelectorAll && clone.querySelectorAll('input,select,textarea,script,style,option').forEach((n) => n.remove());
    return clean(clone.textContent);
  }

  function byIds(root, ids) {
    return clean(
      String(ids || '')
        .split(/\s+/)
        .map((id) => {
          const n = (root.getElementById ? root : document).getElementById(id);
          return n ? textOf(n) : '';
        })
        .join(' ')
    );
  }

  // Containers used by common form builders, and where their question title lives.
  const CONTAINERS = [
    ['[role="listitem"]', '[role="heading"]'], // Google Forms
    ['[data-automation-id="questionItem"]', '[data-automation-id="questionTitle"]'], // Microsoft Forms
    ['[data-automation-id^="formField"]', 'label'], // Workday
    ['fieldset', 'legend'],
    ['.application-question, .field, .form-group, .form-field, .question', 'label, .label, .application-label, legend, h3, h4'],
  ];

  AF.getLabel = function getLabel(el) {
    const root = el.getRootNode ? el.getRootNode() : document;
    const parts = {};

    // 1. aria-labelledby (Google/MS Forms point this at the question title)
    const lb = el.getAttribute('aria-labelledby');
    if (lb) parts.labelledby = byIds(root, lb);

    // 2. <label for=...> / wrapping label
    if (el.labels && el.labels.length) parts.label = textOf(el.labels[0]);

    // 3. container heading
    for (const [c, h] of CONTAINERS) {
      const box = el.closest && el.closest(c);
      if (box) {
        const head = box.querySelector(h);
        if (head && !head.contains(el)) { parts.container = textOf(head); break; }
      }
    }

    // 4. nearby text: previous sibling / parent's previous sibling
    //    (only when the field has no label/placeholder of its own, and never steal
    //     the text of a label that belongs to another field)
    const hasOwnHint = el.getAttribute('aria-label') || el.getAttribute('placeholder');
    if (!parts.label && !parts.labelledby && !parts.container && !hasOwnHint) {
      let node = el;
      for (let i = 0; i < 4 && node && !parts.nearby; i++) {
        let sib = node.previousElementSibling;
        while (sib && !parts.nearby) {
          if (sib.matches('input,select,textarea') || sib.querySelector('input,select,textarea')) break; // belongs to another field
          if (sib.tagName === 'LABEL' && sib.control && sib.control !== el) break;
          const t = textOf(sib);
          if (t && t.length < 150) parts.nearby = t;
          sib = sib.previousElementSibling;
        }
        node = node.parentElement;
      }
    }

    const label = clean(parts.label || parts.labelledby || parts.container || parts.nearby || '');
    return {
      label,
      // Question heading shown separately when the label is just an option like "Other"
      context: parts.container && parts.container !== label ? parts.container : '',
      aria: clean(el.getAttribute('aria-label')),
      placeholder: clean(el.getAttribute('placeholder')),
      nameId: clean((el.getAttribute('name') || '') + ' ' + (el.id || '')),
      autocomplete: clean(el.getAttribute('autocomplete')).toLowerCase(),
    };
  };

  // Best human-readable text for this field (used for learning and display).
  AF.displayLabel = (info) => info.label || info.aria || info.placeholder || AF.norm(info.nameId);

  // ---------- classify against the dictionary ----------
  // Returns {key, confidence, source} or null.
  AF.classify = function classify(info, type) {
    const fields = g.AF_FIELDS;

    // autocomplete attribute is the strongest signal
    if (info.autocomplete && info.autocomplete !== 'on' && info.autocomplete !== 'off') {
      const tokens = info.autocomplete.split(/\s+/);
      for (const f of fields) {
        if (f.ac && f.ac.some((a) => tokens.includes(a))) return { key: f.key, confidence: 0.98, source: 'autocomplete' };
      }
    }
    if (type === 'email') return { key: 'email', confidence: 0.97, source: 'type' };

    const signals = [
      [info.label, 1.0],
      [info.aria, 0.95],
      [info.placeholder, 0.85],
      [AF.norm(info.nameId), 0.7],
    ];

    let best = null;
    for (const [raw, weight] of signals) {
      const text = AF.norm(raw);
      if (!text) continue;
      if (g.AF_OTHER_PERSON.test(text)) return null; // e.g. "Reference's phone number"
      const words = text.split(' ').length;
      const lengthPenalty = words > 12 ? 0.7 : words > 7 ? 0.85 : 1;
      for (const f of fields) {
        if (f.not && f.not.some((r) => r.test(text))) continue;
        for (const r of f.re) {
          const m = text.match(r);
          if (!m) continue;
          // longer match = more specific (e.g. "country code" beats "phone")
          const specificity = Math.min(1, 0.85 + m[0].length / 100);
          const conf = weight * lengthPenalty * specificity;
          if (!best || conf > best.confidence + 0.001 || (Math.abs(conf - best.confidence) < 0.001 && m[0].length > best.len)) {
            best = { key: f.key, confidence: conf, source: 'dictionary', len: m[0].length };
          }
        }
      }
      if (best && weight === 1.0 && best.confidence > 0.8) break; // label was clear enough
    }
    if (best) delete best.len;
    return best;
  };

  // ---------- learned rules ----------
  // rules: [{sig, host, key, value, label}]
  AF.matchRule = function matchRule(info, rules, host) {
    const label = AF.displayLabel(info);
    const sig = AF.signature(label);
    if (!sig) return null;
    let best = null;
    for (const r of rules || []) {
      let conf = 0;
      if (r.sig === sig) conf = r.host === host ? 1.0 : r.host ? 0.9 : 0.97;
      else {
        const s = AF.similarity(r.sig, sig);
        if (s >= 0.75) conf = 0.6 + (s - 0.75) * 1.2; // 0.6 .. 0.9
        if (r.host && r.host !== host) conf *= 0.9;
      }
      if (conf > 0 && (!best || conf > best.confidence)) best = { rule: r, confidence: conf, source: 'learned' };
    }
    return best;
  };

  // ---------- values ----------
  AF.valueFor = function valueFor(key, profile) {
    const p = profile || {};
    const v = (k) => clean(p[k]);
    switch (key) {
      case 'full_name':
        return v('full_name') || clean([v('first_name'), v('middle_name'), v('last_name')].filter(Boolean).join(' '));
      case 'first_name':
        return v('first_name') || (v('full_name') ? v('full_name').split(' ')[0] : '');
      case 'last_name':
        if (v('last_name')) return v('last_name');
        if (v('full_name').includes(' ')) return v('full_name').split(' ').slice(-1)[0];
        return '';
      case 'preferred_name':
        return v('preferred_name') || AF.valueFor('first_name', p);
      default:
        return p[key] == null ? '' : String(p[key]);
    }
  };

  // Pick the best option for a dropdown / radio group.
  // options: [{text, value}] -> index or -1
  const YES = /^(yes|y|true|i am|i do|i will|i'm|i have)\b/;
  const NO = /^(no|n|false|i am not|i do not|i don't|i will not|i won't)\b/;
  AF.pickOption = function pickOption(options, wanted) {
    const w = AF.norm(wanted);
    if (!w) return -1;
    let bestIdx = -1, bestScore = 0;
    options.forEach((o, i) => {
      const t = AF.norm(o.text);
      const v = AF.norm(o.value);
      if (!t && !v) return;
      let s = 0;
      if (t === w || v === w) s = 1;
      else if (YES.test(w) && YES.test(t)) s = 0.9;
      else if (NO.test(w) && NO.test(t)) s = 0.9;
      else if (t && (t.startsWith(w) || w.startsWith(t)) && Math.min(t.length, w.length) >= 2) s = 0.8;
      else if (t && (t.includes(w) || w.includes(t)) && Math.min(t.length, w.length) >= 3) s = 0.7;
      else s = AF.similarity(t, w) * 0.8;
      if (s > bestScore) { bestScore = s; bestIdx = i; }
    });
    return bestScore >= 0.5 ? bestIdx : -1;
  };
})(globalThis);
