const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

/**
 * 微信失效提醒的自动触发边界（auto-code-refresh / relogin-reminder）。
 * 基线可运行：只 import 7e03ada 已存在的模块，通过对既有 API 注入
 * onWxCredentialDefinitivelyInvalid / shouldSkipOfflineReminder 依赖，
 * 在旧代码上以行为（回调未触发/跳过未生效）失败，而非 import 失败。
 */

const dataDir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'farm-wx-reminder-auto-'));
process.env.FARM_DATA_DIR = dataDir;
const adapter = require('../src/services/wx-login-adapter');
const { createAutoCodeRefreshService } = require('../src/runtime/auto-code-refresh');
test.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));

function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}

function fixture(t, keepAlive = async () => ({ Success: true }), { platform = 'wx' } = {}) {
  const account = {
    id: `auto-fixture-${platform}`, name: 'AutoFixture', platform,
    username: 'fixture-owner', wxid: 'fixture-openid',
    loginBuffer: 'fixture-buffer', refreshtoken: 'fixture-refresh',
    wxCredentialExpiresAt: Date.now() + 2 * 3600000,
  };
  const counters = { keepCalls: 0 };
  const callbacks = [];
  const original = adapter.getFarmCode;
  adapter.getFarmCode = async () => ({ Success: true, Data: { code: 'fixture-code' } });
  const svc = createAutoCodeRefreshService({
    store: { isAccountAutoLogin: () => true, getAutoCodeRefresh: () => ({ enabled: true }),
      getKickoutRelogin: () => ({ delayMinutes: 0.00001 }) },
    getAccounts: () => ({ accounts: [account] }),
    addOrUpdateAccount: patch => Object.assign(account, patch),
    resolveWorkerControls: () => ({ restartWorker: () => {} }),
    keepWxCredentialAlive: async acc => { counters.keepCalls += 1; return keepAlive(acc); },
    getCredentialKeepaliveDelayMs: () => (counters.keepCalls === 0 ? 1 : 100000),
    log: () => {}, addAccountLog: () => {},
    // 被测注入点：明确失效时的微信重扫提醒回调。
    onWxCredentialDefinitivelyInvalid: snapshot => callbacks.push(snapshot),
  });
  t.after(() => { svc.stopAccount(account.id); adapter.getFarmCode = original; });
  return { account, counters, callbacks, svc };
}

test('健康滚动续期不触发提醒回调', async (t) => {
  const { account, counters, callbacks, svc } = fixture(t, async () => ({
    Success: true, expiresAt: Date.now() + 24 * 3600000, refreshTokenRotated: true,
  }));
  account.wxCredentialExpiresAt = Date.now() - 1;
  assert.equal(await svc.refreshAccountCode(account.id, 'manual_relogin'), true);
  assert.equal(counters.keepCalls, 1);
  assert.equal(svc.isCredentialBlocked(account.id), false);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(callbacks.length, 0, '正常续期绝不提醒');
});

test('临时网络失败不触发提醒回调，也不阻断凭据', async (t) => {
  const { account, callbacks, svc } = fixture(t, async () => ({
    Success: false, Message: '无法连接微信服务器（网络波动），请稍后重试',
  }));
  account.wxCredentialExpiresAt = Date.now() - 1;
  await svc.refreshAccountCode(account.id, 'manual_relogin');
  assert.equal(svc.isCredentialBlocked(account.id), false, '网络波动不得判定凭据失效');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(callbacks.length, 0, '临时失败绝不提醒');
});

test('QQ 账号即使错误文案命中明确失效也不触发微信重扫回调', async (t) => {
  const { account, callbacks, svc } = fixture(t, async () => ({
    Success: false, definitive: true, Message: '微信授权范围已失效',
  }), { platform: 'qq' });
  account.wxCredentialExpiresAt = Date.now() - 1;
  await svc.refreshAccountCode(account.id, 'manual_relogin');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(callbacks.length, 0, '微信重扫提醒只面向原生 WX 账号');
});

test('回调抛错/拒绝不影响凭据阻断与刷新流程', async (t) => {
  const { account } = fixture(t, async acc => {
    acc.refreshtoken = 'rotated-again';
    return { Success: false, definitive: true, Message: '微信授权范围已失效' };
  });
  const svc2 = createAutoCodeRefreshService({
    store: { isAccountAutoLogin: () => true, getAutoCodeRefresh: () => ({ enabled: true }) },
    getAccounts: () => ({ accounts: [account] }),
    addOrUpdateAccount: () => {},
    resolveWorkerControls: () => ({ restartWorker: () => {} }),
    keepWxCredentialAlive: async () => ({ Success: false, definitive: true, Message: '微信授权范围已失效' }),
    getCredentialKeepaliveDelayMs: () => 100000,
    log: () => {}, addAccountLog: () => {},
    onWxCredentialDefinitivelyInvalid: () => { throw new Error('reminder exploded'); },
  });
  t.after(() => svc2.stopAccount(account.id));
  account.wxCredentialExpiresAt = Date.now() - 1;
  let completed = false;
  await assert.doesNotReject(async () => {
    await svc2.refreshAccountCode(account.id, 'manual_relogin');
    completed = true;
  });
  assert.equal(completed, true);
  assert.equal(svc2.isCredentialBlocked(account.id), true, '阻断语义不受提醒故障影响');
});

