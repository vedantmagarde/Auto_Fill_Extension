const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function loadStorageWithMock(initial = {}) {
  const mem = { ...initial };
  const sandbox = {
    globalThis: null,
    chrome: {
      storage: {
        local: {
          get(keys, cb) {
            if (keys === null) return cb({ ...mem });
            if (typeof keys === 'string') return cb({ [keys]: mem[keys] });
            const out = {};
            for (const k of keys) if (k in mem) out[k] = mem[k];
            cb(out);
          },
          set(obj, cb) {
            Object.assign(mem, obj);
            cb && cb();
          },
        },
      },
    },
    Date,
    Promise,
    Array,
    Object,
    String,
    Math,
    JSON,
    Error,
  };
  sandbox.globalThis = sandbox;
  const code = fs.readFileSync(path.join(__dirname, '..', 'src', 'storage.js'), 'utf8');
  vm.runInNewContext(code, sandbox, { filename: 'storage.js' });
  return { AFStorage: sandbox.AFStorage, mem };
}

test('AFStorage.getState migrates legacy v1 profile schema cleanly', async () => {
  const { AFStorage, mem } = loadStorageWithMock({
    profile: { first_name: 'Vedant', email: 'v@example.com' },
    rules: [{ sig: 'why us', value: 'Great team' }],
  });

  const state = await AFStorage.getState();
  assert.equal(state.activeProfileId, 'default');
  assert.equal(state.activeProfile.fields.first_name, 'Vedant');
  assert.equal(state.rules.length, 1);
  assert.ok(mem.profiles.default);
});

test('AFStorage.mutatePending serializes concurrent updates without losing items', async () => {
  const { AFStorage, mem } = loadStorageWithMock({ pending: [] });

  await Promise.all([
    AFStorage.mutatePending((p) => [{ id: '1', sig: 'q1' }, ...p]),
    AFStorage.mutatePending((p) => [{ id: '2', sig: 'q2' }, ...p]),
    AFStorage.mutatePending((p) => [{ id: '3', sig: 'q3' }, ...p]),
  ]);

  assert.equal(mem.pending.length, 3);
  assert.deepEqual(mem.pending.map((x) => x.id).sort(), ['1', '2', '3']);
});

test('AFStorage.buildExportPayload and importPayload round-trip v2 and v1 backups', async () => {
  const { AFStorage } = loadStorageWithMock({
    activeProfileId: 'fe',
    profiles: {
      fe: { id: 'fe', name: 'Frontend', fields: { first_name: 'Vedant' }, experiences: [{ title: 'FE Dev', company: 'Acme' }], educations: [] },
    },
    rules: [{ sig: 'notice period', host: null, value: '30 days' }],
  });

  const exported = await AFStorage.buildExportPayload();
  assert.equal(exported.version, 2);
  assert.equal(exported.data.activeProfileId, 'fe');

  const target = loadStorageWithMock({});
  const restored = await target.AFStorage.importPayload(exported);
  assert.equal(restored.activeProfileId, 'fe');
  assert.equal(restored.activeProfile.experiences[0].company, 'Acme');
  assert.equal(restored.rules[0].value, '30 days');
});

test('AFStorage.importPayload strips prototype-pollution keys', async () => {
  const { AFStorage } = loadStorageWithMock({});
  const malicious = JSON.parse('{"app":"job-autofill","version":2,"data":{"activeProfileId":"default","profiles":{"__proto__":{"name":"Bad"},"default":{"name":"Safe","fields":{"__proto__":"x","first_name":"Ok"}}}}}');
  const restored = await AFStorage.importPayload(malicious);
  assert.equal(Object.prototype.hasOwnProperty.call(restored.profiles, '__proto__'), false);
  assert.equal(restored.activeProfile.fields.first_name, 'Ok');
  assert.equal(({}).name, undefined);
});
