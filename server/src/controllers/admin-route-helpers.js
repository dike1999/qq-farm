const { getPanelRequestDeferral } = require('../utils/game-request-deferral');

function toBooleanFlag(value) {
  return value === true || value === 'true' || value === 1 || value === '1';
}

function createAdminRouteHelpers() {
  function requireDangerConfirmation(req, res, requiredConfirmation) {
    const confirmed = req && req.body ? toBooleanFlag(req.body.confirmed) : false;
    if (!confirmed) {
      return (
        res.status(400).json({
          ok: false,
          error: '危险操作未确认',
          requiredConfirmation,
        }),
        false
      );
    }
    return true;
  }

  // Worker 面板就绪闸门的固定本地拒绝（worker.js handleApiCall），逐字精确
  // 匹配才按预期错误放行 HTTP 200 + ok:false（反馈分类未就绪）；相似但不一致
  // 的错误——含面板读取失败冷却提示——仍按原失败语义回 500，不按关键词放宽。
  const PANEL_NOT_READY_ERROR = '账号未就绪（未登录或连接未打开），请稍后重试';

  function isExpectedProviderError(err) {
    const message = String((err && err.message) || '');
    return message === '账号未运行'
      || message === 'API Timeout'
      || message === PANEL_NOT_READY_ERROR;
  }

  function sendProviderError(res, err) {
    if (res.headersSent || res.writableEnded || res.destroyed || res.locals?.requestTimedOut)
      return;

    const deferral = getPanelRequestDeferral(err);
    if (deferral) {
      return res.status(409).json({ ok: false, code: deferral.code, error: deferral.message });
    }
    if (isExpectedProviderError(err)) {
      return res.json({
        ok: false,
        error: err.message,
      });
    }
    return res.status(500).json({
      ok: false,
      error: err.message,
    });
  }

  return {
    requireDangerConfirmation,
    sendProviderError,
  };
}

module.exports = {
  createAdminRouteHelpers,
};
