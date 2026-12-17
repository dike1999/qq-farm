function requireAccountAccess(req, res, { getAccountIdFromRequest, canAccessAccount }) {
  const accountId = getAccountIdFromRequest(req);
  if (!accountId) {
    res.status(400).json({ ok: false, error: "Missing x-account-id" });
    return null;
  }
  if (!canAccessAccount(req, accountId)) {
    res.status(403).json({ ok: false, error: "无权访问此账号" });
    return null;
  }
  return accountId;
}

function buildSettingsPayload(store, accountId) {
  const accountConfig = accountId && typeof store.getConfigSnapshot === "function"
    ? store.getConfigSnapshot(accountId)
    : {};

  return {
    requestPolicy: accountConfig.requestPolicy,
    intervals: accountId ? store.getIntervals(accountId) : {},
    plantingStrategy: accountId ? store.getPlantingStrategy(accountId) : null,
    preferredSeedId: accountId ? store.getPreferredSeed(accountId) : null,
    prioritize2x2Crops:
      accountId && typeof store.getPrioritize2x2Crops === "function"
        ? store.getPrioritize2x2Crops(accountId)
        : true,
    friendQuietHours: accountId ? store.getFriendQuietHours(accountId) : null,
    kickoutRelogin: accountId ? store.getKickoutRelogin(accountId) : null,
    automation: accountId ? store.getAutomation(accountId) : {},
    autoCodeRefresh:
      accountId && typeof store.getAutoCodeRefresh === "function"
        ? store.getAutoCodeRefresh(accountId)
        : { enabled: false, intervalMinutes: 60 },
    stealDelaySeconds:
      accountId && typeof store.getStealDelaySeconds === "function"
        ? store.getStealDelaySeconds(accountId)
        : 0,
    plantOrderRandom:
      accountId && typeof store.getPlantOrderRandom === "function"
        ? store.getPlantOrderRandom(accountId)
        : false,
    plantDelaySeconds:
      accountId && typeof store.getPlantDelaySeconds === "function"
        ? store.getPlantDelaySeconds(accountId)
        : 0,
    fertilizerBuyOrganicCount:
      accountId && typeof store.getFertilizerBuyOrganicCount === "function"
        ? store.getFertilizerBuyOrganicCount(accountId)
        : 0,
    fertilizerBuyOrganicThresholdHours:
      accountId &&
      typeof store.getFertilizerBuyOrganicThresholdHours === "function"
        ? store.getFertilizerBuyOrganicThresholdHours(accountId)
        : 10,
    fertilizerBuyNormalCount:
      accountId && typeof store.getFertilizerBuyNormalCount === "function"
        ? store.getFertilizerBuyNormalCount(accountId)
        : 0,
    fertilizerBuyNormalThresholdHours:
      accountId && typeof store.getFertilizerBuyNormalThresholdHours === "function"
        ? store.getFertilizerBuyNormalThresholdHours(accountId)
        : 10,
    fertilizerBuyCheckIntervalMinutes:
      accountId &&
      typeof store.getFertilizerBuyCheckIntervalMinutes === "function"
        ? store.getFertilizerBuyCheckIntervalMinutes(accountId)
        : 30,
    goldenBugKeepCount: Number(accountConfig.goldenBugKeepCount) || 0,
    goldenBugRoundLimit: Number(accountConfig.goldenBugRoundLimit) || 24,
    autoAcceptFriendMinLevel:
      accountId && typeof store.getAutoAcceptFriendMinLevel === "function"
        ? store.getAutoAcceptFriendMinLevel(accountId)
        : 0,
    bagSeedLandRule: accountId && typeof store.getBagSeedLandRule === "function"
      ? store.getBagSeedLandRule(accountId)
      : { enabled: false, landTypes: ["blue"], fillEmpty: false },
    bagSeedPriority:
      accountId && typeof store.getBagSeedPriority === "function"
        ? store.getBagSeedPriority(accountId)
        : [],
    bagSeedKnownIds: Array.isArray(accountConfig.bagSeedKnownIds)
      ? accountConfig.bagSeedKnownIds
      : [],
    bagSeedSkip:
      accountId && typeof store.getBagSeedSkip === "function"
        ? store.getBagSeedSkip(accountId)
        : [],
    shopWhenBagSeedsSkipped: accountConfig.shopWhenBagSeedsSkipped === true,
    bagSeedFallbackStrategy:
      accountId && typeof store.getBagSeedFallbackStrategy === "function"
        ? store.getBagSeedFallbackStrategy(accountId)
        : "level",
    ui: store.getUI(),
  };
}

function registerAdminSettingsRoutes({
  app,
  provider,
  store,
  getAccountIdFromRequest,
  canAccessAccount,
}) {
  app.get("/api/settings/default-plan", (req, res) => {
    try {
      const currentUser = req.currentUser;
      if (!currentUser) {
        return res.status(401).json({ ok: false, error: "未登录" });
      }
      const data = store.getUserDefaultAccountPlan(currentUser.username);
      res.json({ ok: true, data });
    } catch (error) {
      res.status(500).json({ ok: false, error: error.message });
    }
  });

  app.put("/api/settings/default-plan", (req, res) => {
    try {
      const currentUser = req.currentUser;
      if (!currentUser) {
        return res.status(401).json({ ok: false, error: "未登录" });
      }
      const body = req.body && typeof req.body === "object" ? req.body : {};
      const data = store.setUserDefaultAccountPlan(
        currentUser.username,
        body.config || {},
        { enabled: body.enabled !== false },
      );
      res.json({ ok: true, data });
    } catch (error) {
      res.status(error.code === 'REQUEST_POLICY_INVALID' ? 400 : 500).json({ ok: false, error: error.message });
    }
  });

  app.post("/api/settings/default-plan/import", (req, res) => {
    const accountId = requireAccountAccess(req, res, {
      getAccountIdFromRequest,
      canAccessAccount,
    });
    if (!accountId) return;

    try {
      const currentUser = req.currentUser;
      const currentPlan = store.getUserDefaultAccountPlan(currentUser.username);
      const config = store.getConfigSnapshot(accountId);
      const data = store.setUserDefaultAccountPlan(
        currentUser.username,
        config,
        { enabled: currentPlan.enabled !== false },
      );
      res.json({ ok: true, data });
    } catch (error) {
      res.status(500).json({ ok: false, error: error.message });
    }
  });

  app.post("/api/settings/default-plan/apply", async (req, res) => {
    const accountId = requireAccountAccess(req, res, {
      getAccountIdFromRequest,
      canAccessAccount,
    });
    if (!accountId) return;

    try {
      const currentUser = req.currentUser;
      const data = store.applyUserDefaultAccountPlan(
        currentUser.username,
        accountId,
      );
      if (provider && typeof provider.saveSettings === "function") {
        await provider.saveSettings(accountId, data);
      } else if (provider && typeof provider.broadcastConfig === "function") {
        provider.broadcastConfig(accountId);
      }
      res.json({ ok: true, data });
    } catch (error) {
      const status = error.message === "尚未保存默认方案" ? 400 : 500;
      res.status(status).json({ ok: false, error: error.message });
    }
  });

  app.post("/api/settings/default-plan/reset", (req, res) => {
    try {
      const currentUser = req.currentUser;
      if (!currentUser) {
        return res.status(401).json({ ok: false, error: "未登录" });
      }
      const currentPlan = store.getUserDefaultAccountPlan(currentUser.username);
      const config = store.getDefaultAccountConfig();
      delete config.kickoutRelogin;
      const data = store.setUserDefaultAccountPlan(
        currentUser.username,
        config,
        { enabled: currentPlan.enabled !== false },
      );
      res.json({ ok: true, data });
    } catch (error) {
      res.status(500).json({ ok: false, error: error.message });
    }
  });

  app.post("/api/settings/save", async (req, res) => {
    const accountId = requireAccountAccess(req, res, {
      getAccountIdFromRequest,
      canAccessAccount,
    });
    if (!accountId) return;

    try {
      const data = await provider.saveSettings(accountId, req.body || {});
      res.json({ ok: true, data: data || {} });
    } catch (error) {
      res.status(error.code === 'REQUEST_POLICY_INVALID' ? 400 : 500).json({ ok: false, error: error.message });
    }
  });

  app.post("/api/settings/auto-code-refresh", async (req, res) => {
    const accountId = requireAccountAccess(req, res, {
      getAccountIdFromRequest,
      canAccessAccount,
    });
    if (!accountId) return;

    try {
      const data = await provider.saveAutoCodeRefresh(accountId, req.body || {});
      res.json({ ok: true, data: data || {} });
    } catch (error) {
      res.status(500).json({ ok: false, error: error.message });
    }
  });

  app.post("/api/settings/auto-code-refresh/run", async (req, res) => {
    const accountId = requireAccountAccess(req, res, {
      getAccountIdFromRequest,
      canAccessAccount,
    });
    if (!accountId) return;

    try {
      const data = await provider.refreshAccountCode(accountId);
      res.json({ ok: true, data: data || {} });
    } catch (error) {
      res.status(500).json({ ok: false, error: error.message });
    }
  });

  app.get("/api/settings", async (req, res) => {
    try {
      const accountId = getAccountIdFromRequest(req);
      const currentUser = req.currentUser;
      if (accountId && !canAccessAccount(req, accountId)) {
        return res.status(403).json({ ok: false, error: "无权访问此账号" });
      }
      res.json({
        ok: true,
        data: buildSettingsPayload(store, accountId),
      });
    } catch (error) {
      res.status(500).json({ ok: false, error: error.message });
    }
  });

  app.get("/api/settings/default", (req, res) => {
    try {
      const data = store.getDefaultAccountConfig
        ? store.getDefaultAccountConfig()
        : null;
      if (!data) {
        return res.status(500).json({ ok: false, error: "无法获取默认配置" });
      }
      res.json({ ok: true, data });
    } catch (error) {
      res.status(500).json({ ok: false, error: error.message });
    }
  });
}

module.exports = { registerAdminSettingsRoutes };
