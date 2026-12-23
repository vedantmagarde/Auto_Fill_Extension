const $ = (s) => document.querySelector(s);
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const labelOf = Object.fromEntries(AF_FIELDS.map((f) => [f.key, f.label]));

function buildForm(profile) {
  const groups = {};
  AF_FIELDS.forEach((f) => (groups[f.group] = groups[f.group] || []).push(f));
  $('#profile').innerHTML = Object.entries(groups).map(([g, fs]) => `
    <fieldset><legend>${esc(g)}</legend><div class="grid">
      ${fs.map((f) => `<label class="${f.long ? 'wide' : ''}">${esc(f.label)}${f.sensitive ? ' <span class="sens">(never auto-filled)</span>' : ''}
        ${f.long ? `<textarea name="${f.key}">${esc(profile[f.key])}</textarea>` : `<input name="${f.key}" value="${esc(profile[f.key])}">`}
      </label>`).join('')}
    </div></fieldset>`).join('');
}

async function load() {
  const { profile = {}, settings = {} } = await chrome.storage.local.get(['profile', 'settings']);
  buildForm(profile);
  $('#s_overwrite').checked = !!settings.overwrite;
  $('#s_highlight').checked = settings.highlight !== false;
  $('#s_learn').checked = settings.learn !== false;
  renderRules();
}

function flash(t) { $('#status').textContent = t; setTimeout(() => ($('#status').textContent = ''), 2500); }

$('#save').onclick = async () => {
  const { profile = {} } = await chrome.storage.local.get('profile');
  new FormData($('#profile')).forEach((v, k) => (profile[k] = String(v).trim()));
  await chrome.storage.local.set({ profile });
  flash('Saved ✓');
};

['overwrite', 'highlight', 'learn'].forEach((k) => {
  $('#s_' + k).onchange = async () => {
    const { settings = {} } = await chrome.storage.local.get('settings');
    settings[k] = $('#s_' + k).checked;
    await chrome.storage.local.set({ settings });
    flash('Settings saved ✓');
  };
});

async function renderRules() {
  const { rules = [] } = await chrome.storage.local.get('rules');
  const q = $('#filter').value.toLowerCase();
  $('#ruleCount').textContent = `(${rules.length})`;
  $('#rules').innerHTML = rules
    .map((r, i) => ({ r, i }))
    .filter(({ r }) => !q || (r.label + ' ' + (r.value || '') + ' ' + (r.key || '')).toLowerCase().includes(q))
    .sort((a, b) => (b.r.updated || 0) - (a.r.updated || 0))
    .map(({ r, i }) => `<tr>
      <td>${esc(r.label)}</td>
      <td class="v">${r.key ? `<i>Profile field:</i> ${esc(labelOf[r.key] || r.key)}` : `<textarea data-i="${i}" style="width:100%">${esc(r.value)}</textarea>`}</td>
      <td>${esc(r.host || 'all sites')}</td>
      <td><button class="small-btn" data-del="${i}">Delete</button></td></tr>`).join('') || '<tr><td colspan="4" class="muted">Nothing learned yet. Type answers into forms and save them from the extension popup.</td></tr>';
}

$('#filter').oninput = renderRules;
$('#rules').addEventListener('click', async (e) => {
  const i = e.target.getAttribute('data-del');
  if (i == null) return;
  const { rules = [] } = await chrome.storage.local.get('rules');
  rules.splice(Number(i), 1);
  await chrome.storage.local.set({ rules });
  renderRules();
});
$('#rules').addEventListener('change', async (e) => {
  const i = e.target.getAttribute('data-i');
  if (i == null) return;
  const { rules = [] } = await chrome.storage.local.get('rules');
  rules[Number(i)].value = e.target.value;
  rules[Number(i)].updated = Date.now();
  await chrome.storage.local.set({ rules });
  flash('Answer updated ✓');
});

$('#export').onclick = async () => {
  const data = await chrome.storage.local.get(null);
  const blob = new Blob([JSON.stringify({ app: 'job-autofill', version: 1, data }, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `job-autofill-backup-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
};
$('#importBtn').onclick = () => $('#import').click();
$('#import').onchange = async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  try {
    const json = JSON.parse(await file.text());
    if (json.app !== 'job-autofill' || !json.data) throw new Error('Not a Job AutoFill backup file');
    await chrome.storage.local.set(json.data);
    await load();
    flash('Imported ✓');
  } catch (err) { alert('Import failed: ' + err.message); }
};

$('#wipe').onclick = async () => {
  if (!confirm('Delete your profile, learned answers and settings? Export a backup first if unsure.')) return;
  await chrome.storage.local.clear();
  load();
};

load();
