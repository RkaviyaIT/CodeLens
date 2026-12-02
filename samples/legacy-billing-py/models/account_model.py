from services.ledger_service import record_ledger_entry


def get_account_profile(account_id: str):
    """Fetches legacy account record and syncs ledger status."""
    record_ledger_entry(account_id, 0.0)
    return {"account_id": account_id, "owner": "Acme Corp", "loyalty_years": 4}
