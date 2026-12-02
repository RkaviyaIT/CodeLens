const { findUserById } = require('../models/userModel');
const { processPayment } = require('./paymentService');

function buildOrderReceipt(userId, items, paymentResult) {
  const user = findUserById(userId);
  const payment = paymentResult || processPayment(items, 'US', null, 'card');
  return {
    orderId: `ORD-${Date.now()}`,
    customer: user ? user.email : 'guest',
    total: payment.total,
    tax: payment.tax,
    itemCount: items.length,
  };
}

module.exports = { buildOrderReceipt };
