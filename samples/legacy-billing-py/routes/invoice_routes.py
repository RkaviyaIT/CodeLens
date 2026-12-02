from services.billing_service import generate_invoice


def create_invoice_endpoint(account_id: str, amount: float, tier: str):
    """HTTP/CLI route handler for creating an invoice."""
    return generate_invoice(account_id, amount, tier)
