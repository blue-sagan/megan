from cassie_companion.security import allowed_origins, is_loopback_host, token_is_valid


def test_token_requires_a_configured_secret():
    assert token_is_valid("anything", None) is False
    assert token_is_valid(None, "secret") is False


def test_token_comparison_accepts_only_exact_secret():
    assert token_is_valid("secret-value", "secret-value") is True
    assert token_is_valid("secret-value ", "secret-value") is False


def test_companion_host_defaults_to_loopback_only():
    assert is_loopback_host("127.0.0.1:8766") is True
    assert is_loopback_host("localhost:8766") is True
    assert is_loopback_host("0.0.0.0:8766") is False
    assert is_loopback_host("192.168.1.12:8766") is False
    assert is_loopback_host(None) is False


def test_production_megan_dashboard_origin_is_allowed_by_default(monkeypatch):
    monkeypatch.delenv("CASSIE_ALLOWED_ORIGINS", raising=False)
    assert "https://megan.melyqratech.site" in allowed_origins()
