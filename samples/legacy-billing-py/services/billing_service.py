import os
from models.account_model import get_account_profile
from utils.discount import apply_discount


def generate_invoice(account_id: str, amount: float, tier: str):
    """Generates a billed invoice after applying tier discounts."""
    profile = get_account_profile(account_id)
    discounted = apply_discount(amount, tier, profile.get("loyalty_years", 0))
    return {
        "account_id": account_id,
        "owner": profile.get("owner", "unknown"),
        "gross": amount,
        "net": discounted,
    }
