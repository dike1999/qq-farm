const { getLocalProfile } = require('../models/local-profile');

/**
 * 本地单用户模式：没有登录、会话或令牌。
 * 所有请求和 socket 都绑定到同一个本机用户。
 */
function createLocalSession() {
  function attachLocalUser(req, res, next) {
    req.currentUser = getLocalProfile();
    next();
  }

  function getSession() {
    return getLocalProfile();
  }

  return { getSession, attachLocalUser };
}

module.exports = { createLocalSession };
