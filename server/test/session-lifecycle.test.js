const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const {
  nextCredentialKeepaliveDelayMs,
  WX_KEEPALIVE_AHEAD_MIN_MS,
  WX_KEEPALIVE_AHEAD_MAX_MS,
  WX_KEEPALIVE_MIGRATION_MIN_MS,
  WX_KEEPALIVE_MIGRATION_MAX_MS,
  WX_KEEPALIVE_RETRY_BASE_MS,
  WX_KEEPALIVE_RETRY_MAX_MS,
  WX_KEEPALIVE_TERMINAL_RECHECK_MS,
} = require('../src/runtime/auto-code-refresh');
test('微信凭据按服务端有效期续期，不再每半小时真实刷新', () => {
  const now = Date.parse('2026-08-26T02:00:00Z');
  const account = { wxCredentialExpiresAt: now + 2 * 60 * 60000 };
  assert.equal(
    nextCredentialKeepaliveDelayMs(account, { now, random: () => 0 }),
    2 * 60 * 60000 - WX_KEEPALIVE_AHEAD_MIN_MS,
  );
  assert.equal(
    nextCredentialKeepaliveDelayMs(account, { now, random: () => 0.999999 }),
    2 * 60 * 60000 - WX_KEEPALIVE_AHEAD_MAX_MS,
  );

  const migration = nextCredentialKeepaliveDelayMs({}, { now, random: () => 0.5 });
  assert.ok(migration >= WX_KEEPALIVE_MIGRATION_MIN_MS);
  assert.ok(migration <= WX_KEEPALIVE_MIGRATION_MAX_MS);

  assert.equal(
    nextCredentialKeepaliveDelayMs(account, { reason: 'retry', failureCount: 1, random: () => 0 }),
    WX_KEEPALIVE_RETRY_BASE_MS,
  );
  assert.equal(
    nextCredentialKeepaliveDelayMs(account, { reason: 'retry', failureCount: 9, random: () => 0 }),
    WX_KEEPALIVE_RETRY_MAX_MS,
  );
  assert.equal(
    nextCredentialKeepaliveDelayMs(account, { reason: 'definitive', random: () => 0 }),
    WX_KEEPALIVE_TERMINAL_RECHECK_MS,
  );
});

test('在线账号不再按固定周期换 Code 或重启 Worker', () => {
  const source = fs.readFileSync(path.join(__dirname, '../src/runtime/auto-code-refresh.js'), 'utf8');
  const requestBlock = source.slice(
    source.indexOf('async function requestFarmCode'),
    source.indexOf('async function refreshAccountCode'),
  );
  const refreshBlock = source.slice(
    source.indexOf('async function refreshAccountCode'),
    source.indexOf('function armCredentialKeepalive'),
  );
  const scheduleBlock = source.slice(
    source.indexOf('function ensureCredentialKeepalive'),
    source.indexOf('function rescheduleAll'),
  );
  const keepaliveBlock = source.slice(
    source.indexOf('function armCredentialKeepalive'),
    source.indexOf('function ensureCredentialKeepalive'),
  );

  assert.doesNotMatch(requestBlock, /keepWxCredentialAlive/);
  assert.match(refreshBlock, /addOrUpdateAccount\(\{ id: account\.id, code \}\)/);
  assert.doesNotMatch(refreshBlock, /nextAccount\s*=\s*\{\s*\.\.\.account,\s*code\s*\}/);
  assert.doesNotMatch(scheduleBlock, /refreshAccountCode\s*\(\s*accountId\s*,\s*['"]timer['"]/);
  assert.match(scheduleBlock, /function scheduleAccount\(accountId\)\s*\{\s*stopAccount\(accountId, \{ resetNotices: false \}\);\s*workerStarted\(accountId\)/);
  assert.match(scheduleBlock, /function workerStarted[\s\S]*?ensureCredentialKeepalive\(accountId\)/);
  assert.match(scheduleBlock, /armCredentialKeepalive\(key, generation, mode\)/);
  assert.doesNotMatch(keepaliveBlock, /requestFarmCode\(|refreshAccountCode\(|restartWorker\(/);
  assert.match(keepaliveBlock, /setTimeoutTask/);
  assert.match(keepaliveBlock, /不换游戏 Code/);
});

test('Worker 每次启动后都会重新挂载凭据保活', () => {
  const source = fs.readFileSync(path.join(__dirname, '../src/runtime/worker-manager.js'), 'utf8');
  // 语义不绑定局部变量名：startWorker 末尾守卫式重挂保活，参数为 canonical
  // 账号对象的 id（真实消费新 expiry 的行为由 wx-online-rescan 链路用例覆盖）
  assert.match(source, /if \(typeof scheduleAccountRefresh === 'function'\) scheduleAccountRefresh\(\w+\.id, \{\s*preserveRecovery:[^}]+\}\);/);
});

test('Code 刷新和长凭据保活失败会留下脱敏进化线索', () => {
  const source = fs.readFileSync(path.join(__dirname, '../src/runtime/auto-code-refresh.js'), 'utf8');
  assert.match(source, /recordEvolutionIssue\('code_refresh_failed', 'error'\)/);
  assert.match(source, /recordEvolutionIssue\('credential_keepalive_failed', 'warn'\)/);
  assert.doesNotMatch(source, /recordRuntimeIssue\([^\n]*err\.message/);
});

