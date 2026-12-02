from routes.invoice_routes import create_invoice_endpoint


def run_cli_billing(account_id: str, amount: float, tier: str):
    return create_invoice_endpoint(account_id, amount, tier)


if __name__ == "__main__":
    print(run_cli_billing("acct-100", 250.0, "enterprise"))
