const PROFILE = Object.freeze({
  username: String(process.env.FARM_LOCAL_NAME || '').trim() || '本地',
  accountLimit: 2,
});

function getLocalProfile() {
  return { ...PROFILE };
}

module.exports = { getLocalProfile };
