/**
 * 当日事件日志：重要事件一条条记流水（带时间/级别/摘要），只保留当天。
 * 与 winston 运行日志互补：那个是全量排查用，这个是给人看的「今天发生了什么」。
 * 落盘 server/data/daily-events-<accountId>.json，跨日自动清空。
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { getDataDir, getDataFile } = require('../config/runtime-paths');
const { readJsonFile, writeJsonFileAtomic } = require('./json-db');
const { collectRuntimePrivacyTerms, redactExternalText } = require('./privacy-guard');

const MAX_EVENTS = 500;
const MAX_FILE_EVENTS = 2000;

const accounts = new Map(); // accountId -> { date, events: [] }
const AUTOMATION_CATEGORIES = new Set(['task', 'rewards', 'warehouse', 'fertilizer', 'land', 'shop', 'friend', 'activity', 'ranch', 'login']);

/** 面板内部 id → 真实账号标识（微信号 / QQ号），文件名/历史按此分组。 */
function automationAccountKey(accountId) {
  try {
    const accounts = require('../models/store').getAccounts().accounts || [];
    const account = accounts.find(row => String(row.id) === String(accountId));
    if (account?.platform === 'wx') {
      const wxid = String(account.wxid || '').trim();
      if (wxid) return `wx:${wxid}`;
    }
    const qq = String(account?.qq ?? account?.uin ?? '').trim();
    if (qq) return `qq:${qq}`;
  } catch {}
  return `account:${String(accountId || 'default')}`;
}

function accountFileKey(accountId) {
  return automationAccountKey(accountId).replace(/:/g, '-');
}

function todayKeyAt(at) {
  const date = new Date(Number(at) + 8 * 3600 * 1000);
  return Number.isFinite(date.getTime()) ? date.toISOString().slice(0, 10) : '';
}

function eventsFile(accountId, day = todayKey()) {
  const key = accountFileKey(accountId);
  // 账号键会拼进文件名，必须挡住越界与符号链接，避免写到数据目录之外。
  if (!/^[\w-]{1,120}$/.test(key)) throw new Error('invalid_event_account');
  const root = path.resolve(getDataDir());
  const file = path.resolve(root, `daily-events-${key}-${day}.json`);
  if (!file.startsWith(root + path.sep)) throw new Error('invalid_event_account');
  for (let dir = file; ; dir = path.dirname(dir)) {
    try {
      if (fs.lstatSync(dir).isSymbolicLink()) throw new Error('invalid_event_account');
    } catch (error) {
      if (error.message === 'invalid_event_account') throw error;
      if (error.code !== 'ENOENT') throw error;
    }
    // 数据目录之上的路径（如 macOS 的 /var）属于用户选择，不在校验范围。
    if (dir === root) break;
  }
  return file;
}

function legacyAutomationFile(accountId, day = todayKey()) {
  const id = String(accountId || 'default');
  if (!/^[\w-]{1,80}$/.test(id)) throw new Error('invalid_event_account');
  return getDataFile(`automation-actions-${id}-${day}.jsonl`);
}

function validActionReceipt(receipt) {
  return Number.isSafeInteger(receipt?.at) && receipt.at > 0 && !!todayKeyAt(receipt.at)
    && typeof receipt.id === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(receipt.id);
}

function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function readLegacyAutomationEvents(accountId, day) {
  let fd;
  try {
    fd = fs.openSync(legacyAutomationFile(accountId, day), fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
    const size = fs.fstatSync(fd).size;
    const start = Math.max(0, size - 1024 * 1024);
    const buffer = Buffer.alloc(size - start);
    const bytes = fs.readSync(fd, buffer, 0, buffer.length, start);
    const lines = buffer.subarray(0, bytes).toString('utf8').split('\n');
    if (start > 0) lines.shift();
    const seen = new Set();
    return lines.flatMap(line => {
      try {
        const entry = JSON.parse(line);
        if (entry.kind !== 'automation-action' || !AUTOMATION_CATEGORIES.has(entry.category)
          || entry.type !== `auto_${entry.category}` || typeof entry.message !== 'string'
          || todayKeyAt(entry.at) !== day) return [];
        if (entry.id && seen.has(entry.id)) return [];
        if (entry.id) seen.add(entry.id);
        return [entry];
      } catch { return []; }
    }).sort((a, b) => a.at - b.at);
  } catch { return []; }
  finally { if (fd !== undefined) fs.closeSync(fd); }
}

function mergeEventList(list, events) {
  const eventKey = entry => entry.id || `${entry.kind || ''}|${entry.at}|${entry.type || ''}|${entry.message || ''}`;
  const seen = new Set(list.map(eventKey));
  for (const entry of events) {
    if (!entry || !Number.isFinite(entry.at)) continue;
    const key = eventKey(entry);
    if (seen.has(key)) continue;
    seen.add(key);
    list.push(entry);
  }
  list.sort((a, b) => a.at - b.at);
  return list;
}

function legacyAutomationDoc(accountId, day) {
  try {
    const doc = readJsonFile(getDataFile(`automation-history-${day}.json`), null);
    if (!doc?.accounts) return [];
    const keys = [automationAccountKey(accountId), String(accountId || 'default'), 'default'];
    const events = [];
    for (const key of keys) {
      if (Array.isArray(doc.accounts[key])) mergeEventList(events, doc.accounts[key]);
    }
    return events;
  } catch { return []; }
}

function legacyDailyEvents(accountId, day) {
  try {
    const doc = readJsonFile(getDataFile(`daily-events-${String(accountId || 'default')}.json`), null);
    if (doc?.date === day && Array.isArray(doc.events)) return doc.events;
  } catch {}
  return [];
}

function loadDayDoc(accountId, day = todayKey()) {
  const file = eventsFile(accountId, day);
  let doc = readJsonFile(file, null);
  if (!doc || doc.date !== day || !Array.isArray(doc.events)) {
    doc = { date: day, account: accountFileKey(accountId), updatedAt: Date.now(), events: [] };
  }
  const combined = [...doc.events];
  if (doc.migrated !== true) {
    combined.push(
      ...legacyDailyEvents(accountId, day),
      ...legacyAutomationDoc(accountId, day),
      ...readLegacyAutomationEvents(accountId, day),
    );
  }
  doc.events = mergeEventList([], combined);
  doc.migrated = true;
  return doc;
}

function writeDayDoc(accountId, doc) {
  doc.updatedAt = Date.now();
  writeJsonFileAtomic(eventsFile(accountId, doc.date), doc);
  try { fs.chmodSync(eventsFile(accountId, doc.date), 0o600); } catch {}
}

function withDayLock(accountId, day, fn) {
  const file = eventsFile(accountId, day);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const lock = `${file}.lock`;
  const deadline = Date.now() + 3000;
  let fd;
  while (fd === undefined) {
    try {
      fd = fs.openSync(lock, 'wx', 0o600);
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      try {
        if (Date.now() - fs.statSync(lock).mtimeMs > 5000) fs.unlinkSync(lock);
      } catch {}
      if (Date.now() > deadline) throw new Error('events_lock_timeout');
      sleepSync(20);
    }
  }
  try {
    const doc = loadDayDoc(accountId, day);
    const result = fn(doc);
    writeDayDoc(accountId, doc);
    return result;
  } finally {
    fs.closeSync(fd);
    try { fs.unlinkSync(lock); } catch {}
  }
}

// 每天、每个账号一个 JSON：普通事件与自动化动作写在同一份文件里，长期保留不覆写。
function recordAutomationEvent(accountId, category, message, level = 'info', receipt) {
  if (!AUTOMATION_CATEGORIES.has(category)) return false;
  if (receipt && !validActionReceipt(receipt)) return false;
  const at = receipt ? receipt.at : Date.now();
  const day = todayKeyAt(at);
  if (!day) return false;
  const entry = { kind: 'automation-action', id: receipt?.id || crypto.randomUUID(), at, category,
    level: ['warn', 'error'].includes(level) ? level : 'info', type: `auto_${category}`,
    message: String(message || '').slice(0, 300) };
  try {
    withDayLock(accountId, day, (doc) => {
      doc.events = mergeEventList(doc.events || [], [entry]);
    });
    return true;
  } catch { return false; }
}

function readAutomationEvents(accountId, day = todayKey()) {
  const doc = loadDayDoc(accountId, day);
  return (doc.events || [])
    .filter(entry => entry.kind === 'automation-action' && AUTOMATION_CATEGORIES.has(entry.category));
}

function listAutomationDays(accountId) {
  const key = accountFileKey(accountId);
  const prefix = `daily-events-${key}-`;
  const days = new Set();
  try {
    for (const name of fs.readdirSync(getDataDir())) {
      if (name.startsWith(prefix) && name.endsWith('.json')) {
        const day = name.slice(prefix.length, -5);
        if (/^\d{4}-\d{2}-\d{2}$/.test(day)) days.add(day);
      }
      const history = /^automation-history-(\d{4}-\d{2}-\d{2})\.json$/.exec(name);
      if (history) days.add(history[1]);
      const legacy = /^automation-actions-.+-(\d{4}-\d{2}-\d{2})\.jsonl$/.exec(name);
      if (legacy) days.add(legacy[1]);
    }
  } catch {}
  return [...days].sort().reverse();
}

function readAutomationHistory(accountId, day) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(day || ''))) return [];
  return readAutomationEvents(accountId, day);
}

function todayKey() {
  const d = new Date(Date.now() + 8 * 3600 * 1000); // 北京时间跨日
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

function load(accountId) {
  const day = todayKey();
  return loadDayDoc(accountId, day);
}

/**
 * 记录一条当日事件
 */
function recordEvent(accountId, level, type, message) {
  const day = todayKey();
  let recorded;
  try {
    withDayLock(accountId, day, (doc) => {
      const events = doc.events || (doc.events = []);
      const last = events[events.length - 1];
      const entry = {
        at: Date.now(),
        level: level === 'warn' || level === 'error' ? level : 'info',
        type: String(type || 'event').slice(0, 40),
        message: String(message || '').slice(0, 300),
      };
      if (last && last.kind !== 'automation-action' && last.type === entry.type && last.message === entry.message
        && entry.at - last.at < 30_000) {
        last.count = (last.count || 1) + 1;
        last.at = entry.at;
        recorded = last;
      }
      else {
        mergeEventList(events, [entry]);
        recorded = entry;
      }
    });
  } catch {
    return;
  }

  if (recorded && (recorded.level === 'warn' || recorded.level === 'error')) {
    try {
      require('./evolution-issue-inbox').recordRuntimeIssue(recorded.type, recorded.level, recorded.at);
    } catch { /* 问题摘要记录失败不能影响主流程 */ }
  }
}

function getTodayEvents(accountId) {
  return (load(accountId).events || []).slice(-MAX_FILE_EVENTS);
}

function readPersistedTodayEvents(accountId) {
  return getTodayEvents(accountId);
}

function sanitizeShareableMessage(event, runtimeTerms) {
  const type = String(event && event.type || 'event').slice(0, 40);
  let message = redactExternalText(String(event && event.message || ''));
  for (const term of [...runtimeTerms].sort((left, right) => right.length - left.length)) {
    message = message.split(term).join('[PERSONAL]');
  }
  // 偷菜事件的旧记录直接包含好友昵称；即使昵称尚未进入本机 denylist，也不能外发。
  if (type === 'steal' && message.startsWith('偷取 ')) {
    const countMatch = message.match(/\s(\d+) 个/u);
    if (countMatch && Number.isInteger(countMatch.index)) {
      const suffix = message.slice(countMatch.index + countMatch[0].length);
      message = `偷取 好友 ${countMatch[1]} 个${suffix}`;
    }
  }
  if (type === 'auto_ranch') {
    const label = ['自动偷取好友牧场产物', '自动帮好友清理牧场'].find(value => message.startsWith(`${value}（`));
    if (label) {
      const receipt = message.match(/）已确认 · (\d+)\/\d+ 项/u);
      message = `${label}已确认${receipt ? ` · ${receipt[1]} 项` : ''}`;
    }
  }
  return message
    .replace(/\b(gid|openid|uin|wxid)\s*[:=：]\s*[\w-]+/gi, '$1=[IDENTIFIER]')
    .replace(/\b[\w.%+-]+@[\w.-]+\.[A-Z]{2,}\b/gi, '[EMAIL]')
    .replace(/[\r\n\t]+/g, ' ')
    .trim()
    .slice(0, 500);
}

/**
 * 诊断偷菜问题时保留好友昵称，但凭据、网络地址和账号标识仍必须脱敏。
 * 此函数只处理已经明确属于偷菜/被偷的短文本，不可用于导出任意运行日志。
 */
function sanitizeStealDiagnosticText(value) {
  return redactExternalText(String(value || ''))
    .replace(/\b(gid|openid|uin|wxid)\s*[:=：]\s*[\w-]+/gi, '$1=[IDENTIFIER]')
    .replace(/\b[\w.%+-]+@[\w.-]+\.[A-Z]{2,}\b/gi, '[EMAIL]')
    .replace(/[\r\n\t]+/g, ' ')
    .trim()
    .slice(0, 500);
}

function sanitizeFriendName(value) {
  const name = String(value || '').trim();
  if (!name || /^GID\s*[:=：]/i.test(name)) return '未知好友';
  return sanitizeStealDiagnosticText(name).slice(0, 80) || '未知好友';
}

function formatShareableTime(timestamp) {
  const date = new Date((Number(timestamp) || 0) + 8 * 3600 * 1000);
  const pad = value => String(value).padStart(2, '0');
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())} `
    + `${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())} +08:00`;
}

/** 构造可交给他人排查的脱敏文本，不包含账号 ID/名称或好友昵称。 */
function buildShareableDailyEventLog(events, options = {}) {
  const date = String(options.date || todayKey());
  const runtimeTerms = options.runtimeTerms || collectRuntimePrivacyTerms();
  const rows = (Array.isArray(events) ? events : []).slice(-MAX_EVENTS).map((event) => {
    const level = event && (event.level === 'warn' || event.level === 'error') ? event.level : 'info';
    const type = String(event && event.type || 'event').replace(/[^\w-]/g, '').slice(0, 40) || 'event';
    const count = Math.max(1, Number(event && event.count) || 1);
    const repeat = count > 1 ? ` ×${count}` : '';
    return `[${formatShareableTime(event && event.at)}] [${level}] [${type}] ${sanitizeShareableMessage(event, runtimeTerms)}${repeat}`;
  });
  return [
    'QQ Farm Bot 今日事件（已脱敏）',
    `日期：${date}（北京时间）`,
    '说明：不包含账号标识、好友昵称、凭据、Token、Webhook、网址或本机地址。',
    '',
    ...(rows.length > 0 ? rows : ['今天没有记录到事件。']),
    '',
  ].join('\n');
}

/**
 * 构造专用偷菜诊断日志：只包含本账号偷菜和别人偷本账号两类事件。
 * 好友昵称按用户要求保留；GID、头像 URL、账号信息和凭据从不写入。
 */
function buildStealDailyEventLog(events, interactRecords, options = {}) {
  const date = String(options.date || todayKey());
  const incomingAvailable = options.incomingAvailable !== false;
  const rows = [];

  for (const event of (Array.isArray(events) ? events : []).slice(-MAX_EVENTS)) {
    if (String(event && event.type || '') !== 'steal') continue;
    if (formatShareableTime(event && event.at).slice(0, 10) !== date) continue;
    const count = Math.max(1, Number(event && event.count) || 1);
    rows.push({
      at: Number(event && event.at) || 0,
      direction: '偷菜',
      message: sanitizeStealDiagnosticText(event && event.message),
      repeat: count > 1 ? ` ×${count}` : '',
    });
  }

  for (const record of Array.isArray(interactRecords) ? interactRecords : []) {
    if (Number(record && record.actionType) !== 1) continue;
    const at = Number(record && (record.serverTimeMs || Number(record.serverTimeSec) * 1000)) || 0;
    if (formatShareableTime(at).slice(0, 10) !== date) continue;
    const friendName = sanitizeFriendName(record && record.nick);
    const detail = sanitizeStealDiagnosticText(record && record.actionDetail) || '偷取作物';
    rows.push({ at, direction: '被偷', message: `${friendName} · ${detail}`, repeat: '' });
  }

  rows.sort((left, right) => left.at - right.at || left.direction.localeCompare(right.direction));
  const incomingStatus = incomingAvailable
    ? '被偷记录：已读取访客互动记录。'
    : '被偷记录：账号离线或接口暂不可用，本次只导出已有偷菜事件。';

  return [
    'QQ Farm Bot 偷菜/被偷事件日志',
    `日期：${date}（北京时间）`,
    '说明：仅包含偷菜与被偷事件；为便于排查会保留好友昵称，请谨慎分享。',
    '安全处理：不包含 GID、账号标识、凭据、Token、Webhook、网址或本机地址。',
    incomingStatus,
    '',
    ...(rows.length > 0
      ? rows.map(row => `[${formatShareableTime(row.at)}] [${row.direction}] ${row.message}${row.repeat}`)
      : ['今天没有记录到偷菜或被偷事件。']),
    '',
  ].join('\n');
}

/** 测试用 */
function resetForTest() {
  accounts.clear();
}

module.exports = {
  recordAutomationEvent,
  validActionReceipt,
  recordEvent,
  getTodayEvents,
  readPersistedTodayEvents,
  listAutomationDays,
  readAutomationHistory,
  buildShareableDailyEventLog,
  buildStealDailyEventLog,
  todayKey,
  resetForTest,
  MAX_EVENTS,
};

// Persistent-session data capsule. No handles, functions or in-flight work.
if (globalThis.process?.env?.FARM_SESSION_BUSINESS === '1') {
  const { registerDataState, restoreContainer } = require('./business-state');
  registerDataState('services/daily-events.js', () => ({ accounts }), value => {
      restoreContainer(accounts, value.accounts);
  }, { });
}
