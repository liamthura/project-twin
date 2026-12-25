"""Tests for MYGIST-6 Part A2: Zero-egress defaults & GET /api/instance/egress."""
from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

import embeddings
import scopes


# ---------------------------------------------------------------------------
# 1. EMBEDDING_PROVIDER=none explicit default + backward compatibility
# ---------------------------------------------------------------------------


@pytest.mark.nodb
def test_embedding_provider_defaults_to_none_when_unset():
    assert embeddings.configured_provider({}) == "none"
    assert embeddings._build_provider({}) is None


@pytest.mark.nodb
def test_embedding_provider_explicit_none_overrides_voyage_key():
    env = {"EMBEDDING_PROVIDER": "none", "VOYAGE_API_KEY": "vk-should-stay-off"}
    assert embeddings.configured_provider(env) == "none"
    assert embeddings._build_provider(env) is None


@pytest.mark.nodb
def test_embedding_provider_backward_compat_when_only_voyage_key_set():
    # Existing deployments setting VOYAGE_API_KEY without EMBEDDING_PROVIDER keep working.
    env = {"VOYAGE_API_KEY": "vk-legacy"}
    assert embeddings.configured_provider(env) == "voyage"
    assert embeddings._build_provider(env) is not None


@pytest.mark.nodb
def test_embedding_provider_openai_compat_mapping():
    assert embeddings.configured_provider({"EMBEDDING_PROVIDER": "openai"}) == "none"
    assert (
        embeddings.configured_provider(
            {"EMBEDDING_PROVIDER": "openai", "EMBEDDING_API_URL": "http://localhost:11434/v1"}
        )
        == "openai_compat"
    )


# ---------------------------------------------------------------------------
# 2. GET /api/instance/egress auth, scopes, labels, and zero secret disclosure
# ---------------------------------------------------------------------------


def test_instance_egress_requires_auth_and_allows_persona_read(clean_database, monkeypatch):
    import main

    for var in (
        "EMBEDDING_PROVIDER",
        "VOYAGE_API_KEY",
        "EMBEDDING_API_URL",
        "EMBEDDING_API_KEY",
        "TYPESAFE_API_KEY",
        "RESEND_API_KEY",
        "EMAIL_FROM",
    ):
        monkeypatch.delenv(var, raising=False)

    client = TestClient(main.app)

    # Unauthenticated -> 401
    assert client.get("/api/instance/egress").status_code == 401

    owner_tok = client.post("/api/auth/register", json={"username": "egress-user"}).json()["token"]
    owner_auth = {"Authorization": f"Bearer {owner_tok}"}

    # Mint a persona:read-only token
    ro_tok = client.post(
        "/api/auth/tokens",
        json={"label": "ro", "scopes": [scopes.READ]},
        headers=owner_auth,
    ).json()["token"]
    ro_auth = {"Authorization": f"Bearer {ro_tok}"}

    # Default zero-egress state
    r_default = client.get("/api/instance/egress", headers=ro_auth)
    assert r_default.status_code == 200
    assert r_default.json() == {
        "embeddings": "none",
        "routing_fill": "none",
        "email": "none",
    }

    # Configured providers reported as enum labels only — never secrets or URLs
    secret_voyage = "vk-secret-never-echo"
    secret_typesafe = "ts-secret-never-echo"
    secret_resend = "re-secret-never-echo"
    monkeypatch.setenv("EMBEDDING_PROVIDER", "voyage")
    monkeypatch.setenv("VOYAGE_API_KEY", secret_voyage)
    monkeypatch.setenv("TYPESAFE_API_KEY", secret_typesafe)
    monkeypatch.setenv("RESEND_API_KEY", secret_resend)
    monkeypatch.setenv("EMAIL_FROM", "MyGist <noreply@example.test>")

    r_on = client.get("/api/instance/egress", headers=ro_auth)
    assert r_on.status_code == 200
    assert r_on.json() == {
        "embeddings": "voyage",
        "routing_fill": "typesafe",
        "email": "resend",
    }
    for secret in (secret_voyage, secret_typesafe, secret_resend, "noreply@example.test"):
        assert secret not in r_on.text

    # OpenAI-compatible embeddings + partial email config (RESEND_API_KEY without EMAIL_FROM -> none)
    monkeypatch.setenv("EMBEDDING_PROVIDER", "openai")
    monkeypatch.setenv("EMBEDDING_API_URL", "http://127.0.0.1:11434/v1")
    monkeypatch.delenv("EMAIL_FROM", raising=False)

    r_mixed = client.get("/api/instance/egress", headers=ro_auth)
    assert r_mixed.status_code == 200
    assert r_mixed.json() == {
        "embeddings": "openai_compat",
        "routing_fill": "typesafe",
        "email": "none",
    }
    assert "11434" not in r_mixed.text
