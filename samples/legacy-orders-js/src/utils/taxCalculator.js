/**
 * Computes regional sales tax / VAT for an order amount.
 */
function calculateTax(amount, region) {
  if (amount <= 0) return 0;
  if (region === 'EU') return Number((amount * 0.2).toFixed(2));
  if (region === 'UK') return Number((amount * 0.2).toFixed(2));
  if (region === 'CA') return Number((amount * 0.13).toFixed(2));
  return Number((amount * 0.08).toFixed(2));
}

module.exports = { calculateTax };
