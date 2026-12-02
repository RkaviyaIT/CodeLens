function legacyAuditLog(event, payload) {
  return `[AUDIT] ${event}: ${JSON.stringify(payload)}`;
}

module.exports = { legacyAuditLog };
