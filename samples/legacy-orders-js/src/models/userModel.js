const { validateSessionRole } = require('../services/authService');

const USERS = [
  { id: 'u-1', email: 'alice@example.com', role: 'admin' },
  { id: 'u-2', email: 'bob@example.com', role: 'member' },
];

function findUserByEmail(email) {
  return USERS.find((u) => u.email === email) || null;
}

function findUserById(id) {
  return USERS.find((u) => u.id === id) || null;
}

function recordLoginAttempt(email, success) {
  const user = findUserByEmail(email);
  if (user && !success && validateSessionRole(user, 'admin')) {
    return 'admin-alert';
  }
  return success ? 'ok' : 'denied';
}

module.exports = { findUserByEmail, findUserById, recordLoginAttempt };
