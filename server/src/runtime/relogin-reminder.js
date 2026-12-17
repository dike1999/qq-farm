const { sleep } = require('../utils/utils');

function createReloginReminderService(deps) {
  const {
    miniProgramLoginSession,
    log,
    addAccountLog,
    getAccounts,
    addOrUpdateAccount,
    resolveWorkerControls,
  } = deps;

  const reloginWatchers = new Map();

  function findAccount(accountId) {
    const data = getAccounts();
    const accounts = Array.isArray(data && data.accounts) ? data.accounts : [];
    return accounts.find(acc => String(acc.id) === String(accountId));
  }

  function applyReloginCode({ accountId = '', accountName = '', authCode = '', uin = '' }) {
    const code = String(authCode || '').trim();
    if (!code) return;

    const found = findAccount(accountId);
    const avatar = uin ? `https://q1.qlogo.cn/g?b=qq&nk=${uin}&s=640` : '';
    const controls = typeof resolveWorkerControls === 'function' ? (resolveWorkerControls() || {}) : {};
    const startWorker = typeof controls.startWorker === 'function' ? controls.startWorker : null;
    const restartWorker = typeof controls.restartWorker === 'function' ? controls.restartWorker : null;

    if (found) {
      const nextAccount = {
        ...found,
        code,
        platform: found.platform || 'qq',
        qq: uin || found.qq || found.uin || '',
        uin: uin || found.uin || found.qq || '',
        avatar: avatar || found.avatar || '',
      };
      addOrUpdateAccount(nextAccount);
      if (restartWorker) restartWorker(nextAccount);
      addAccountLog('update', `重登录成功，已更新账号: ${  found.name}`, found.id, found.name, { reason: 'relogin' });
      log('系统', `重登录成功，账号已更新并重启: ${  found.name}`);
      return;
    }

    const created = addOrUpdateAccount({
      name: accountName || (uin ? String(uin) : '重登录账号'),
      code,
      platform: 'qq',
      qq: uin || '',
      uin: uin || '',
      avatar,
    });
    const list = Array.isArray(created && created.accounts) ? created.accounts : [];
    const newAccount = list.at(-1);
    if (newAccount) {
      if (startWorker) startWorker(newAccount);
      addAccountLog('add', `重登录成功，已新增账号: ${  newAccount.name}`, newAccount.id, newAccount.name, { reason: 'relogin' });
      log('系统', `重登录成功，已新增账号并启动: ${  newAccount.name}`, {
        accountId: String(newAccount.id),
        accountName: newAccount.name,
      });
    }
  }

  function startReloginWatcher({ loginCode, accountId = '', accountName = '' }) {
    const code = String(loginCode || '').trim();
    if (!code || !miniProgramLoginSession) return;

    const key = `${accountId || 'unknown'}:${code}`;
    if (reloginWatchers.has(key)) return;
    reloginWatchers.set(key, { startedAt: Date.now() });
    log('系统', `已启动重登录监听: ${  accountName || accountId || '未知账号'}`, {
      accountId: String(accountId || ''),
      accountName: accountName || '',
    });

    let stopped = false;
    const stop = () => {
      if (stopped) return;
      stopped = true;
      reloginWatchers.delete(key);
    };

    (async () => {
      for (let i = 0; i < 120; i += 1) {
        try {
          const status = await miniProgramLoginSession.queryStatus(code);
          if (!status || status.status === 'Wait') {
            await sleep(1000);
            continue;
          }
          if (status.status === 'Used') {
            log('系统', `重登录二维码已失效: ${  accountName || accountId || '未知账号'}`);
            stop();
            return;
          }
          if (status.status === 'OK') {
            const ticket = String(status.ticket || '').trim();
            const uin = String(status.uin || '').trim();
            if (!ticket) {
              log('错误', '重登录监听失败: ticket 为空');
              stop();
              return;
            }
            const authCode = await miniProgramLoginSession.getAuthCode(ticket, '1112386029');
            if (!authCode) {
              log('错误', '重登录监听失败: 未获取到新 code');
              stop();
              return;
            }
            applyReloginCode({ accountId, accountName, authCode, uin });
            stop();
            return;
          }
          await sleep(1000);
        } catch {
          await sleep(1000);
        }
      }
      log('系统', `重登录监听超时: ${  accountName || accountId || '未知账号'}`);
      stop();
    })();
  }

  async function startAutoRelogin(params = {}) {
    const accountId = String(params.accountId || '').trim();
    const accountName = String(params.accountName || '').trim();
    if (!miniProgramLoginSession || typeof miniProgramLoginSession.requestLoginCode !== 'function') {
      log('错误', '自动重连失败: 当前环境不支持扫码重登录');
      return false;
    }

    try {
      const qr = await miniProgramLoginSession.requestLoginCode();
      const loginCode = String(qr && qr.code || '').trim();
      if (!loginCode) {
        log('错误', '自动重连失败: 未获取到二维码 code');
        return false;
      }
      startReloginWatcher({ loginCode, accountId, accountName });
      log('系统', `已刷新自动重连二维码: ${  accountName || accountId || '未知账号'}`, {
        accountId,
        accountName,
      });
      return true;
    } catch (err) {
      log('错误', `自动重连二维码刷新失败: ${  err.message}`);
      return false;
    }
  }

  return {
    startReloginWatcher,
    startAutoRelogin,
    applyReloginCode,
  };
}

module.exports = { createReloginReminderService };
