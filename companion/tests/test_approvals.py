import pytest

from cassie_companion.approvals import consume_pending, create_pending


def test_approval_is_single_use():
    approval_id = create_pending({"model": "test-model"})
    assert consume_pending(approval_id)["model"] == "test-model"
    with pytest.raises(KeyError):
        consume_pending(approval_id)


def test_unknown_approval_cannot_be_consumed():
    with pytest.raises(KeyError):
        consume_pending("not-a-real-approval")
