const $ = (s) => document.querySelector(s);
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const labelOf = Object.fromEntries(AF_FIELDS.map((f) => [f.key, f.label]));

let currentState = null;

function flash(t) {
  $('#status').textContent = t;
  setTimeout(() => ($('#status').textContent = ''), 2600);
}

function buildForm(fields) {
  const groups = {};
  AF_FIELDS.forEach((f) => (groups[f.group] = groups[f.group] || []).push(f));
  $('#profile').innerHTML = Object.entries(groups).map(([g, fs]) => `
    <fieldset><legend>${esc(g)}</legend><div class="grid">
      ${fs.map((f) => `<label class="${f.long ? 'wide' : ''}">${esc(f.label)}${f.sensitive ? ' <span class="sens">(never auto-filled)</span>' : ''}
        ${f.long ? `<textarea name="${f.key}">${esc(fields[f.key])}</textarea>` : `<input name="${f.key}" value="${esc(fields[f.key])}">`}
      </label>`).join('')}
    </div></fieldset>`).join('');
}

function renderExperiences(exps = []) {
  $('#expList').innerHTML = exps.map((e, i) => `
    <div class="repeat-card" data-exp="${i}">
      <div class="repeat-head"><b>Experience #${i + 1}</b><button type="button" class="small-btn danger" data-del-exp="${i}">Remove</button></div>
      <div class="grid">
        <label>Job title<input data-k="title" value="${esc(e.title)}"></label>
        <label>Company<input data-k="company" value="${esc(e.company)}"></label>
        <label>Start date (YYYY-MM)<input data-k="start_date" value="${esc(e.start_date)}" placeholder="2023-06"></label>
        <label>End date (YYYY-MM)<input data-k="end_date" value="${esc(e.end_date)}" placeholder="2025-11"></label>
        <label class="wide" style="flex-direction:row;align-items:center;gap:6px"><input type="checkbox" data-k="current" ${e.current ? 'checked' : ''}> Currently working here</label>
        <label class="wide">Role summary<textarea data-k="description">${esc(e.description)}</textarea></label>
      </div>
    </div>`).join('') || '<p class="small muted">No experience entries yet.</p>';
}

function renderEducations(edus = []) {
  $('#eduList').innerHTML = edus.map((e, i) => `
    <div class="repeat-card" data-edu="${i}">
      <div class="repeat-head"><b>Education #${i + 1}</b><button type="button" class="small-btn danger" data-del-edu="${i}">Remove</button></div>
      <div class="grid">
        <label>Degree<input data-k="degree" value="${esc(e.degree)}" placeholder="B.Tech"></label>
        <label>Major / Branch<input data-k="major" value="${esc(e.major)}" placeholder="Computer Science"></label>
        <label>University / College<input data-k="university" value="${esc(e.university)}"></label>
        <label>Graduation year<input data-k="graduation_year" value="${esc(e.graduation_year)}" placeholder="2025"></label>
        <label>GPA / CGPA / %<input data-k="gpa" value="${esc(e.gpa)}"></label>
      </div>
    </div>`).join('') || '<p class="small muted">No education entries yet.</p>';
}

function collectExperiences() {
  return Array.from(document.querySelectorAll('#expList .repeat-card')).map((card) => ({
    title: card.querySelector('[data-k="title"]').value.trim(),
    company: card.querySelector('[data-k="company"]').value.trim(),
    start_date: card.querySelector('[data-k="start_date"]').value.trim(),
    end_date: card.querySelector('[data-k="end_date"]').value.trim(),
    current: card.querySelector('[data-k="current"]').checked,
    description: card.querySelector('[data-k="description"]').value.trim(),
  }));
}

function collectEducations() {
  return Array.from(document.querySelectorAll('#eduList .repeat-card')).map((card) => ({
    degree: card.querySelector('[data-k="degree"]').value.trim(),
    major: card.querySelector('[data-k="major"]').value.trim(),
    university: card.querySelector('[data-k="university"]').value.trim(),
    graduation_year: card.querySelector('[data-k="graduation_year"]').value.trim(),
    gpa: card.querySelector('[data-k="gpa"]').value.trim(),
  }));
}

async function renderResumes(activeProfile) {
  const resumes = await AFStorage.listResumes();
  const sel = $('#activeResume');
  sel.innerHTML = `<option value="">— None —</option>` + resumes.map((r) =>
    `<option value="${esc(r.id)}" ${activeProfile.resumeId === r.id ? 'selected' : ''}>${esc(r.name)} (${Math.round(r.size / 1024)} KB)</option>`
  ).join('');
  $('#resumeInfo').textContent = resumes.length
    ? `${resumes.length} resume(s) stored locally in IndexedDB.`
    : 'No resume PDFs uploaded yet.';
}

async function renderFileSyncStatus() {
  const info = await AFStorage.getLinkedFileInfo();
  if (!info.linked) {
    $('#fileSyncStatus').textContent = 'No local file linked yet. Click "Create / Link local .json file" and save it as personal-data.local.json in your gitignored folder.';
    return;
  }
  const timeStr = currentState.lastFileSyncAt ? new Date(currentState.lastFileSyncAt).toLocaleString() : 'never';
  const permNote = info.permission === 'granted' ? 'Auto-sync active ✓' : 'Click "Sync now" once to grant write permission';
  $('#fileSyncStatus').textContent = `Linked: ${info.name} · ${permNote} · Last synced: ${timeStr}${currentState.fileSyncDirty ? ' (unsaved changes)' : ''}`;
}

async function renderRules() {
  const state = await AFStorage.getState();
  const rules = state.rules || [];
  const q = $('#filter').value.toLowerCase();
  $('#ruleCount').textContent = `(${rules.length})`;
  $('#rules').innerHTML = rules
    .map((r, i) => ({ r, i }))
    .filter(({ r }) => !q || (r.label + ' ' + (r.value || '') + ' ' + (r.key || '')).toLowerCase().includes(q))
    .sort((a, b) => (b.r.updated || 0) - (a.r.updated || 0))
    .map(({ r, i }) => `<tr>
      <td>${esc(r.label)}</td>
      <td class="v">${r.key ? `<i>Profile field:</i> ${esc(labelOf[r.key] || r.key)}` : `<textarea data-i="${i}" style="width:100%">${esc(r.value)}</textarea>`}</td>
      <td>
        <select data-host-i="${i}" class="small-btn">
          <option value="" ${!r.host ? 'selected' : ''}>all sites</option>
          ${r.host ? `<option value="${esc(r.host)}" selected>${esc(r.host)}</option>` : ''}
        </select>
      </td>
      <td><button class="small-btn danger" data-del="${i}">Delete</button></td></tr>`).join('')
    || '<tr><td colspan="4" class="muted">Nothing learned yet. Type answers into forms and save them from the popup or side panel.</td></tr>';
}

async function load() {
  currentState = await AFStorage.getState();
  const { profiles, activeProfileId, activeProfile, settings } = currentState;

  $('#profileSelect').innerHTML = Object.values(profiles)
    .map((p) => `<option value="${esc(p.id)}" ${p.id === activeProfileId ? 'selected' : ''}>${esc(p.name)}</option>`)
    .join('');
  $('#delProfile').disabled = Object.keys(profiles).length <= 1;

  buildForm(activeProfile.fields || {});
  renderExperiences(activeProfile.experiences || []);
  renderEducations(activeProfile.educations || []);
  await renderResumes(activeProfile);
  await renderFileSyncStatus();

  $('#s_overwrite').checked = !!settings.overwrite;
  $('#s_highlight').checked = settings.highlight !== false;
  $('#s_learn').checked = settings.learn !== false;
  $('#s_floatingWidget').checked = !!settings.floatingWidget;
  $('#s_autoAttachResume').checked = settings.autoAttachResume !== false;
  $('#s_blockedHosts').value = (settings.blockedHosts || []).join('\n');

  await renderRules();
}

async function saveCurrentProfileFromDOM() {
  const state = await AFStorage.getState();
  const p = state.profiles[state.activeProfileId];
  const fields = { ...(p.fields || {}) };
  new FormData($('#profile')).forEach((v, k) => (fields[k] = String(v).trim()));
  p.fields = fields;
  p.experiences = collectExperiences();
  p.educations = collectEducations();
  p.resumeId = $('#activeResume').value || null;
  const syncRes = await AFStorage.saveProfiles(state.profiles, state.activeProfileId);
  currentState = await AFStorage.getState();
  await renderFileSyncStatus();
  flash(syncRes?.ok ? 'Saved & synced to file ✓' : 'Saved ✓');
}

$('#save').onclick = saveCurrentProfileFromDOM;

$('#profileSelect').onchange = async () => {
  const state = await AFStorage.getState();
  await AFStorage.saveProfiles(state.profiles, $('#profileSelect').value);
  await load();
};

$('#newProfile').onclick = async () => {
  const name = prompt('New profile name (e.g. "Frontend Engineer", "ML Intern"):');
  if (!name || !name.trim()) return;
  const state = await AFStorage.getState();
  const id = 'p_' + Date.now().toString(36);
  state.profiles[id] = AFStorage.createEmptyProfile(id, name.trim());
  await AFStorage.saveProfiles(state.profiles, id);
  await load();
  flash('Profile created ✓');
};

$('#renameProfile').onclick = async () => {
  const state = await AFStorage.getState();
  const cur = state.profiles[state.activeProfileId];
  const name = prompt('Rename profile:', cur.name);
  if (!name || !name.trim()) return;
  cur.name = name.trim();
  await AFStorage.saveProfiles(state.profiles, cur.id);
  await load();
};

$('#dupProfile').onclick = async () => {
  const state = await AFStorage.getState();
  const cur = state.profiles[state.activeProfileId];
  const name = prompt('Name for duplicated profile:', cur.name + ' (Copy)');
  if (!name || !name.trim()) return;
  const id = 'p_' + Date.now().toString(36);
  state.profiles[id] = {
    ...JSON.parse(JSON.stringify(cur)),
    id,
    name: name.trim(),
  };
  await AFStorage.saveProfiles(state.profiles, id);
  await load();
  flash('Duplicated ✓');
};

$('#delProfile').onclick = async () => {
  const state = await AFStorage.getState();
  if (Object.keys(state.profiles).length <= 1) return;
  const cur = state.profiles[state.activeProfileId];
  if (!confirm(`Delete profile "${cur.name}"?`)) return;
  delete state.profiles[state.activeProfileId];
  const nextId = Object.keys(state.profiles)[0];
  await AFStorage.saveProfiles(state.profiles, nextId);
  await load();
};

$('#addExp').onclick = () => {
  const exps = collectExperiences();
  exps.push({ title: '', company: '', start_date: '', end_date: '', current: false, description: '' });
  renderExperiences(exps);
};
$('#expList').addEventListener('click', (e) => {
  const idx = e.target.getAttribute('data-del-exp');
  if (idx == null) return;
  const exps = collectExperiences();
  exps.splice(Number(idx), 1);
  renderExperiences(exps);
});

$('#addEdu').onclick = () => {
  const edus = collectEducations();
  edus.push({ degree: '', major: '', university: '', graduation_year: '', gpa: '' });
  renderEducations(edus);
};
$('#eduList').addEventListener('click', (e) => {
  const idx = e.target.getAttribute('data-del-edu');
  if (idx == null) return;
  const edus = collectEducations();
  edus.splice(Number(idx), 1);
  renderEducations(edus);
});

$('#uploadResumeBtn').onclick = () => $('#uploadResume').click();
$('#uploadResume').onchange = async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  const saved = await AFStorage.saveResumeFile(file);
  const state = await AFStorage.getState();
  state.profiles[state.activeProfileId].resumeId = saved.id;
  await AFStorage.saveProfiles(state.profiles, state.activeProfileId);
  await load();
  flash('Resume uploaded ✓');
};
$('#activeResume').onchange = saveCurrentProfileFromDOM;
$('#deleteResumeBtn').onclick = async () => {
  const id = $('#activeResume').value;
  if (!id || !confirm('Delete this resume PDF from local storage?')) return;
  await AFStorage.deleteResume(id);
  await load();
  flash('Resume deleted');
};

['overwrite', 'highlight', 'learn', 'floatingWidget', 'autoAttachResume'].forEach((k) => {
  $('#s_' + k).onchange = async () => {
    const state = await AFStorage.getState();
    state.settings[k] = $('#s_' + k).checked;
    if (k === 'floatingWidget') state.settings.floatingWidgetUserSet = true;
    await AFStorage.saveSettings(state.settings);
    flash('Settings saved ✓');
  };
});
$('#s_blockedHosts').onchange = async () => {
  const state = await AFStorage.getState();
  state.settings.blockedHosts = $('#s_blockedHosts').value
    .split(/\r?\n/)
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  await AFStorage.saveSettings(state.settings);
  flash('Ignored sites updated ✓');
};

$('#filter').oninput = renderRules;
$('#rules').addEventListener('click', async (e) => {
  const i = e.target.getAttribute('data-del');
  if (i == null) return;
  const state = await AFStorage.getState();
  state.rules.splice(Number(i), 1);
  await AFStorage.saveRules(state.rules);
  renderRules();
});
$('#rules').addEventListener('change', async (e) => {
  const i = e.target.getAttribute('data-i');
  const hi = e.target.getAttribute('data-host-i');
  const state = await AFStorage.getState();
  if (i != null) {
    state.rules[Number(i)].value = e.target.value;
    state.rules[Number(i)].updated = Date.now();
  } else if (hi != null) {
    state.rules[Number(hi)].host = e.target.value || null;
    state.rules[Number(hi)].updated = Date.now();
  } else return;
  await AFStorage.saveRules(state.rules);
  flash('Rule updated ✓');
});

$('#linkSaveFile').onclick = async () => {
  try {
    await AFStorage.linkBackupFile('save');
    const res = await AFStorage.syncToLinkedFile({ interactive: true });
    currentState = await AFStorage.getState();
    await renderFileSyncStatus();
    flash(res.ok ? `Linked & synced to ${res.name} ✓` : 'Linked ✓');
  } catch (err) {
    if (err.name !== 'AbortError') alert('Could not link file: ' + err.message);
  }
};

$('#linkOpenFile').onclick = async () => {
  try {
    await AFStorage.linkBackupFile('open');
    const res = await AFStorage.loadFromLinkedFile({ interactive: true });
    if (res.ok) {
      await load();
      flash(`Loaded & linked ${res.name} ✓`);
    }
  } catch (err) {
    if (err.name !== 'AbortError') alert('Could not load linked file: ' + err.message);
  }
};

$('#syncFileBtn').onclick = async () => {
  const res = await AFStorage.syncToLinkedFile({ interactive: true });
  currentState = await AFStorage.getState();
  await renderFileSyncStatus();
  if (res.ok) flash(`Synced to ${res.name} ✓`);
  else alert('Link a local file first.');
};

$('#reloadFileBtn').onclick = async () => {
  if (!confirm('Overwrite current browser data with the contents of your linked file?')) return;
  try {
    const res = await AFStorage.loadFromLinkedFile({ interactive: true });
    if (res.ok) { await load(); flash('Restored from file ✓'); }
    else alert('No linked file found.');
  } catch (err) {
    alert('Restore failed: ' + err.message);
  }
};

$('#unlinkFileBtn').onclick = async () => {
  await AFStorage.unlinkBackupFile();
  currentState = await AFStorage.getState();
  await renderFileSyncStatus();
  flash('Unlinked');
};

$('#export').onclick = async () => {
  const payload = await AFStorage.buildExportPayload();
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `job-autofill-backup-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};

$('#importBtn').onclick = () => $('#import').click();
$('#import').onchange = async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  try {
    const json = JSON.parse(await file.text());
    await AFStorage.importPayload(json);
    await load();
    flash('Imported ✓');
  } catch (err) {
    alert('Import failed: ' + err.message);
  }
};

$('#wipe').onclick = async () => {
  if (!confirm('Delete profiles, learned answers, and settings from browser storage? (Your linked local JSON file on disk is NOT deleted.)')) return;
  await chrome.storage.local.clear();
  await load();
};

load();
