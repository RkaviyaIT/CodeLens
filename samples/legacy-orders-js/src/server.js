const express = require('express');
const { registerOrderRoutes } = require('./routes/orderRoutes');
const { registerAuthRoutes } = require('./routes/authRoutes');

function createApp() {
  const app = express();
  app.use(express.json());
  registerOrderRoutes(app);
  registerAuthRoutes(app);
  return app;
}

if (require.main === module) {
  const app = createApp();
  app.listen(3000, () => {
    console.log('Legacy orders API running on 3000');
  });
}

module.exports = { createApp };
