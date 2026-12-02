const { processPayment } = require('../services/paymentService');
const { buildOrderReceipt } = require('../services/orderService');
const { legacyAuditLog } = require('../utils/legacyLogger');

async function handleCreateOrder(req, res) {
  const { userId, items, region, couponCode, method } = req.body || {};
  const payment = processPayment(items || [], region || 'US', couponCode || null, method || 'card');
  if (!payment.approved) {
    return res.status(402).json({ error: payment.reason });
  }
  const receipt = buildOrderReceipt(userId, items || [], payment);
  return res.status(201).json(receipt);
}

function handleOrderSummary(req, res) {
  const receipt = buildOrderReceipt(req.params.id, [], { total: 0, tax: 0, approved: true });
  return res.json(receipt);
}

module.exports = { handleCreateOrder, handleOrderSummary };
