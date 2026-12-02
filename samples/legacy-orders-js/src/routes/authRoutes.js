const { handleLogin } = require('../controllers/authController');

function registerAuthRoutes(app) {
  app.post('/auth/login', handleLogin);
}

module.exports = { registerAuthRoutes };
