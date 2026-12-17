const wxLoginAdapter = require("../services/wx-login-adapter");
const { getGlobalWxConfig } = require("../models/store");

const ACTIONS = new Set(["getqr", "checkqr", "jslogin", "cancelqr"]);
const scanText = value => typeof value === "string" && value.length <= 512 ? value.trim() : "";
const invalidScan = () => ({ Success: false, definitive: true, Message: "扫码会话无效或已过期，请重新扫码" });

function registerAdminProxyRoutes({ app, logger }) {
  app.post("/api/proxy", async (req, res) => {
    const owner = req.currentUser?.username;
    if (!owner) return res.status(401).json({ code: -1, msg: "未登录" });

    const body = req.body;
    const action = body?.action;
    if (!ACTIONS.has(action) || Array.isArray(body)) {
      return res.status(400).json({ code: -1, msg: "不支持的微信登录操作" });
    }

    try {
      const settings = getGlobalWxConfig();
      if (settings.enabled === false && action !== "cancelqr") {
        return res.status(403).json({ code: -1, msg: "微信登录已关闭，请在系统设置中开启" });
      }
      const sessionId = scanText(action === "jslogin" ? body.sessionId ?? body.uuid : body.uuid);
      const wxid = scanText(body.wxid ?? body.Wxid);
      if ((action !== "getqr" && !sessionId) || (action === "jslogin" && !wxid)) return res.json(invalidScan());
      // Cancel only an unconfirmed local QR owned by this panel user. Never
      // forward cancellation or reveal whether another user's session exists.
      if (action === "cancelqr") {
        const current = wxLoginAdapter.getWxSessionInfo(sessionId, owner);
        if (current && !current.confirmed) wxLoginAdapter.cancelWxSession(sessionId, owner);
        return res.json({ Success: true });
      }

      let data;
      if (action === "getqr") {
        data = await wxLoginAdapter.getQRCode(owner);
      } else if (action === "checkqr") {
        data = await wxLoginAdapter.checkQR(sessionId, owner);
      } else {
        const session = wxLoginAdapter.getWxSessionInfo(sessionId, owner);
        if (!session?.confirmed || session.openid !== wxid) return res.json(invalidScan());
        data = await wxLoginAdapter.getFarmCode(wxid, { sessionId, owner, intentKey: "browser-scan" });
      }
      if (data?.Success === false) {
        const message = String(data.Message || "");
        const reason = wxLoginAdapter.isWxScopeError(message) ? "authorization_invalid"
          : /过期|会话无效|session.*expired/i.test(message) ? "session_expired"
            : /timeout|超时|无法连接|网络/i.test(message) ? "transport"
              : /callback|授权兑换/i.test(message) ? "oauth_callback"
                : /buffer/i.test(message) ? "credential_exchange" : "unknown";
        logger.warn?.("微信登录阶段未完成", { event: "wx_login_stage_failure", phase: action, reason });
      }
      return res.json(data);
    } catch {
      logger.error("微信登录请求失败", { phase: action });
      return res.status(502).json({ code: -1, msg: "微信登录服务暂不可用，请稍后重试" });
    }
  });
}

module.exports = { registerAdminProxyRoutes };
