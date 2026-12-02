from models.account_model import get_account_profile


def record_ledger_entry(account_id: str, delta: float):
    if delta != 0.0:
        profile = get_account_profile(account_id)
        return {"recorded": True, "owner": profile["owner"]}
    return {"recorded": False}
