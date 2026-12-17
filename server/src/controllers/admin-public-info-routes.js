const process = require("node:process");

function registerAdminPublicInfoRoutes({ app }) {
  app.get("/api/ping", (req, res) => {
    res.json({
      ok: true,
      data: { ok: true, uptime: process.uptime() },
    });
  });
}

module.exports = { registerAdminPublicInfoRoutes };
