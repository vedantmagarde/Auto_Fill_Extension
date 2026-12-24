const $ = (s) => document.querySelector(s);
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

async function activeTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

let currentTab = null;
activeTab().then((t) => { currentTab = t; });

function list(title, items, cls) {
  if (!items.length) return '';
  return `<div class="${cls}"><b>${title} (${items.length})</b><ul>${items.map((i) => `<li>${esc(i)}</li>`).join('')}</ul></div>`;
}

async function initProfilesAndSync() {
  const state = await AFStorage.getState();
  const sel = $('#profileSelect');
  sel.innerHTML = Object.values(state.profiles)
    .map((p) => `<option value="${esc(p.id)}" ${p.id === state.activeProfileId ? 'selected' : ''}>${esc(p.name)}</option>`)
    .join('');

  sel.onchange = async () => {
    const cur = await AFStorage.getState();
    await AFStorage.saveProfiles(cur.profiles, sel.value);
  };

  const link = await AFStorage.getLinkedFileInfo();
  if (link.linked && state.fileSyncDirty) {
    if (link.permission === 'granted') {
      await AFStorage.syncToLinkedFile({ interactive: false });
      $('#syncBanner').hidden = true;
    } else {
      $('#syncBanner').hidden = false;
    }
  } else {
    $('#syncBanner').hidden = true;
  }
}

$('#syncNow').onclick = async () => {
  const res = await AFStorage.syncToLinkedFile({ interactive: true });
  if (res.ok) $('#syncBanner').hidden = true;
};

$('#fill').onclick = async () => {
  const tab = await activeTab();
  $('#result').innerHTML = '<p class="muted">Filling…</p>';
  const state = await AFStorage.getState();
  const fields = state.activeProfile?.fields || {};
  const r = await chrome.runtime.sendMessage({ type: 'fill', tabId: tab.id });
  if (!r || r.error) {
    $('#result').innerHTML = `<p class="err">${esc((r && r.error) || 'Nothing happened.')}</p>`;
    return;
  }
  let html = '';
  const hasProfileData = Object.values(fields).some((v) => String(v || '').trim()) || (state.activeProfile?.experiences || []).length > 0;
  if (!hasProfileData) html += '<p class="err">Your active profile is empty — open “Profile, Resumes & Backup” first.</p>';
  html += list('Filled', r.filled, 'ok') + list('Please check', r.check, 'warn') + list('Fill yourself', r.manual, 'err');
  if (!r.filled.length && !r.check.length && !r.manual.length) {
    html += '<p class="muted">No empty form fields found. If the form is on a later step, click “Fill” again there.</p>';
  }
  $('#result').innerHTML = html;
};

$('#undo').onclick = async () => {
  const tab = await activeTab();
  const res = await chrome.runtime.sendMessage({ type: 'undo', tabId: tab.id });
  $('#result').innerHTML = `<p class="muted">Undid ${res?.restored || 0} field(s).</p>`;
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

$('#openOptions').onclick = (e) => { e.preventDefault(); chrome.runtime.openOptionsPage(); };
$('#openPanel').onclick = (e) => {
  e.preventDefault();
  const perms = chrome.runtime.getManifest().permissions || [];
  if (!perms.includes('sidePanel')) {
    $('#result').innerHTML = '<p class="err">Extension permissions updated — go to <b>chrome://extensions</b> and click <b>Reload (↻)</b> on Job AutoFill first.</p>';
    return;
  }
  if (!chrome.sidePanel?.open) {
    // Fallback for Chromium browsers without sidePanel.open(): open as a companion window.
    chrome.windows.create({ url: chrome.runtime.getURL('sidepanel.html'), type: 'popup', width: 390, height: 680 });
    window.close();
    return;
  }
  // Must be called synchronously inside the click handler to keep Chrome's user gesture token.
  const target = currentTab?.id
    ? { tabId: currentTab.id }
    : { windowId: chrome.windows.WINDOW_ID_CURRENT };
  chrome.sidePanel.open(target)
    .then(() => window.close())
    .catch(() => {
      chrome.windows.create({ url: chrome.runtime.getURL('sidepanel.html'), type: 'popup', width: 390, height: 680 });
      window.close();
    });
};

function choiceOptions(item) {
  const keyOpts = AF_FIELDS.map((f) => `<option value="key:${f.key}" ${item.guessKey === f.key ? 'selected' : ''}>Profile field: ${esc(f.label)}</option>`).join('');
  return `
    <option value="any" ${!item.guessKey ? 'selected' : ''}>Remember this answer (all sites)</option>
    <option value="host">Remember this answer (only ${esc(item.host)})</option>
    ${keyOpts}`;
}

async function renderPending() {
  const { pending = [] } = await AFStorage.storageGet('pending');
  $('#learnBox').hidden = !pending.length;
  $('#pendingList').innerHTML = pending.map((p) => `
    <div class="learn-item" data-id="${esc(p.id)}">
      <div class="learn-head">
        <label><input type="checkbox" checked> <span class="q">${esc(p.label)}</span></label>
        <span class="small muted">${esc(p.host)}${p.correction ? ' · correction' : ''}</span>
      </div>
      <textarea class="ans">${esc(p.value)}</textarea>
      <select>${choiceOptions(p)}</select>
    </div>`).join('');
}

$('#saveAll').onclick = async () => {
  const state = await AFStorage.getState();
  const pending = state.pending || [];
  const rules = [...(state.rules || [])];
  const profiles = state.profiles;
  const fields = profiles[state.activeProfileId].fields;
  const keep = [];
  let profileDirty = false;

  for (const p of pending) {
    const box = document.querySelector(`.learn-item[data-id="${CSS.escape(p.id)}"]`);
    if (!box || !box.querySelector('input[type=checkbox]').checked) {
      keep.push(p);
      continue;
    }
    const editedVal = box.querySelector('textarea.ans').value.trim();
    if (!editedVal) continue;
    const choice = box.querySelector('select').value;
    const rule = {
      id: p.id,
      sig: p.sig,
      label: p.label,
      host: choice === 'host' ? p.host : null,
      key: null,
      value: null,
      updated: Date.now(),
    };
    if (choice.startsWith('key:')) {
      rule.key = choice.slice(4);
      if (!String(fields[rule.key] || '').trim() || p.correction) {
        fields[rule.key] = editedVal;
        profileDirty = true;
      }
    } else {
      rule.value = editedVal;
    }
    const idx = rules.findIndex((r) => r.sig === rule.sig && r.host === rule.host);
    if (idx >= 0) rules[idx] = rule;
    else rules.push(rule);
  }

  await AFStorage.storageSet({ pending: keep });
  if (profileDirty) await AFStorage.saveProfiles(profiles, state.activeProfileId);
  await AFStorage.saveRules(rules);
  await renderPending();
  await initProfilesAndSync();
};

$('#discardAll').onclick = async () => {
  await AFStorage.storageSet({ pending: [] });
  renderPending();
};

initProfilesAndSync();
renderPending();
