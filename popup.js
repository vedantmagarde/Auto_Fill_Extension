const $ = (s) => document.querySelector(s);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

async function activeTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

function list(title, items, cls) {
  if (!items.length) return '';
  return `<div class="${cls}"><b>${title} (${items.length})</b><ul>${items.map((i) => `<li>${esc(i)}</li>`).join('')}</ul></div>`;
}

$('#fill').onclick = async () => {
  const tab = await activeTab();
  $('#result').innerHTML = '<p class="muted">Filling…</p>';
  const { profile = {} } = await chrome.storage.local.get('profile');
  const r = await chrome.runtime.sendMessage({ type: 'fill', tabId: tab.id });
  if (!r || r.error) { $('#result').innerHTML = `<p class="err">${esc((r && r.error) || 'Nothing happened.')}</p>`; return; }
  let html = '';
  if (!Object.values(profile).some((v) => String(v || '').trim())) html += '<p class="err">Your profile is empty — open “Edit my profile” first.</p>';
  html += list('Filled', r.filled, 'ok') + list('Please check', r.check, 'warn') + list('Fill yourself', r.manual, 'err');
  if (!r.filled.length && !r.check.length && !r.manual.length) html += '<p class="muted">No empty form fields found. If the form is on a later step, click “Fill” again there.</p>';
  $('#result').innerHTML = html;
};

$('#clear').onclick = async () => {
  const tab = await activeTab();
  await chrome.runtime.sendMessage({ type: 'clear', tabId: tab.id });
  $('#result').innerHTML = '';
};

$('#openOptions').onclick = (e) => { e.preventDefault(); chrome.runtime.openOptionsPage(); };

// ---------- pending learnings ----------
function choiceOptions(item) {
  const keyOpts = AF_FIELDS.map((f) => `<option value="key:${f.key}" ${item.guessKey === f.key ? 'selected' : ''}>Profile field: ${esc(f.label)}</option>`).join('');
  return `
    <option value="any" ${!item.guessKey ? 'selected' : ''}>Remember this answer (all sites)</option>
    <option value="host">Remember this answer (only ${esc(item.host)})</option>
    ${keyOpts}`;
}

async function renderPending() {
  const { pending = [] } = await chrome.storage.local.get('pending');
  $('#learnBox').hidden = !pending.length;
  $('#pendingList').innerHTML = pending.map((p) => `
    <div class="learn-item" data-id="${p.id}">
      <div class="learn-head"><label><input type="checkbox" checked> <span class="q">${esc(p.label)}</span></label>
      <span class="small muted">${esc(p.host)}${p.correction ? ' · correction' : ''}</span></div>
      <div class="a">${esc(p.value)}</div>
      <select>${choiceOptions(p)}</select>
    </div>`).join('');
}

$('#saveAll').onclick = async () => {
  const { pending = [], rules = [], profile = {} } = await chrome.storage.local.get(['pending', 'rules', 'profile']);
  const keep = [];
  for (const p of pending) {
    const box = document.querySelector(`.learn-item[data-id="${CSS.escape(p.id)}"]`);
    if (!box || !box.querySelector('input[type=checkbox]').checked) { keep.push(p); continue; }
    const choice = box.querySelector('select').value;
    const rule = { sig: p.sig, label: p.label, host: choice === 'host' ? p.host : null, key: null, value: null, updated: Date.now() };
    if (choice.startsWith('key:')) {
      rule.key = choice.slice(4);
      // Fill the profile field if it was empty, or update it if this was a correction
      if (!String(profile[rule.key] || '').trim() || p.correction) profile[rule.key] = p.value;
    } else {
      rule.value = p.value;
    }
    // replace an older rule for the same question
    const idx = rules.findIndex((r) => r.sig === rule.sig && r.host === rule.host);
    if (idx >= 0) rules[idx] = rule; else rules.push(rule);
  }
  await chrome.storage.local.set({ pending: keep, rules, profile });
  renderPending();
};

$('#discardAll').onclick = async () => { await chrome.storage.local.set({ pending: [] }); renderPending(); };

renderPending();
