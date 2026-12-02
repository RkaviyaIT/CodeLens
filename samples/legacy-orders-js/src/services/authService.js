const { findUserByEmail, recordLoginAttempt } = require('../models/userModel');

function authenticateUser(email, token) {
  const user = findUserByEmail(email);
  if (!user || !token || token.length < 8) {
    recordLoginAttempt(email, false);
    return { ok: false };
  }
  recordLoginAttempt(email, true);
  return { ok: true, userId: user.id, role: user.role };
}

function validateSessionRole(user, requiredRole) {
  if (!user) return false;
  return user.role === requiredRole || user.role === 'admin';
}

module.exports = { authenticateUser, validateSessionRole };
