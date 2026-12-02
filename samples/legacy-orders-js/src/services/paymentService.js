const { calculateTax } = require('../utils/taxCalculator');

/**
 * Processes an order payment across legacy payment methods, regions, and coupon rules.
 */
function processPayment(items, region, couponCode, method) {
  if (!Array.isArray(items) || items.length === 0) {
    return { approved: false, reason: 'Empty cart', total: 0, tax: 0 };
  }

  let subtotal = 0;
  for (const item of items) {
    if (item && item.price > 0 && item.qty > 0) {
      subtotal += item.price * item.qty;
    }
  }

  if (subtotal <= 0) {
    return { approved: false, reason: 'Invalid subtotal', total: 0, tax: 0 };
  }

  let discount = 0;
  if (couponCode === 'SAVE10' && subtotal >= 50) {
    discount = subtotal * 0.1;
  } else if (couponCode === 'VIP25' && subtotal >= 200) {
    discount = subtotal * 0.25;
  } else if (couponCode === 'LEGACY5') {
    discount = 5;
  }

  const net = Math.max(0, subtotal - discount);
  const tax = calculateTax(net, region);

  let fee = 0;
  if (method === 'card') {
    fee = net > 500 ? 0 : 1.5;
  } else if (method === 'wire') {
    fee = region === 'EU' ? 4 : 8;
  } else if (method === 'cod') {
    if (net > 1000) {
      return { approved: false, reason: 'COD limit exceeded', total: 0, tax: 0 };
    }
    fee = 3;
  } else {
    return { approved: false, reason: 'Unsupported payment method', total: 0, tax: 0 };
  }

  const total = Number((net + tax + fee).toFixed(2));
  return { approved: true, subtotal, discount, tax, fee, total };
}

function deprecatedRefundFallback(amount) {
  if (amount <= 0) return 0;
  return Number((amount * 0.95).toFixed(2));
}

module.exports = { processPayment, deprecatedRefundFallback };
