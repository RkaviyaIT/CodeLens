const { authenticateUser } = require('../services/authService');

function handleLogin(req, res) {
  const { email, token } = req.body || {};
  const result = authenticateUser(email, token);
  if (!result.ok) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  return res.json(result);
}

module.exports = { handleLogin };
