from services.billing_service import generate_invoice
from utils.discount import apply_discount


def test_discount_and_invoice():
    assert apply_discount(200.0, "enterprise", 4) == 170.0
    inv = generate_invoice("acct-1", 200.0, "enterprise")
    assert inv["net"] == 170.0
