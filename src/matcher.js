(function (g) {
  const AF = (g.AF = g.AF || {});

  AF.norm = function norm(s) {
    return String(s || '')
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/([a-z])([A-Z])/g, '$1 $2')
      .toLowerCase()
      .replace(/[_\-.\[\]\/|]+/g, ' ')
      .replace(/\(\s*(required|optional|mandatory)\s*\)/g, ' ')
      .replace(/\b(required|mandatory)\b/g, ' ')
      .replace(/[*:?!"“”'‘’()]/g, ' ')
      .replace(/[^a-z0-9+ ]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  };

  // Preserve intent words ("why", "when", "where", "how", "not") so distinct questions don't collide.
  const STOP = new Set(['the', 'a', 'an', 'your', 'you', 'please', 'enter', 'of', 'in', 'is', 'are', 'do', 'select', 'provide', 'and', 'or', 'to', 'for', 'this', 'with', 'my']);
  AF.tokens = (s) => AF.norm(s).split(' ').filter((t) => t && !STOP.has(t));

  AF.similarity = function similarity(a, b) {
    const A = new Set(AF.tokens(a));
    const B = new Set(AF.tokens(b));
    if (!A.size || !B.size) return 0;
    let inter = 0;
    A.forEach((t) => B.has(t) && inter++);
    return inter / (A.size + B.size - inter);
  };

  AF.signature = (label) => AF.tokens(label).join(' ').slice(0, 200);

  const clean = (t) => String(t || '').replace(/\s+/g, ' ').trim();

  function textOf(el) {
    if (!el) return '';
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

  const CONTAINERS = [
    ['[role="listitem"]', '[role="heading"]'],
    ['[data-automation-id="questionItem"]', '[data-automation-id="questionTitle"]'],
    ['[data-automation-id^="formField"]', 'label'],
    ['fieldset', 'legend'],
    ['.application-question, .field, .form-group, .form-field, .question', 'label, .label, .application-label, legend, h3, h4'],
  ];

  const SECTION_SELECTOR = 'fieldset, section, [data-automation-id*="experience"], [data-automation-id*="education"], .section, .form-section, .experience-item, .education-item';

  AF.getLabel = function getLabel(el) {
    const root = el.getRootNode ? el.getRootNode() : document;
    const parts = {};

    const lb = el.getAttribute('aria-labelledby');
    if (lb) parts.labelledby = byIds(root, lb);

    if (el.labels && el.labels.length) parts.label = textOf(el.labels[0]);

    for (const [c, h] of CONTAINERS) {
      const box = el.closest && el.closest(c);
      if (box) {
        const head = box.querySelector(h);
        if (head && !head.contains(el)) { parts.container = textOf(head); break; }
      }
    }

    const hasOwnHint = el.getAttribute('aria-label') || el.getAttribute('placeholder');
    if (!parts.label && !parts.labelledby && !parts.container && !hasOwnHint) {
      let node = el;
      for (let i = 0; i < 4 && node && !parts.nearby; i++) {
        let sib = node.previousElementSibling;
        while (sib && !parts.nearby) {
          if (sib.matches('input,select,textarea') || sib.querySelector('input,select,textarea')) break;
          if (sib.tagName === 'LABEL' && sib.control && sib.control !== el) break;
          const t = textOf(sib);
          if (t && t.length < 150) parts.nearby = t;
          sib = sib.previousElementSibling;
        }
        node = node.parentElement;
      }
    }

    let sectionHeading = '';
    const sec = el.closest && el.closest(SECTION_SELECTOR);
    if (sec) {
      const head = sec.querySelector('legend, h1, h2, h3, h4, [role="heading"]');
      if (head && !head.contains(el)) sectionHeading = textOf(head);
    }

    const label = clean(parts.label || parts.labelledby || parts.container || parts.nearby || '');
    const context = clean(sectionHeading || (parts.container && parts.container !== label ? parts.container : ''));
    return {
      label,
      context: context === label ? '' : context,
      aria: clean(el.getAttribute('aria-label')),
      placeholder: clean(el.getAttribute('placeholder')),
      nameId: clean((el.getAttribute('name') || '') + ' ' + (el.id || '')),
      autocomplete: clean(el.getAttribute('autocomplete')).toLowerCase(),
    };
  };

  AF.displayLabel = (info) => info.label || info.aria || info.placeholder || AF.norm(info.nameId);

  AF.detectEntryIndex = function detectEntryIndex(info) {
    const ctx = AF.norm((info.context || '') + ' ' + (info.nameId || ''));
    const m = ctx.match(/\b(?:experience|employer|employment|job|education|degree|school|college|university)\s*(\d+)\b/);
    if (m) {
      const n = Number(m[1]);
      if (n >= 1 && n <= 10) return n - 1;
    }
    if (/\b(previous|prior|second|2nd)\s+(company|employer|job|experience|degree|education)\b/.test(ctx)) return 1;
    return 0;
  };

  AF.classify = function classify(info, type) {
    const fields = g.AF_FIELDS;
    const ctxNorm = AF.norm(info.context);
    if (ctxNorm && g.AF_OTHER_PERSON.test(ctxNorm)) return null;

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
      if (g.AF_OTHER_PERSON.test(text)) return null;
      const words = text.split(' ').length;
      const lengthPenalty = words > 12 ? 0.7 : words > 7 ? 0.85 : 1;
      for (const f of fields) {
        if (f.not && f.not.some((r) => r.test(text))) continue;
        for (const r of f.re) {
          const m = text.match(r);
          if (!m) continue;
          const specificity = Math.min(1, 0.85 + m[0].length / 100);
          const conf = weight * lengthPenalty * specificity;
          if (!best || conf > best.confidence + 0.001 || (Math.abs(conf - best.confidence) < 0.001 && m[0].length > best.len)) {
            best = { key: f.key, confidence: conf, source: 'dictionary', len: m[0].length };
          }
        }
      }
      if (best && weight === 1.0 && best.confidence > 0.8) break;
    }
    if (best) delete best.len;
    return best;
  };

  AF.matchRule = function matchRule(info, rules, host) {
    const label = AF.displayLabel(info);
    const sig = AF.signature(label);
    if (!sig) return null;
    const sigTokenCount = sig.split(' ').filter(Boolean).length;
    let best = null;
    for (const r of rules || []) {
      let conf = 0;
      if (r.sig === sig) {
        conf = r.host === host ? 1.0 : r.host ? 0.88 : 0.97;
      } else if (sigTokenCount >= 3) {
        // Require >= 3 tokens so short unrelated questions cannot fuzzy-collide.
        const s = AF.similarity(r.sig, sig);
        if (s >= 0.78) conf = 0.62 + (s - 0.78) * 1.25;
        if (r.host && r.host !== host) conf *= 0.88;
      }
      if (conf > 0 && (!best || conf > best.confidence)) best = { rule: r, confidence: conf, source: 'learned' };
    }
    return best;
  };

  AF.valueFor = function valueFor(key, profileOrFields, entryIndex = 0) {
    const hasNested = profileOrFields && typeof profileOrFields === 'object' && ('fields' in profileOrFields || 'experiences' in profileOrFields);
    const p = hasNested ? (profileOrFields.fields || {}) : (profileOrFields || {});
    const exps = hasNested && Array.isArray(profileOrFields.experiences) ? profileOrFields.experiences : [];
    const edus = hasNested && Array.isArray(profileOrFields.educations) ? profileOrFields.educations : [];
    const v = (k) => clean(p[k]);

    if (entryIndex > 0) {
      const exp = exps[entryIndex];
      const edu = edus[entryIndex];
      if (key === 'current_title') return exp ? clean(exp.title) : '';
      if (key === 'current_company') return exp ? clean(exp.company) : '';
      if (key === 'exp_start_date') return exp ? clean(exp.start_date) : '';
      if (key === 'exp_end_date') return exp ? (exp.current ? 'Present' : clean(exp.end_date)) : '';
      if (key === 'exp_description') return exp ? clean(exp.description) : '';
      if (key === 'highest_degree') return edu ? clean(edu.degree) : '';
      if (key === 'major') return edu ? clean(edu.major) : '';
      if (key === 'university') return edu ? clean(edu.university) : '';
      if (key === 'graduation_year') return edu ? clean(edu.graduation_year) : '';
      if (key === 'gpa') return edu ? clean(edu.gpa) : '';
    }

    const exp0 = exps[0] || {};
    const edu0 = edus[0] || {};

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
        return v('preferred_name') || AF.valueFor('first_name', profileOrFields);
      case 'current_title':
        return clean(exp0.title) || v('current_title');
      case 'current_company':
        return clean(exp0.company) || v('current_company');
      case 'exp_start_date':
        return clean(exp0.start_date) || v('exp_start_date');
      case 'exp_end_date':
        return (exp0.current ? 'Present' : clean(exp0.end_date)) || v('exp_end_date');
      case 'exp_description':
        return clean(exp0.description) || v('exp_description');
      case 'highest_degree':
        return clean(edu0.degree) || v('highest_degree');
      case 'major':
        return clean(edu0.major) || v('major');
      case 'university':
        return clean(edu0.university) || v('university');
      case 'graduation_year':
        return clean(edu0.graduation_year) || v('graduation_year');
      case 'gpa':
        return clean(edu0.gpa) || v('gpa');
      default:
        return p[key] == null ? '' : String(p[key]);
    }
  };

  AF.renderTemplate = function renderTemplate(text, profileOrFields, pageMeta = {}) {
    if (!text || !String(text).includes('{{')) return text;
    return String(text).replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (match, token) => {
      const k = token.toLowerCase();
      if (k === 'today') return new Date().toISOString().slice(0, 10);
      if (k === 'company' && pageMeta.company) return pageMeta.company;
      if (k === 'role' && pageMeta.role) return pageMeta.role;
      const val = AF.valueFor(k, profileOrFields);
      return val || match;
    });
  };

  const YES = /^(yes|y|true|i am|i do|i will|i'm|i have|agree|accept)\b/;
  const NO = /^(no|n|false|i am not|i do not|i don't|i will not|i won't|decline)\b/;

  const ALIAS_GROUPS = [
    ['india', 'in', '+91', '91', 'ind'],
    ['united states', 'united states of america', 'usa', 'us', '+1', '1'],
    ['united kingdom', 'uk', 'gb', 'great britain', '+44', '44'],
    ['canada', 'ca', 'can'],
    ['australia', 'au', 'aus', '+61'],
    ['germany', 'de', 'deu', '+49'],
    ['singapore', 'sg', 'sgp', '+65'],
    ['b tech', 'btech', 'b e', 'be', 'bachelor of technology', 'bachelor of engineering', 'bachelors', 'bachelor s', 'undergraduate'],
    ['m tech', 'mtech', 'm e', 'me', 'master of technology', 'master of engineering'],
    ['b s', 'bs', 'bsc', 'b sc', 'bachelor of science'],
    ['m s', 'ms', 'msc', 'm sc', 'master of science', 'masters', 'master s'],
    ['mba', 'master of business administration'],
    ['phd', 'ph d', 'doctorate', 'doctor of philosophy'],
    ['remote', 'work from home', 'wfh', 'fully remote'],
    ['hybrid', 'flexible'],
    ['onsite', 'on site', 'in office', 'in person'],
  ];

  const ALIAS_MAP = new Map();
  ALIAS_GROUPS.forEach((grp) => {
    const set = new Set(grp);
    grp.forEach((term) => ALIAS_MAP.set(term, set));
  });

  function aliasMatch(a, b) {
    const sa = ALIAS_MAP.get(a);
    return !!(sa && sa.has(b));
  }

  AF.pickOption = function pickOption(options, wanted) {
    const w = AF.norm(wanted);
    if (!w) return -1;
    let bestIdx = -1;
    let bestScore = 0;
    options.forEach((o, i) => {
      const t = AF.norm(o.text);
      const v = AF.norm(o.value);
      if (!t && !v) return;
      let s = 0;
      if (t === w || v === w) s = 1;
      else if (aliasMatch(w, t) || aliasMatch(w, v)) s = 0.94;
      else if (YES.test(w) && YES.test(t)) s = 0.9;
      else if (NO.test(w) && NO.test(t)) s = 0.9;
      else if (t && (t.startsWith(w) || w.startsWith(t)) && Math.min(t.length, w.length) >= 2) s = 0.8;
      else if (t && (t.includes(w) || w.includes(t)) && Math.min(t.length, w.length) >= 3) s = 0.7;
      else s = AF.similarity(t, w) * 0.8;
      if (s > bestScore) { bestScore = s; bestIdx = i; }
    });
    return bestScore >= 0.5 ? bestIdx : -1;
  };

  AF.pickMultiOptions = function pickMultiOptions(options, wanted) {
    const parts = String(wanted || '')
      .split(/[,;\n]+/)
      .map((p) => p.trim())
      .filter(Boolean);
    const chosen = new Set();
    for (const part of parts) {
      const idx = AF.pickOption(options, part);
      if (idx >= 0) chosen.add(idx);
    }
    return Array.from(chosen);
  };
})(globalThis);
