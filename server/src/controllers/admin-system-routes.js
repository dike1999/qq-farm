function registerAdminSystemRoutes({
  app,
  store,
  logger,
  attachLocalUser,
  requireDangerConfirmation,
  purgeLogFiles,
  getDefaultSystemConfig,
  getRuntimeConfig,
  updateRuntimeConfig,
}) {
  app.post(
    "/api/admin/logs/purge",
    attachLocalUser,
    (req, res) => {
      try {
        if (!requireDangerConfirmation(req, res, "PURGE_LOGS")) return;
        const result = purgeLogFiles();
        logger.info("清理日志存储", {
          admin: req.currentUser?.username || "",
          removed: result.removed,
          truncated: result.truncated,
          desktopRemoved: result.desktopRemoved,
          freedBytes: result.freedBytes,
          failed: result.failed,
          confirmation: "PURGE_LOGS",
        });
        res.json({ ok: true, data: result });
      } catch (error) {
        res.status(500).json({ ok: false, error: error.message });
      }
    },
  );

  app.get(
    "/api/admin/system-config",
    attachLocalUser,
    (req, res) => {
      try {
        res.json({
          ok: true,
          data: {
            saved: store.getSystemConfig(),
            default: getDefaultSystemConfig(),
            current: getRuntimeConfig(),
          },
        });
      } catch (error) {
        res.status(500).json({ ok: false, error: error.message });
      }
    },
  );

  app.post(
    "/api/admin/system-config",
    attachLocalUser,
    (req, res) => {
      try {
        if (!requireDangerConfirmation(req, res, "UPDATE_SYSTEM_CONFIG")) return;
        const { serverUrl, clientVersion, platform, os } = req.body || {};
        const saved = store.setSystemConfig({
          serverUrl,
          clientVersion,
          platform,
          os,
        });
        updateRuntimeConfig(saved);
        logger.warn("更新系统配置", {
          admin: req.currentUser?.username || "",
          serverUrl: saved?.serverUrl || "",
          clientVersion: saved?.clientVersion || "",
          platform: saved?.platform || "",
          os: saved?.os || "",
          confirmation: "UPDATE_SYSTEM_CONFIG",
        });
        res.json({
          ok: true,
          data: {
            saved,
            current: getRuntimeConfig(),
          },
        });
      } catch (error) {
        res.status(500).json({ ok: false, error: error.message });
      }
    },
  );

  app.post(
    "/api/admin/system-config/reset",
    attachLocalUser,
    (req, res) => {
      try {
        if (!requireDangerConfirmation(req, res, "RESET_SYSTEM_CONFIG")) return;
        const saved = getDefaultSystemConfig();
        store.setSystemConfig(saved);
        updateRuntimeConfig(saved);
        logger.warn("重置系统配置", {
          admin: req.currentUser?.username || "",
          confirmation: "RESET_SYSTEM_CONFIG",
        });
        res.json({
          ok: true,
          data: {
            saved,
            current: getRuntimeConfig(),
          },
        });
      } catch (error) {
        res.status(500).json({ ok: false, error: error.message });
      }
    },
  );

  app.get(
    "/api/admin/wx-config",
    attachLocalUser,
    (req, res) => {
      try {
        res.json({ ok: true, data: store.getGlobalWxConfig() });
      } catch (error) {
        res.status(500).json({ ok: false, error: error.message });
      }
    },
  );

  app.post(
    "/api/admin/wx-config",
    attachLocalUser,
    (req, res) => {
      try {
        if (!requireDangerConfirmation(req, res, "UPDATE_WX_CONFIG")) return;
        const data = store.setGlobalWxConfig(req.body || {});
        logger.warn("更新微信配置", {
          admin: req.currentUser?.username || "",
          enabled: data?.enabled === true,
          autoAddAccount: data?.autoAddAccount === true,
          confirmation: "UPDATE_WX_CONFIG",
        });
        res.json({ ok: true, data });
      } catch (error) {
        res.status(500).json({ ok: false, error: error.message });
      }
    },
  );
}

module.exports = { registerAdminSystemRoutes };
