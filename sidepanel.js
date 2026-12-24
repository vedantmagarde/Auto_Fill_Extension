const $ = (s) => document.querySelector(s);
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const QUICK_KEYS = ['full_name', 'email', 'phone', 'city', 'linkedin', 'github', 'portfolio', 'current_company', 'current_title', 'expected_ctc', 'notice_period'];

async function activeTab() {
  const [cur] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (cur && cur.url && !cur.url.startsWith('chrome-extension://')) return cur;
  const normalTabs = await chrome.tabs.query({ active: true, windowType: 'normal' });
  return normalTabs.find((t) => t.url && !t.url.startsWith('chrome://')) || normalTabs[0] || cur;
}

function list(title, items, cls) {
  if (!items.length) return '';
  return `<div class="${cls}"><b>${title} (${items.length})</b><ul>${items.map((i) => `<li>${esc(i)}</li>`).join('')}</ul></div>`;
}

async function render() {
  const state = await AFStorage.getState();
  const sel = $('#profileSelect');
  sel.innerHTML = Object.values(state.profiles)
    .map((p) => `<option value="${esc(p.id)}" ${p.id === state.activeProfileId ? 'selected' : ''}>${esc(p.name)}</option>`)
    .join('');

  const chips = QUICK_KEYS
    .map((k) => ({ k, val: AF.valueFor(k, state.activeProfile) }))
    .filter((x) => x.val);
  $('#quickCopy').innerHTML = chips.length
    ? chips.map((x) => `<button class="chip" data-val="${esc(x.val)}" title="${esc(x.val)}">${esc(x.k.replace(/_/g, ' '))}</button>`).join('')
    : '<span class="small muted">Fill out your profile in Options to see quick-copy chips.</span>';

  const pending = state.pending || [];
  $('#learnBox').hidden = !pending.length;
  const keyOptsFor = (guess) => AF_FIELDS.map((f) => `<option value="key:${f.key}" ${guess === f.key ? 'selected' : ''}>Profile field: ${esc(f.label)}</option>`).join('');
  $('#pendingList').innerHTML = pending.map((p) => `
    <div class="learn-item" data-id="${esc(p.id)}">
      <div class="row" style="justify-content:space-between">
        <label class="small"><input type="checkbox" checked> <b>${esc(p.label)}</b></label>
        <span class="small muted">${esc(p.host)}</span>
      </div>
      <textarea class="ans">${esc(p.value)}</textarea>
      <select>
        <option value="any" ${!p.guessKey ? 'selected' : ''}>Remember (all sites)</option>
        <option value="host">Remember (only ${esc(p.host)})</option>
        ${keyOptsFor(p.guessKey)}
      </select>
    </div>`).join('');

  const link = await AFStorage.getLinkedFileInfo();
  if (link.linked && state.fileSyncDirty) {
    if (link.permission === 'granted') {
      await AFStorage.syncToLinkedFile({ interactive: false });
      $('#syncBanner').hidden = true;
    } else {
      $('#syncText').textContent = `Unsaved changes for ${link.name}`;
      $('#syncBanner').hidden = false;
    }
  } else {
    $('#syncBanner').hidden = true;
  }
}

$('#profileSelect').onchange = async () => {
  const state = await AFStorage.getState();
  await AFStorage.saveProfiles(state.profiles, $('#profileSelect').value);
  render();
};

$('#quickCopy').addEventListener('click', async (e) => {
  const btn = e.target.closest('.chip');
  if (!btn) return;
  await navigator.clipboard.writeText(btn.getAttribute('data-val'));
  $('#copyStatus').textContent = 'Copied to clipboard ✓';
  setTimeout(() => ($('#copyStatus').textContent = ''), 1800);
});

$('#fill').onclick = async () => {
  const tab = await activeTab();
  if (!tab) return;
  $('#result').innerHTML = '<p class="small muted">Filling…</p>';
  const r = await chrome.runtime.sendMessage({ type: 'fill', tabId: tab.id });
  if (!r || r.error) { $('#result').innerHTML = `<p class="err small">${esc(r?.error || 'Error')}</p>`; return; }
  $('#result').innerHTML = list('Filled', r.filled, 'ok') + list('Please check', r.check, 'warn') + list('Fill yourself', r.manual, 'err');
};

$('#undo').onclick = async () => {
  const tab = await activeTab();
  const r = await chrome.runtime.sendMessage({ type: 'undo', tabId: tab.id });
  $('#result').innerHTML = `<p class="small muted">Undid ${r?.restored || 0} field(s).</p>`;
};

$('#next').onclick = async () => {
  const tab = await activeTab();
  await chrome.runtime.sendMessage({ type: 'next-manual', tabId: tab.id });
};

$('#clear').onclick = async () => {
  const tab = await activeTab();
  await chrome.runtime.sendMessage({ type: 'clear', tabId: tab.id });
  $('#result').innerHTML = '';
};

$('#syncNow').onclick = async () => {
  const res = await AFStorage.syncToLinkedFile({ interactive: true });
  if (res.ok) $('#syncBanner').hidden = true;
};

$('#saveAll').onclick = async () => {
  const state = await AFStorage.getState();
  const rules = [...(state.rules || [])];
  const fields = state.profiles[state.activeProfileId].fields;
  const keep = [];
  let profileDirty = false;
  for (const p of state.pending || []) {
    const box = document.querySelector(`.learn-item[data-id="${CSS.escape(p.id)}"]`);
    if (!box || !box.querySelector('input[type=checkbox]').checked) { keep.push(p); continue; }
    const val = box.querySelector('textarea.ans').value.trim();
    if (!val) continue;
    const choice = box.querySelector('select').value;
    const rule = { id: p.id, sig: p.sig, label: p.label, host: choice === 'host' ? p.host : null, key: null, value: null, updated: Date.now() };
    if (choice.startsWith('key:')) {
      rule.key = choice.slice(4);
      if (!String(fields[rule.key] || '').trim() || p.correction) { fields[rule.key] = val; profileDirty = true; }
    } else {
      rule.value = val;
    }
    const idx = rules.findIndex((r) => r.sig === rule.sig && r.host === rule.host);
    if (idx >= 0) rules[idx] = rule; else rules.push(rule);
  }
  await AFStorage.storageSet({ pending: keep });
  if (profileDirty) await AFStorage.saveProfiles(state.profiles, state.activeProfileId);
  await AFStorage.saveRules(rules);
  render();
};

$('#discardAll').onclick = async () => {
  await AFStorage.storageSet({ pending: [] });
  render();
};

$('#openOptions').onclick = (e) => { e.preventDefault(); chrome.runtime.openOptionsPage(); };

chrome.storage.onChanged.addListener(() => render());
render();
