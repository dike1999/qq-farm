const test = require('node:test'); const assert = require('node:assert/strict');
const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');
const vm = require('node:vm'); const { EventEmitter } = require('node:events'); const { createRequire } = require('node:module');
const tempRoot = fs.realpathSync(os.tmpdir());
const prefix = path.resolve(tempRoot, 'session-handoff-failure-');
assert.equal(path.dirname(prefix), tempRoot);
const temporary = fs.mkdtempSync(prefix); process.env.FARM_DATA_DIR = temporary;
test.after(() => fs.rmSync(temporary, { recursive: true, force: true }));
const registry = require('../src/runtime/session-registry');
const barrier = require('../src/runtime/session-handoff-barrier');
const { collectSessionProofs } = require('../src/runtime/session-update');
const { createWxRestartCoordinator } = require('../src/runtime/wx-restart-handoff');
const head = 'a'.repeat(40); let fixtureId = 0;
function fixture() {
  const dataDir = path.resolve(temporary, `case-${++fixtureId}`); assert.ok(dataDir.startsWith(temporary + path.sep));
  fs.mkdirSync(dataDir, { mode: 0o700 });
  const request = { nonce: `synthetic-handoff-${fixtureId}`, targetCommit: head,
    oldPid: process.pid, oldStartTicks: registry.processStarttime(process.pid) };
  const begin = () => barrier.beginSessionBarrier({ dataDir, nonce: request.nonce,
    blockedPid: request.oldPid, blockedStarttime: request.oldStartTicks });
  return { dataDir, request, begin, release: () => barrier.releaseSessionBarrier(dataDir, request.nonce) };
}

const linuxOnly = process.platform === 'linux' ? false : 'persistent sessions require Linux /proc';
function vmModule(relative, overrides) {
  const filename = path.resolve(__dirname, '../src', relative); const native = createRequire(filename); const module = { exports: {} };
  vm.runInNewContext(fs.readFileSync(filename, 'utf8'), { module, exports: module.exports, process, Buffer, Date, console,
    require: name => overrides[name] || native(name), setTimeout, clearTimeout }, { filename });
  return module.exports;
}

test('an empty persistent host set still validates its barrier; legacy coordinators need no barrier', { skip: linuxOnly }, async () => {
  const f = fixture(); let validations = 0;
  const base = { getAccounts: () => ({ accounts: [] }), isAutoLogin: () => true, workers: {}, autoCodeRefresh: {} };
  const persistent = createWxRestartCoordinator({ ...base, preparePersistentSessions: async () => { f.begin(); return []; },
    validatePersistentSessions: proofs => { assert.equal(proofs.length, 0); validations++; return false; },
    releasePersistentSessions: f.release });
  assert.equal((await persistent.prepareWxRestart(f.request)).ok, false);
  assert.equal(validations, 1); assert.equal(barrier.readSessionBarrier(f.dataDir), null);
  const legacy = createWxRestartCoordinator(base); const prepared = await legacy.prepareWxRestart(f.request);
  assert.equal(prepared.ok, true); assert.equal(await legacy.validateWxRestart(prepared.handoff), true);
});

test('proof collection releases only its own barrier after read failure or cancellation', { skip: linuxOnly }, async () => {
  for (const cancelled of [false, true]) {
    const f = fixture(); let checks = 0;
    if (!cancelled) fs.writeFileSync(path.join(f.dataDir, 'accounts.json'), '{malformed');
    else { f.begin(); fs.writeFileSync(path.join(f.dataDir, 'persistent-sessions/bootstrap-aaaa.json'), '{}'); }
    await assert.rejects(collectSessionProofs(f.dataDir, { barrier: { nonce: f.request.nonce,
      blockedPid: process.pid, blockedStarttime: f.request.oldStartTicks }, guard: () => !cancelled || ++checks < 2 }));
    assert.equal(barrier.readSessionBarrier(f.dataDir), null);
    f.begin(); barrier.releaseSessionBarrier(f.dataDir, 'unrelated-nonce');
    assert.equal(barrier.readSessionBarrier(f.dataDir).nonce, f.request.nonce); f.release();
  }
});

test('successful preparation transfers cleanup, while coordinator failure always releases it', { skip: linuxOnly }, async () => {
  for (const success of [false, true]) {
    const f = fixture();
    const coordinator = createWxRestartCoordinator({ getAccounts: () => ({ accounts: [] }), isAutoLogin: () => true, workers: {}, autoCodeRefresh: {},
      preparePersistentSessions: async () => { f.begin(); if (!success) throw new Error('synthetic scan failure'); return []; },
      validatePersistentSessions: () => true, releasePersistentSessions: f.release });
    if (!success) await assert.rejects(coordinator.prepareWxRestart(f.request), /synthetic scan failure/);
    else {
      assert.equal((await coordinator.prepareWxRestart(f.request)).ok, true);
      assert.equal(barrier.readSessionBarrier(f.dataDir).nonce, f.request.nonce);
      coordinator.cancelWxRestart(f.request);
    }
    assert.equal(barrier.readSessionBarrier(f.dataDir), null);
  }
});

test('zombie owner/blocked identities neither retain nor create a live barrier', { skip: linuxOnly }, () => {
  const f = fixture(); f.begin(); let liveChecks = 0;
  const isolated = vmModule('runtime/session-handoff-barrier.js', { './session-records': { ...registry,
    processIsLive: () => { liveChecks++; return false; } } });
  assert.equal(isolated.readSessionBarrier(f.dataDir), null);
  assert.equal(f.begin().nonce, f.request.nonce, 'the actual live owner remains valid');
  assert.throws(() => isolated.beginSessionBarrier({ dataDir: f.dataDir, nonce: 'different-nonce',
    blockedPid: process.pid, blockedStarttime: f.request.oldStartTicks }), /identity changed/);
  assert.ok(liveChecks >= 2); f.release();
});

test('a deleted account with a reaped or zombie host does not block final readiness', { skip: linuxOnly }, async () => {
  const f = fixture();
  const observed = [];
  let alive = true;
  const isolated = vmModule('runtime/session-update.js', { './session-records': { ...require('../src/runtime/session-records'),
    processIsLive: (pid, start) => { observed.push([pid, start]); return alive; } } });
  const request = { dataDir: f.dataDir, final: true, expectedBusinessCommit: head,
    proofs: [{ accountId: 'synthetic-deleted', pid: 12345, starttime: 'synthetic-old-start', binding: 'synthetic-old-binding' }] };
  assert.equal((await isolated.verifySessionProofs(request)).ok, false, 'deletion alone cannot release a live host');
  alive = false;
  const result = await isolated.verifySessionProofs(request);
  assert.equal(result.ok, true);
  assert.equal(result.outcomes[0].state, 'changed_by_account_action');
  assert.deepEqual(observed, [[12345, 'synthetic-old-start'], [12345, 'synthetic-old-start']]);
});

