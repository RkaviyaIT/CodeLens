function formatLegacyCsvRow(cols) {
  return cols.map((c) => String(c).replace(/,/g, ';')).join(',');
}

module.exports = { formatLegacyCsvRow };
