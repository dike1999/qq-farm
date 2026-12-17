const {
  normalizeAccountRef,
  resolveAccountId,
} = require('../services/account-resolver');

function hasAccountSubject(user) {
  return typeof user?.username === 'string' && user.username.trim().length > 0;
}

function createAdminAccountAccess({ store, getProvider }) {
  function getAccountsForUser() {
    try {
      const provider = typeof getProvider === 'function' ? getProvider() : null;
      if (provider && typeof provider.getAccounts === 'function') {
        const providerAccounts = provider.getAccounts();
        if (providerAccounts && Array.isArray(providerAccounts.accounts)) {
          return providerAccounts.accounts;
        }
      }
    } catch {}

    const emptyAccounts = {};
    emptyAccounts.accounts = [];
    const storedAccounts = store.getAccounts
      ? store.getAccounts()
      : emptyAccounts;
    let accounts = Array.isArray(storedAccounts.accounts)
      ? storedAccounts.accounts
      : [];
    return accounts;
  }

  function canAccessAccount(req, accountId) {
    const currentUser = req.currentUser;
    if (!hasAccountSubject(currentUser)) return false;
    return true;
  }

  function getAccessibleAccountIdsFromRequest(req) {
    return getAccessibleAccountIdsForUser(req.currentUser);
  }

  function getAccessibleAccountIdsForUser(user) {
    if (!hasAccountSubject(user)) return [];
    const accounts = getAccountsForUser();
    return accounts.map(account => account.id);
  }

  function resolveAccountReference(ref) {
    const normalizedRef = normalizeAccountRef(ref);
    if (!normalizedRef) return '';
    const provider = typeof getProvider === 'function' ? getProvider() : null;
    if (provider && typeof provider.resolveAccountId === 'function') {
      const providerAccountId = normalizeAccountRef(
        provider.resolveAccountId(normalizedRef),
      );
      if (providerAccountId) return providerAccountId;
    }
    const accountId = resolveAccountId(getAccountsForUser(), normalizedRef);
    return accountId || normalizedRef;
  }

  function getAccountIdFromRequest(req) {
    return resolveAccountReference(req.headers['x-account-id']);
  }

  return {
    canAccessAccount,
    getAccessibleAccountIdsForUser,
    getAccessibleAccountIdsFromRequest,
    getAccountIdFromRequest,
    getAccountsForUser,
    resolveAccountReference,
  };
}

module.exports = {
  createAdminAccountAccess,
  hasAccountSubject,
};
