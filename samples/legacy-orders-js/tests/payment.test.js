const assert = require('node:assert');
const { processPayment } = require('../src/services/paymentService');
const { calculateTax } = require('../src/utils/taxCalculator');

const tax = calculateTax(100, 'EU');
assert.strictEqual(tax, 20);

const res = processPayment([{ price: 100, qty: 1 }], 'US', 'SAVE10', 'card');
assert.strictEqual(res.approved, true);
