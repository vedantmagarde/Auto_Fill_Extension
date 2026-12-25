(function (g) {
  const DB_NAME = 'AutoFillLocalDB';
  const DB_VERSION = 1;
  const RESUME_STORE = 'resumes';
  const HANDLE_STORE = 'handles';
  const LINKED_HANDLE_KEY = 'backup-file';

  const DEFAULT_SETTINGS = {
    overwrite: false,
    highlight: true,
    learn: true,
    floatingWidget: false,
    autoAttachResume: true,
    blockedHosts: [],
  };

  function createEmptyProfile(id = 'default', name = 'Default Profile') {
    return {
      id,
      name,
      fields: {},
      experiences: [],
      educations: [],
      resumeId: null,
    };
  }

  function sanitizeObject(obj) {
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return {};
    const out = {};
    for (const [k, v] of Object.entries(obj)) {
      if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
      out[k] = v;
    }
    return out;
  }

  function storageGet(keys) {
    return new Promise((resolve) => chrome.storage.local.get(keys, resolve));
  }

  function storageSet(obj) {
    return new Promise((resolve) => chrome.storage.local.set(obj, resolve));
  }

  function openDB() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(RESUME_STORE)) db.createObjectStore(RESUME_STORE, { keyPath: 'id' });
        if (!db.objectStoreNames.contains(HANDLE_STORE)) db.createObjectStore(HANDLE_STORE, { keyPath: 'id' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function idbGet(storeName, key) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, 'readonly');
      const req = tx.objectStore(storeName).get(key);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
  }

  async function idbGetAll(storeName) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, 'readonly');
      const req = tx.objectStore(storeName).getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
  }

  async function idbPut(storeName, value) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, 'readwrite');
      const req = tx.objectStore(storeName).put(value);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function idbDelete(storeName, key) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, 'readwrite');
      const req = tx.objectStore(storeName).delete(key);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  }

  async function getState() {
    const raw = await storageGet(null);
    let profiles = raw.profiles && typeof raw.profiles === 'object' ? raw.profiles : null;
    let activeProfileId = raw.activeProfileId || 'default';
    let migrated = false;

    if (!profiles || !Object.keys(profiles).length) {
      const def = createEmptyProfile('default', 'Default Profile');
      if (raw.profile && typeof raw.profile === 'object') {
        def.fields = { ...raw.profile };
      }
      profiles = { default: def };
      activeProfileId = 'default';
      migrated = true;
    }
    if (!profiles[activeProfileId]) {
      activeProfileId = Object.keys(profiles)[0];
      migrated = true;
    }

    const settings = { ...DEFAULT_SETTINGS, ...(raw.settings || {}) };
    if (!settings.floatingWidgetUserSet && settings.floatingWidget) {
      settings.floatingWidget = false;
      migrated = true;
    }
    if (!Array.isArray(settings.blockedHosts)) settings.blockedHosts = [];
    const rules = Array.isArray(raw.rules) ? raw.rules : [];
    const pending = Array.isArray(raw.pending) ? raw.pending : [];

    if (migrated) {
      await storageSet({
        profiles,
        activeProfileId,
        profile: profiles[activeProfileId].fields,
        settings,
      });
    }

    return {
      activeProfileId,
      profiles,
      activeProfile: profiles[activeProfileId],
      rules,
      pending,
      settings,
      fileSyncDirty: !!raw.fileSyncDirty,
      lastFileSyncAt: raw.lastFileSyncAt || 0,
      lastFileSyncName: raw.lastFileSyncName || '',
    };
  }

  async function saveProfiles(profiles, activeProfileId) {
    const active = profiles[activeProfileId] || profiles[Object.keys(profiles)[0]];
    await storageSet({
      profiles,
      activeProfileId: active.id,
      profile: active.fields || {},
      fileSyncDirty: true,
    });
    return tryAutoSync();
  }

  async function saveSettings(settings) {
    await storageSet({ settings: { ...DEFAULT_SETTINGS, ...settings }, fileSyncDirty: true });
    return tryAutoSync();
  }

  async function saveRules(rules) {
    await storageSet({ rules, fileSyncDirty: true });
    return tryAutoSync();
  }

  // Serialized queue prevents concurrent multi-frame writes from overwriting `pending`.
  let pendingQueue = Promise.resolve();
  function mutatePending(mutator) {
    const next = pendingQueue.then(async () => {
      const { pending = [] } = await storageGet('pending');
      const updated = await mutator(Array.isArray(pending) ? pending : []);
      if (updated !== undefined) {
        await storageSet({ pending: updated.slice(0, 80), fileSyncDirty: true });
      }
      return updated;
    });
    pendingQueue = next.catch(() => {});
    return next;
  }

  async function listResumes() {
    const all = await idbGetAll(RESUME_STORE);
    return all.map((r) => ({ id: r.id, name: r.name, type: r.type, size: r.size, updatedAt: r.updatedAt }));
  }

  async function saveResumeFile(file) {
    const buffer = await file.arrayBuffer();
    const id = 'res_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6);
    const record = {
      id,
      name: file.name,
      type: file.type || 'application/pdf',
      size: file.size,
      updatedAt: Date.now(),
      buffer,
    };
    await idbPut(RESUME_STORE, record);
    return { id: record.id, name: record.name, type: record.type, size: record.size, updatedAt: record.updatedAt };
  }

  async function getResumeData(id) {
    if (!id) return null;
    const rec = await idbGet(RESUME_STORE, id);
    if (!rec) return null;
    return {
      id: rec.id,
      name: rec.name,
      type: rec.type,
      size: rec.size,
      bytes: Array.from(new Uint8Array(rec.buffer)),
    };
  }

  async function deleteResume(id) {
    await idbDelete(RESUME_STORE, id);
    const state = await getState();
    let changed = false;
    for (const p of Object.values(state.profiles)) {
      if (p.resumeId === id) {
        p.resumeId = null;
        changed = true;
      }
    }
    if (changed) await saveProfiles(state.profiles, state.activeProfileId);
  }

  async function buildExportPayload() {
    const state = await getState();
    return {
      app: 'job-autofill',
      version: 2,
      exportedAt: new Date().toISOString(),
      data: {
        activeProfileId: state.activeProfileId,
        profiles: state.profiles,
        rules: state.rules,
        settings: state.settings,
      },
    };
  }

  async function importPayload(json) {
    if (!json || json.app !== 'job-autofill' || !json.data || typeof json.data !== 'object') {
      throw new Error('Not a valid Job AutoFill backup file');
    }
    const d = json.data;
    const safeSettings = { ...DEFAULT_SETTINGS, ...sanitizeObject(d.settings) };
    if (!Array.isArray(safeSettings.blockedHosts)) safeSettings.blockedHosts = [];
    const safeRules = Array.isArray(d.rules) ? d.rules.filter((r) => r && typeof r === 'object') : [];

    if (json.version === 1 || (!d.profiles && d.profile)) {
      const def = createEmptyProfile('default', 'Default Profile');
      def.fields = sanitizeObject(d.profile);
      await storageSet({
        activeProfileId: 'default',
        profiles: { default: def },
        profile: def.fields,
        rules: safeRules,
        settings: safeSettings,
        pending: Array.isArray(d.pending) ? d.pending : [],
        fileSyncDirty: false,
      });
      return getState();
    }

    const rawProfiles = sanitizeObject(d.profiles);
    const profiles = {};
    for (const [id, p] of Object.entries(rawProfiles)) {
      if (!p || typeof p !== 'object') continue;
      profiles[id] = {
        id,
        name: String(p.name || 'Profile'),
        fields: sanitizeObject(p.fields),
        experiences: Array.isArray(p.experiences) ? p.experiences : [],
        educations: Array.isArray(p.educations) ? p.educations : [],
        resumeId: p.resumeId || null,
      };
    }
    if (!Object.keys(profiles).length) profiles.default = createEmptyProfile();
    const activeProfileId = profiles[d.activeProfileId] ? d.activeProfileId : Object.keys(profiles)[0];

    await storageSet({
      activeProfileId,
      profiles,
      profile: profiles[activeProfileId].fields,
      rules: safeRules,
      settings: safeSettings,
      fileSyncDirty: false,
    });
    return getState();
  }

  async function getLinkedFileInfo() {
    try {
      const rec = await idbGet(HANDLE_STORE, LINKED_HANDLE_KEY);
      if (!rec || !rec.handle) return { linked: false, name: '', permission: 'none' };
      const permission = await rec.handle.queryPermission({ mode: 'readwrite' });
      return { linked: true, name: rec.handle.name, permission, handle: rec.handle };
    } catch {
      return { linked: false, name: '', permission: 'none' };
    }
  }

  async function linkBackupFile(mode = 'save') {
    if (typeof g.showSaveFilePicker !== 'function') {
      throw new Error('File System Access API is not available in this context.');
    }
    let handle;
    if (mode === 'open' && typeof g.showOpenFilePicker === 'function') {
      const [picked] = await g.showOpenFilePicker({
        types: [{ description: 'JSON backup', accept: { 'application/json': ['.json'] } }],
      });
      handle = picked;
    } else {
      handle = await g.showSaveFilePicker({
        suggestedName: 'personal-data.local.json',
        types: [{ description: 'JSON backup', accept: { 'application/json': ['.json'] } }],
      });
    }
    await idbPut(HANDLE_STORE, { id: LINKED_HANDLE_KEY, handle });
    await storageSet({ lastFileSyncName: handle.name });
    return handle;
  }

  async function unlinkBackupFile() {
    await idbDelete(HANDLE_STORE, LINKED_HANDLE_KEY);
    await storageSet({ lastFileSyncName: '', fileSyncDirty: false });
  }

  async function syncToLinkedFile({ interactive = false } = {}) {
    if (typeof g.window === 'undefined') return { ok: false, reason: 'no-window' };
    const info = await getLinkedFileInfo();
    if (!info.linked) return { ok: false, reason: 'not-linked' };
    let perm = info.permission;
    if (perm !== 'granted') {
      if (!interactive) return { ok: false, reason: 'needs-permission', name: info.name };
      perm = await info.handle.requestPermission({ mode: 'readwrite' });
      if (perm !== 'granted') return { ok: false, reason: 'denied', name: info.name };
    }
    const payload = await buildExportPayload();
    const writable = await info.handle.createWritable();
    await writable.write(JSON.stringify(payload, null, 2));
    await writable.close();
    const now = Date.now();
    await storageSet({ fileSyncDirty: false, lastFileSyncAt: now, lastFileSyncName: info.name });
    return { ok: true, name: info.name, syncedAt: now };
  }

  async function loadFromLinkedFile({ interactive = true } = {}) {
    const info = await getLinkedFileInfo();
    if (!info.linked) return { ok: false, reason: 'not-linked' };
    let perm = await info.handle.queryPermission({ mode: 'read' });
    if (perm !== 'granted') {
      if (!interactive) return { ok: false, reason: 'needs-permission', name: info.name };
      perm = await info.handle.requestPermission({ mode: 'read' });
      if (perm !== 'granted') return { ok: false, reason: 'denied', name: info.name };
    }
    const file = await info.handle.getFile();
    const text = await file.text();
    const json = JSON.parse(text);
    await importPayload(json);
    return { ok: true, name: info.name };
  }

  async function tryAutoSync() {
    try {
      return await syncToLinkedFile({ interactive: false });
    } catch {
      return { ok: false, reason: 'error' };
    }
  }

  g.AFStorage = {
    DEFAULT_SETTINGS,
    createEmptyProfile,
    storageGet,
    storageSet,
    getState,
    saveProfiles,
    saveSettings,
    saveRules,
    mutatePending,
    listResumes,
    saveResumeFile,
    getResumeData,
    deleteResume,
    buildExportPayload,
    importPayload,
    getLinkedFileInfo,
    linkBackupFile,
    unlinkBackupFile,
    syncToLinkedFile,
    loadFromLinkedFile,
    tryAutoSync,
  };
})(globalThis);
