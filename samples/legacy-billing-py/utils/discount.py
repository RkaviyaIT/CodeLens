def apply_discount(amount: float, tier: str, loyalty_years: int) -> float:
    """Computes discounted total using legacy tier and loyalty rules."""
    if amount <= 0:
        return 0.0
    rate = 0.0
    if tier == "enterprise":
        if loyalty_years >= 5:
            rate = 0.25
        elif loyalty_years >= 2:
            rate = 0.15
        else:
            rate = 0.10
    elif tier == "pro":
        if loyalty_years >= 3:
            rate = 0.12
        else:
            rate = 0.05
    elif tier == "starter":
        rate = 0.02 if amount > 100 else 0.0
    return round(amount * (1.0 - rate), 2)


def _old_tier_calc(amount: float) -> float:
    return amount * 0.9
