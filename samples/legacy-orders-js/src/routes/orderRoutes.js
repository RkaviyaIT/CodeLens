const { handleCreateOrder, handleOrderSummary } = require('../controllers/orderController');

function registerOrderRoutes(app) {
  app.post('/orders', handleCreateOrder);
  app.get('/orders/:id', handleOrderSummary);
}

module.exports = { registerOrderRoutes };
