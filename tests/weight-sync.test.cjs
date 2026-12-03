// Offline route contract tests: no real Next runtime, auth, storage or network.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

function harness(route, { authorized = true, storageFails = false } = {}) {
  const calls = [];
  const json = (body, init = {}) => ({ status: init.status ?? 200, body });
  const excel = {
    SHEETS: { WEIGHT: 'weight', BODY_FAT: 'bodyFat', SLEEP: 'sleep', ACTIVE_ENERGY: 'activity' },
    withUser(user, fn) { assert.equal(user, 'synthetic-user'); return fn(); },
    getUser() { return 'synthetic-user'; },
    async syncRecord(...args) {
      if (storageFails) throw new Error('Synthetic storage failure');
      calls.push(args);
    },
  };
  const modules = {
    'next/server': { NextResponse: { json } },
    '@/lib/excel': excel,
    '@/lib/auth-server': {
      async requireSyncUser() { return authorized ? { user_id: 'synthetic-user' } : null; },
      unauthorized() { return json({ status: 'error' }, { status: 401 }); },
    },
  };
  const source = readFileSync(resolve(__dirname, `../src/app/api/${route}/route.ts`), 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  });
  const sandbox = {
    exports: {},
    require(name) {
      if (!Object.hasOwn(modules, name)) throw new Error(`Unexpected module: ${name}`);
      return modules[name];
    },
    fetch() { throw new Error('Network forbidden in offline tests'); },
    console: { log() {}, error() {} },
  };
  vm.runInNewContext(outputText, sandbox, { filename: `${route}/route.ts`, timeout: 5000 });
  return {
    calls,
    async post(body, { raw = false } = {}) {
      const text = raw ? body : JSON.stringify(body);
      const response = await sandbox.exports.POST({
        headers: { get: () => 'application/json' },
        text: async () => text,
        json: async () => JSON.parse(text),
      });
      // Normalize VM objects into this realm for strict assertions.
      return JSON.parse(JSON.stringify(response));
    },
  };
}

const importBody = {
  mode: 'merge',
  weight: [{ start: '2026-01-01T16:30:00Z', value: 70.16 }],
};
const syncBody = {
  records: [{ type: 'weight', value: 70.1, unit: 'kg', date: '2026-01-02', source: 'Apple Health' }],
};

test('import: weight only uses Shanghai sample date and writes no other metric', async () => {
  const h = harness('import');
  const r = await h.post(importBody);
  assert.equal(r.body.status, 'ok');
  assert.deepEqual(r.body.synced, { sleep: 0, activity: 0, weight: 1, bodyFat: 0 });
  assert.deepEqual(h.calls, [['weight', '2026-01-02', '体重(kg)', 70.2, 'Apple Health']]);
});

test('import: latest sample within one day wins regardless of input order', async () => {
  const older = { start: '2026-01-02T08:00:00+08:00', value: 70.3 };
  const newer = { start: '2026-01-02T09:00:00+08:00', value: 70.1 };
  for (const weight of [[older, newer], [newer, older]]) {
    const h = harness('import');
    const r = await h.post({ mode: 'merge', weight });
    assert.equal(r.body.synced.weight, 1);
    assert.equal(h.calls.length, 1);
    assert.equal(h.calls[0][3], 70.1);
  }
});

test('sync: weight only reports one success and no failures', async () => {
  const h = harness('sync');
  const r = await h.post(syncBody);
  assert.equal(r.body.status, 'ok');
  assert.deepEqual(r.body.failed, []);
  assert.deepEqual(r.body.synced, [{ type: 'weight', date: '2026-01-02', status: 'ok' }]);
  assert.deepEqual(h.calls, [['weight', '2026-01-02', '体重(kg)', 70.1, 'Apple Health']]);
});

for (const [route, body] of [['import', importBody], ['sync', syncBody]]) {
  test(`${route}: rejected authentication never writes`, async () => {
    const h = harness(route, { authorized: false });
    assert.equal((await h.post(body)).status, 401);
    assert.equal(h.calls.length, 0);
  });
  test(`${route}: invalid JSON fails without writing`, async () => {
    const h = harness(route);
    assert.equal((await h.post('{', { raw: true })).status, 400);
    assert.equal(h.calls.length, 0);
  });
  test(`${route}: storage failure cannot report success`, async () => {
    const h = harness(route, { storageFails: true });
    const r = await h.post(body);
    assert.equal(r.body.status, 'error');
    assert.equal(h.calls.length, 0);
  });
}

test('import: invalid sample date yields zero count, so status alone is insufficient', async () => {
  const h = harness('import');
  const r = await h.post({ mode: 'merge', weight: [{ start: 'invalid', value: 70.1 }] });
  assert.equal(r.body.synced.weight, 0);
  assert.equal(h.calls.length, 0);
});

test('sync: empty records fail without writing', async () => {
  const h = harness('sync');
  assert.equal((await h.post({ records: [] })).status, 400);
  assert.equal(h.calls.length, 0);
});
