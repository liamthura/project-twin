"""
MyGist API + MCP Server

Single entry point serving:
- REST API at /api/*
- MCP server at /mcp
- Health check at /health
"""

import os

# Datadog APM, opt-in. This has to run before fastapi, psycopg and httpx are
# imported so ddtrace can patch them. With DD_AGENT_HOST unset nothing loads,
# which is what every self-hosted instance gets.
if os.getenv("DD_AGENT_HOST"):
    _commit = os.getenv("APP_COMMIT") or os.getenv("SOURCE_COMMIT")
    if _commit:
        os.environ.setdefault("DD_VERSION", _commit)
    # Query strings carry OAuth's code= and state=, which ddtrace's default
    # redaction does not cover. Keep them off spans altogether.
    os.environ.setdefault("DD_HTTP_SERVER_TAG_QUERY_STRING", "false")
    os.environ.setdefault("DD_TRACE_HTTP_CLIENT_TAG_QUERY_STRING", "false")
    import ddtrace.auto  # noqa: F401

import base64
import contextlib
import copy
import hashlib
import json
import logging
import mimetypes
import re
import secrets
import sys
import uuid
import zipfile
import io
import shutil
from datetime import datetime
from pathlib import Path
from typing import Any, Dict, Optional
from urllib.parse import urljoin
from fastapi import BackgroundTasks, Body, FastAPI, HTTPException, UploadFile, File, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import Response, JSONResponse, FileResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel
from dotenv import load_dotenv

# Load environment variables
load_dotenv()

# Persona data + auth now live in Postgres (see db.py / persona_store.py).
import auth_preflight
import auth_proxy
import context_receipts
import curator
import curator_promote
import db
import embeddings
import feedback_store
import integrity_guard
import jwt_auth
import mcp_activity
import memory_import
import watchtower
import persona_export
import persona_prime
import persona_store
import filling
import proposal_resolution
import proposals_store
import routing
import scopes
import secret_patterns
import sections
import settings_store
import skill_resources
import waitlist_store

# StaticFiles types a response from `mimetypes.guess_type`, and Python 3.11's
# built-in table has no `.webp`. The runtime image is slim enough to have no
# /etc/mime.types to fall back on either, so the landing page's gradients went
# out as `text/plain; charset=utf-8` -- and this app sends
# X-Content-Type-Options: nosniff, so a browser refuses to render them at all.
# Invisible artwork, 200 OK, nothing in any log.
#
# Registered here rather than fixed in the Dockerfile (by installing a mime
# database) so it holds wherever this runs, including a bare `uvicorn main:app`
# on a developer's machine. `vite dev` sets the type itself, which is why this
# never showed up until the image was run.
mimetypes.add_type("image/webp", ".webp")
from persona_store import VALID_FILES

# Aliases keep every existing route body -- read_json_file(file_type) /
# write_json_file(file_type, data) -- byte-for-byte unchanged.
read_json_file = persona_store.load
write_json_file = persona_store.save

# Import MCP server
import server
from server import mcp

logger = logging.getLogger(__name__)

# Scope enforcement for MCP tools. Added before http_app() so it is part of the
# app that gets mounted.
import mcp_scopes  # noqa: E402

# Guarded because `mcp` is a module-global in server.py and this module can be
# reloaded without it -- tests/test_oauth_metadata.py does exactly that to
# rebuild `app` under a different environment. `add_middleware` is a plain
# list append, so an unguarded call stacks a second, third, ... copy of the
# same middleware onto the one long-lived server: every tool listing then gets
# filtered N times and every refused call raises N times over. Harmless by
# luck, since both halves happen to be idempotent -- but it is accumulating
# state in a process that is supposed to be reset, and the next middleware
# added here may not be so forgiving.
if not any(isinstance(m, mcp_scopes.ScopeMiddleware) for m in mcp.middleware):
    mcp.add_middleware(mcp_scopes.ScopeMiddleware())

# Create MCP HTTP app. Default path is "/mcp" - FastMCP registers this as an
# exact route internally, so mounting the whole app at "/" below lets "/mcp"
# resolve directly (no trailing-slash redirect, unlike mounting at "/mcp" with
# an internal path of "/", which required a "/mcp/" -> would 307 on "/mcp").
mcp_app = mcp.http_app()


@contextlib.asynccontextmanager
async def lifespan(fastapi_app: FastAPI):
    """FastMCP's lifespan, plus the auth issuer check.

    Wrapped rather than replaced: `mcp_app.lifespan` is what starts the MCP
    session manager, and an app mounted without it accepts connections and then
    fails on the first tool call. The check hangs off the inside so it only
    runs once the rest of startup has succeeded.
    """
    async with mcp_app.lifespan(fastapi_app):
        auth_preflight.start()
        try:
            yield
        finally:
            auth_preflight.stop()


# Initialize FastAPI
# The interactive API docs move under /api: "/docs" now serves the public
# documentation site from the static mounts near the bottom of this file.
app = FastAPI(
    title="MyGist API",
    # The app version, as frontend/package.json has it (the changelog's).
    version="0.6.0",
    lifespan=lifespan,
    docs_url="/api/docs",
    redoc_url="/api/redoc",
    openapi_url="/api/openapi.json",
)

# Tables come from Alembic, applied as a deploy step (`alembic upgrade head`
# in the Dockerfile CMD) rather than here -- schema changes should not race
# application startup. What remains is the pgvector detection, which depends
# on the server's capabilities and EMBEDDING_DIM rather than on a version.
db.ensure_vector_schema()

# Endpoints that manage the account rather than the persona in it.
_ACCOUNT_PATHS = frozenset({"/api/auth/set-password", "/api/auth/tokens", "/api/account/delete"})


def _resource_metadata_url() -> str:
    """The absolute URL of the protected-resource metadata document.

    RFC 9728 derives it by inserting the well-known path at the resource URI's
    origin; `urljoin` with an absolute path does exactly that, discarding
    MCP_RESOURCE's own path rather than string-concatenating a second copy of
    the origin. `oauth_metadata.protected_resource_metadata()`'s `resource` key
    is already absolute, so a relative value here would be inconsistent within
    the same feature -- and MCP clients commonly do `new URL(value)` on it,
    which throws on a relative reference.
    """
    return urljoin(jwt_auth.MCP_RESOURCE, "/.well-known/oauth-protected-resource/mcp")


def _challenge(error: str = "", scope: str = "") -> str:
    """An RFC 6750 Bearer challenge naming where to find the metadata.

    Only sent on /mcp, and only once OAuth is actually configured -- see the
    call sites' `jwt_auth.mcp_resource_configured()` guard. The SPA has always
    received a plain JSON 401 from /api and its fetch path is written against
    that; adding a challenge there would be a change nobody asked for.
    """
    parts = []
    if error:
        parts.append(f'error="{error}"')
    if scope:
        parts.append(f'scope="{scope}"')
    parts.append(f'resource_metadata="{_resource_metadata_url()}"')
    return "Bearer " + ", ".join(parts)


def _unauthorized(is_mcp: bool) -> JSONResponse:
    # A deployment without OAuth configured must behave exactly as it did
    # before OAuth existed: oauth_metadata.register() never mounts the four
    # discovery routes when jwt_auth.MCP_RESOURCE is unset, so a client sent a
    # resource_metadata URL here would follow it to a 404. Gating on
    # mcp_resource_configured() keeps the plain 401 that predates this feature.
    send_challenge = is_mcp and jwt_auth.mcp_resource_configured()
    headers = (
        {"WWW-Authenticate": _challenge(scope=" ".join(scopes.ALL_SCOPES))}
        if send_challenge
        else None
    )
    return JSONResponse({"error": "Unauthorized"}, status_code=401, headers=headers)


def _insufficient_scope(is_mcp: bool, required: str) -> JSONResponse:
    send_challenge = is_mcp and jwt_auth.mcp_resource_configured()
    headers = (
        {"WWW-Authenticate": _challenge(error="insufficient_scope", scope=required)}
        if send_challenge
        else None
    )
    return JSONResponse({"error": "Forbidden"}, status_code=403, headers=headers)


def _oauth_scopes(claims: dict) -> frozenset:
    """The scopes an OAuth access token's `scope` claim grants.

    Better Auth emits a space-delimited string, per RFC 8693 -- but this claim
    rides in on a token an outside authorization server signed, so a value
    that is not a string (an array, say) must not raise `AttributeError` out
    of the middleware and surface as a 500. Anything other than a string or a
    list of strings is treated as no scopes rather than guessed at.
    """
    claim = claims.get("scope", "")
    if isinstance(claim, str):
        parts = claim.split()
    elif isinstance(claim, list):
        # Element by element, not the list wholesale: `["x"]` inside the list
        # is unhashable and would raise TypeError out of scopes.expand's set
        # update -- a 500 from the auth middleware, on a value an outside
        # authorization server chose.
        parts = [item for item in claim if isinstance(item, str)]
    else:
        parts = []
    return scopes.expand(parts)


_MCP_METHOD_MAX_LEN = 64
_MCP_NAME_MAX_LEN = 128
_BEARER_IN_VALUE_RE = re.compile(r"\bbearer\s+[A-Za-z0-9._~+/=-]{8,}", re.IGNORECASE)
_JWT_LIKE_RE = re.compile(
    r"\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b"
)
_URL_USERINFO_RE = re.compile(r"(://)[^/@\s]+@")


def _sanitize_mcp_header(value: Optional[str], max_len: int) -> Optional[str]:
    """Sanitize and bound an Mcp-Method or Mcp-Name header for safe logging/tagging."""
    if not value:
        return None
    # Strip control/non-ASCII bytes to prevent log-line forging and oversized tags.
    cleaned = "".join(ch for ch in value if 0x20 <= ord(ch) <= 0x7E).strip()
    if not cleaned:
        return None
    # Drop query strings / fragments from URI-shaped values (e.g. resources/read).
    cleaned = cleaned.split("?", 1)[0].split("#", 1)[0].strip()
    if not cleaned:
        return None
    cleaned = _URL_USERINFO_RE.sub(r"\1[redacted]@", cleaned)
    if (
        secret_patterns.match_secret(cleaned)
        or _BEARER_IN_VALUE_RE.search(cleaned)
        or _JWT_LIKE_RE.search(cleaned)
    ):
        return "[redacted]"
    return cleaned[:max_len]


def _tag_mcp_span(tags: dict[str, str]) -> None:
    """Attach sanitized MCP tags to the active Datadog span when ddtrace is loaded."""
    ddtrace_mod = sys.modules.get("ddtrace")
    tracer = getattr(ddtrace_mod, "tracer", None)
    if tracer is None:
        return
    span = tracer.current_root_span() or tracer.current_span()
    if span is None:
        return
    for key, val in tags.items():
        span.set_tag(key, val)


def _record_mcp_headers(request: Request) -> None:
    """Log and tag sanitized Mcp-Method and Mcp-Name headers on /mcp requests."""
    mcp_method = _sanitize_mcp_header(
        request.headers.get("mcp-method"), _MCP_METHOD_MAX_LEN
    )
    mcp_name = _sanitize_mcp_header(
        request.headers.get("mcp-name"), _MCP_NAME_MAX_LEN
    )
    attrs: dict[str, str] = {}
    if mcp_method:
        attrs["mcp.method"] = mcp_method
    if mcp_name:
        attrs["mcp.name"] = mcp_name
    if not attrs:
        return
    _tag_mcp_span(attrs)
    summary = " ".join(f"{k.split('.', 1)[1]}={v}" for k, v in attrs.items())
    logger.info("mcp request %s", summary, extra=attrs)


# Bearer auth middleware for /mcp and /api routes
@app.middleware("http")
async def auth_middleware(request: Request, call_next):
    path = request.url.path

    # Public routes (no auth required). The interactive API docs are listed
    # explicitly: they used to live at /docs, outside this middleware's reach,
    # and moving them under /api to free up /docs for the documentation site
    # would otherwise have quietly put them behind a token.
    if path in (
        # /healthz was listed here too and no route ever served it, so it was
        # a public exemption for a 404. Add it back to health_check's decorators
        # if something ever needs that spelling.
        "/health",
        "/api/health",
        "/api/auth/register",
        "/api/auth/login",
        "/api/docs",
        "/api/docs/oauth2-redirect",
        "/api/redoc",
        "/api/openapi.json",
        # Read before anyone has a credential, because it decides which sign-in
        # screen to show. Carries no user data.
        "/api/instance",
        # Left by someone who has no account and is asking for one. Requiring a
        # credential here would mean only existing users could join a waitlist.
        "/api/waitlist",
        # OAuth discovery. Read before the client has any credential at all --
        # that is the entire point of them.
        "/.well-known/oauth-protected-resource",
        "/.well-known/oauth-protected-resource/mcp",
        "/.well-known/oauth-authorization-server",
        "/.well-known/oauth-authorization-server/auth",
    ):
        return await call_next(request)

    # Protected routes: /mcp/* and /api/* -- resolve the bearer credential to a
    # user, scope the request to them, and record what the credential may do.
    if path.startswith("/mcp") or path.startswith("/api"):
        is_mcp = path.startswith("/mcp")
        auth = request.headers.get("Authorization", "")
        if not auth.startswith("Bearer "):
            return _unauthorized(is_mcp)

        # Three kinds of bearer credential, told apart by shape and then by
        # audience. The opaque tokens come from secrets.token_urlsafe, whose
        # alphabet has no dot, so a JWS is unmistakable; among JWSs, the
        # audience says which surface the token was issued for. A session JWT
        # names the auth service and an OAuth access token names /mcp, so
        # neither can ever be presented where the other belongs.
        credential = auth[7:]
        granted: frozenset = frozenset()
        kind = "token"

        if jwt_auth.looks_like_jwt(credential):
            claims = jwt_auth.verify_access_token(credential)
            if claims:
                kind = "oauth"
                granted = _oauth_scopes(claims)
            else:
                claims = jwt_auth.verify(credential)
                kind = "session"
                # A browser session is the account holder in person. Scoping it
                # would be scoping the owner against themselves.
                granted = scopes.expand(scopes.ALL_SCOPES)
            user = db.resolve_user_by_id(claims["sub"]) if claims else None
        else:
            user = db.resolve_token(credential)
            granted = scopes.expand(user["scopes"]) if user else frozenset()

        if not user:
            return _unauthorized(is_mcp)

        # Each JWT is valid on exactly one surface, and both halves have to be
        # written down. The audience claim already says so -- an access token
        # names /mcp, a session JWT names the auth service -- but a token that
        # fails one check simply falls through to the other verifier above, so
        # without these two lines the *failure* is what selects the surface.
        #
        # An OAuth access token is valid on /mcp and nowhere else:
        if kind == "oauth" and not is_mcp:
            return _unauthorized(is_mcp)

        # and a session JWT is valid on /api and nowhere else. Not a
        # cross-user leak -- it is the same person either way -- but MCP
        # requires a resource server to prove a token was issued for it
        # specifically, and a credential minted for the browser was not.
        # Letting it through would also route around consent entirely:
        # anything holding a session JWT would reach /mcp with every tool
        # visible, having agreed to nothing.
        if kind == "session" and is_mcp:
            return _unauthorized(is_mcp)

        if not granted:
            return _insufficient_scope(is_mcp, scopes.READ)

        # Account management is not persona access. An OAuth-connected
        # application has no business changing a password or minting bearer
        # tokens, whatever its scope -- and a read-only token that can mint a
        # full one is not read-only. Requiring persona:write rather than a
        # session keeps detached mode working, where a manually configured
        # token is the ONLY credential the SPA has.
        if path in _ACCOUNT_PATHS or path.startswith("/api/auth/tokens"):
            if kind == "oauth" or not scopes.has(granted, scopes.WRITE):
                return _insufficient_scope(is_mcp, scopes.WRITE)
        elif path.startswith("/api"):
            required = scopes.scope_for_method(request.method)
            if not scopes.has(granted, required):
                return _insufficient_scope(is_mcp, required)

        db.current_user_id.set(user["id"])
        scopes.current_scopes.set(granted)
        request.state.username = user["username"]
        request.state.credential_kind = kind
        if is_mcp:
            _record_mcp_headers(request)

    return await call_next(request)

# CORS
app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:3000",
        "http://127.0.0.1:3000",
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "https://mygist.thuradev.qzz.io",
        "http://localhost:1120",
        "http://chat.orb.local",
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["Content-Disposition"],
)

# The web UI is same-origin now, so CORS only covers local dev and external
# clients. Compression is ours to do: Cloudflare compresses at the edge, but
# a request that reaches the origin directly would otherwise be uncompressed.
app.add_middleware(GZipMiddleware, minimum_size=1000)


# ============================================================================
# Security headers
# ============================================================================
# Reduces the chance of an XSS bug existing at all, which is the cheaper half
# of the problem an httpOnly session cookie would address after the fact.

# Matches <script> elements with no src attribute, i.e. inline ones.
_INLINE_SCRIPT_RE = re.compile(r"<script(?![^>]*\ssrc=)[^>]*>(.*?)</script>", re.S | re.I)


def _inline_script_hashes(static_dir: Path) -> list[str]:
    """CSP source expressions for every inline script we serve.

    Computed from the built HTML at startup rather than hardcoded. index.html
    carries a deliberate inline script that applies the saved theme before
    first paint -- hardcoding its hash would mean a silent theme regression
    the day someone edits it, because CSP would block the script while the
    page still rendered. Scanning covers the docs site too, whose generated
    pages ship their own inline scripts.

    A hash is what makes this CSP worth having: 'unsafe-inline' on script-src
    would permit exactly the injection the policy exists to stop.
    """
    if not static_dir.is_dir():
        return []
    hashes: set[str] = set()
    for path in sorted(static_dir.rglob("*.html")):
        try:
            html = path.read_text(encoding="utf-8")
        except (OSError, UnicodeDecodeError):
            continue
        for body in _INLINE_SCRIPT_RE.findall(html):
            digest = hashlib.sha256(body.encode("utf-8")).digest()
            hashes.add(f"'sha256-{base64.b64encode(digest).decode()}'")
    return sorted(hashes)


def _build_csp(static_dir: Path) -> str:
    script_src = " ".join(["'self'", *_inline_script_hashes(static_dir)])
    return "; ".join([
        "default-src 'self'",
        f"script-src {script_src}",
        # Tailwind and Radix set element styles at runtime, and the Google
        # Fonts <link> is a stylesheet from that origin.
        "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
        "font-src 'self' https://fonts.gstatic.com data:",
        "img-src 'self' data: blob:",
        # Not 'self': the connection settings let someone point this UI at a
        # different MyGist server, so the browser must be allowed to reach
        # other hosts. Restricted to https so it cannot be downgraded.
        "connect-src 'self' https:",
        "object-src 'none'",
        "base-uri 'self'",
        "form-action 'self'",
        "frame-ancestors 'none'",
    ])


STATIC_DIR = Path(__file__).parent / "static"
CONTENT_SECURITY_POLICY = _build_csp(STATIC_DIR)


@app.middleware("http")
async def security_headers(request: Request, call_next):
    """Applied to every response, including the auth middleware's 401s.

    Registered last, so it is the outermost layer and sees responses the
    inner middleware short-circuits.
    """
    response = await call_next(request)
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
    response.headers.setdefault("X-Frame-Options", "DENY")
    response.headers.setdefault(
        "Permissions-Policy", "camera=(), microphone=(), geolocation=()"
    )
    # Persona JSON is never kept: not in the browser's HTTP or back/forward
    # cache, not by a proxy. The app holds what it fetched in memory only.
    if request.url.path.startswith("/api/"):
        response.headers.setdefault("Cache-Control", "no-store")
    # CSP only governs documents; sending it on JSON is noise.
    if response.headers.get("content-type", "").startswith("text/html"):
        response.headers.setdefault("Content-Security-Policy", CONTENT_SECURITY_POLICY)
    return response

class FileUpdate(BaseModel):
    """Request body for updating a file."""
    data: Dict[str, Any]


# ============================================================================
# API Routes
# ============================================================================

@app.get("/health")
@app.get("/api/health")
async def health_check():
    """Health check endpoint for container orchestration.

    Both paths, one handler, deliberately. There used to be a second bare
    `@app.get("/health")` defined earlier in this file, and because FastAPI
    keeps the first route it matches, that one won: `/health` answered
    `{"status": "ok"}` while `/api/health` answered the same thing plus
    `"service"`. Two probes, two different bodies, and the `/health` registered
    here was unreachable. Both Dockerfiles probe `/health`, so the shorter body
    is what container orchestration actually saw.
    """
    return {"status": "ok", "service": "mygist"}


# ============================================================================
# Auth: register, login, whoami, set-password, token management
# ============================================================================

MIN_PASSWORD_LENGTH = 8


def validate_new_password(password: str) -> None:
    """Shared length rules for any password being set (register/set-password).
    Login deliberately skips this: oversized passwords there are treated as an
    ordinary failed login (see db.verify_password) to avoid an oracle."""
    if len(password) < MIN_PASSWORD_LENGTH:
        raise HTTPException(
            status_code=400,
            detail=f"password must be at least {MIN_PASSWORD_LENGTH} characters",
        )
    if len(password.encode("utf-8")) > db.MAX_PASSWORD_BYTES:
        raise HTTPException(
            status_code=400,
            detail=f"password must be at most {db.MAX_PASSWORD_BYTES} bytes",
        )


class RegisterRequest(BaseModel):
    username: str
    password: Optional[str] = None


class LoginRequest(BaseModel):
    username: str
    password: str


class SetPasswordRequest(BaseModel):
    password: str
    current_password: Optional[str] = None


class DeleteAccountRequest(BaseModel):
    confirm: str


class CreateTokenRequest(BaseModel):
    label: str = "token"
    # Optional scope choice for the minted token, matching the consent
    # screen's vocabulary (persona:read/propose/write). None means every
    # scope, preserving a token's historical default. Anything outside
    # scopes.ALL_SCOPES is dropped rather than rejected -- a client sending
    # an unrecognised value gets a token as narrow as what it did ask for
    # that we understand, not a 400 over a scope we might add tomorrow.
    scopes: Optional[list[str]] = None


def invite_only() -> bool:
    """Whether this instance is running as a closed test.

    Read in one place so a feature-flag system later replaces this function
    rather than every call site. The auth service reads the same variable and
    owns the rule itself -- see auth/src/invite.js. Nothing here ever validates
    a code, which is the point: one rule, in one language.
    """
    return os.getenv("INVITE_ONLY", "").lower() == "true"


def sso_configured() -> bool:
    """Whether this instance federates sign-in to an identity provider.

    Read from the same AUTH_OIDC_DISCOVERY_URL the auth service gates its whole
    SSO surface on -- the "set it on both containers" rule AUTH_MCP_RESOURCE
    already teaches. This container never sees the client secret: all it does
    with the value is answer this question.

    Blank counts as unset. A variable declared in compose and left empty is the
    default state, not an opt-in.
    """
    return bool(os.getenv("AUTH_OIDC_DISCOVERY_URL", "").strip())


def build_commit() -> str:
    """The commit this image was built from, or "dev" when nothing stamped it.

    Both names are accepted because both are in use: APP_COMMIT is what the
    Dockerfile declares, SOURCE_COMMIT is what Coolify injects. The frontend's
    version label already reads the same pair at build time; this is the same
    answer for anyone who cannot open the UI.
    """
    return os.getenv("APP_COMMIT") or os.getenv("SOURCE_COMMIT") or "dev"


@app.get("/api/instance")
async def instance():
    """What this instance is like, before anyone has a credential.

    Deliberately says nothing about who is signed in or what exists here -- it
    is read by strangers by definition, since it decides which screen a stranger
    is shown.

    `mcp_oauth` says whether an AI client can connect by SIGNING IN rather than
    by being handed a token. It is not a preference: `oauth_metadata.register()`
    mounts no discovery routes when AUTH_MCP_RESOURCE is unset, so on an
    instance without it a client following that path reaches a 404. Onboarding
    reads this to decide which connection method to recommend, because
    recommending the one that cannot work here would be worse than recommending
    neither.

    `sso` says whether sign-in is federated to an identity provider. The SPA
    reads it to decide whether to lead with a redirect button or with the
    password form, and it is the one field on this endpoint that changes what a
    stranger is asked for rather than merely what they are told.

    `commit` is the build stamp, so "is this deploy live" costs one GET rather
    than a token and a handshake.
    """
    return {
        "invite_only": invite_only(),
        "mcp_oauth": jwt_auth.mcp_resource_configured(),
        "sso": sso_configured(),
        "commit": build_commit(),
    }


@app.get("/api/instance/egress")
async def instance_egress():
    """Read-only summary of external services configured to receive persona data.

    Authenticated (`persona:read` via GET scope enforcement). Returns provider
    labels only — never API keys, URLs, or persona content.
    """
    return {
        "embeddings": embeddings.configured_provider(),
        "routing_fill": "typesafe" if routing.enabled() else "none",
        "email": (
            "resend"
            if (os.getenv("RESEND_API_KEY") and os.getenv("EMAIL_FROM"))
            else "none"
        ),
    }


class WaitlistRequest(BaseModel):
    email: str


@app.post("/api/waitlist")
async def join_waitlist(body: WaitlistRequest):
    """Leave an address while the instance is invite-only.

    Public, because the person has no account -- that is what they are asking
    for. It is therefore the one write a stranger can reach, so it validates
    its own input rather than trusting an authenticated caller.

    The response does not distinguish a new address from one already on the
    list. Both get the same 200 and the same body. Saying "you are already on
    the list" would confirm an address to whoever typed it, which turns the
    form into a membership oracle for the price of one request.
    """
    try:
        waitlist_store.join(body.email)
    except waitlist_store.InvalidEmailError as exc:
        raise HTTPException(status_code=422, detail=str(exc))
    return {"ok": True}


class FeedbackRequest(BaseModel):
    kind: str
    message: str
    context: Dict[str, Any] = {}
    screenshot: Optional[str] = None


@app.post("/api/feedback")
async def send_feedback(body: FeedbackRequest, background: BackgroundTasks):
    """A report from the feedback island (components/FeedbackIsland.jsx).

    Saved first, then emailed to the owner after the response
    (feedback_store.notify). Who sent it comes from the session, never from
    the body. Ten an hour per account, counted from the table, so a stuck
    retry cannot fill the owner's inbox.
    """
    user_id = db.current_user_id.get()
    if feedback_store.recent_count(user_id) >= feedback_store.HOURLY_LIMIT:
        raise HTTPException(
            status_code=429,
            detail=f"That's {feedback_store.HOURLY_LIMIT} reports in the last hour. Try again later.",
        )
    try:
        report = feedback_store.validate(body.kind, body.message, body.context, body.screenshot)
    except feedback_store.InvalidFeedbackError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    report_id = feedback_store.save(user_id, *report)
    background.add_task(feedback_store.notify, report_id)
    return {"id": report_id}


@app.post("/api/auth/register", deprecated=True)
async def register(body: RegisterRequest):
    """DEPRECATED. Same-origin sign-up goes through Better Auth at /auth.

    Kept because it is still required, not merely tolerated: a UI pointed at
    someone else's server cannot use a cross-site session cookie, so detached
    mode authenticates here. Removing it would break that, and would also lock
    out any client that scripted registration against this endpoint.
    """
    # Closed outright when this instance federates sign-in. This mints a MyGist
    # password; on an SSO instance the identity provider owns credentials, and a
    # second place to create one is a second place to attack.
    if sso_configured():
        raise HTTPException(
            status_code=403,
            detail="this instance uses single sign-on; sign in through its web app",
        )

    # The other door. Better Auth's sign-up is gated by an invite code; this is
    # the one detached mode uses, and a gate on one door is not a gate.
    #
    # Locked rather than taught the rule. Duplicating "is this code valid" in a
    # second language is precisely how two halves drift apart, and detached
    # self-serve registration against a closed test instance is not something
    # anyone is doing. Self-hosters run with the mode off and never see this.
    if invite_only():
        raise HTTPException(
            status_code=403,
            detail="this instance is invite-only; sign up through its web app",
        )

    username = body.username.strip()
    if not username:
        raise HTTPException(status_code=400, detail="username is required")
    if body.password is not None:
        validate_new_password(body.password)
    try:
        user_id, token = db.create_user(username, body.password)
    except db.DuplicateUsernameError:
        raise HTTPException(status_code=409, detail="username already taken")
    return {"user_id": user_id, "username": username, "token": token}


@app.post("/api/auth/login", deprecated=True)
async def login(body: LoginRequest):
    """DEPRECATED. Same-origin sign-in goes through Better Auth at /auth.

    Still the only route that works for detached mode -- see register above.
    The token it mints stays valid, and resolveCredential in the SPA prefers a
    stored token over a session, so an account signed in this way keeps working
    until its token expires.
    """
    # Before the rate limiter and before the password check, so the refusal
    # costs no attempt slot and reveals nothing about whether the account
    # exists. This is a second password path -- it verifies a bcrypt hash in
    # Python and mints an opaque token, reachable by curl whatever the SPA
    # renders -- so hiding the form would not have closed it.
    #
    # Detached and CLI users sign in through the provider in a browser and mint
    # a token from Account -> API tokens, which already exists.
    if sso_configured():
        raise HTTPException(
            status_code=403,
            detail="this instance uses single sign-on; sign in through its web app",
        )

    # Rate limit before checking credentials. The counter is keyed on the
    # submitted username whether or not it exists, so a 429 says nothing about
    # whether the account is real -- see db.login_retry_after.
    retry_after = db.login_retry_after(body.username)
    if retry_after is not None:
        raise HTTPException(
            status_code=429,
            detail="too many sign-in attempts, try again later",
            headers={"Retry-After": str(retry_after)},
        )

    try:
        user = db.verify_password(body.username, body.password)
    except db.PasswordNotSetError:
        db.record_failed_login(body.username)
        raise HTTPException(
            status_code=401, detail="password sign-in not set up for this account"
        )
    if user is None:
        # Same body for unknown username and wrong password: never reveal
        # whether the account exists.
        db.record_failed_login(body.username)
        raise HTTPException(status_code=401, detail="invalid username or password")
    # A correct password clears the counter, so a user who mistypes a few times
    # and then succeeds is not left throttled.
    db.clear_login_attempts(body.username)
    # A sign-in mints a browser session, so it expires. Machine credentials --
    # the registration token, and anything created from Account -> API tokens --
    # stay non-expiring; see db.SESSION_TOKEN_DAYS.
    _, token = db.create_token(
        user["id"], "web", expires_in_days=db.SESSION_TOKEN_DAYS
    )
    return {"user_id": user["id"], "username": user["username"], "token": token}


@app.get("/api/auth/whoami")
async def whoami(request: Request):
    return {"user_id": db.current_user_id.get(), "username": request.state.username}


@app.get("/api/watchtower")
async def watchtower_report(since: Optional[str] = None):
    """What is connected to this account, and what it has done.

    `activity` is every client's counters, as /api/usage always returned: the
    answer to "is my assistant using MyGist at all". `tools/list` is the row
    worth reading first: a client that has never fetched it is running on a
    cached tool schema, and no deploy will reach it. Counters only -- method
    names, tool names, the client's own label -- so this needs no scope beyond
    the read every other /api GET requires.

    `connection`, `assistant` and `pending` are worked out from those rows, the
    account's grants and tokens, and the review queue (see watchtower.py).
    `since`, a `last_seen` this endpoint returned, narrows `assistant` to the
    calls after it.
    """
    return watchtower.report(db.current_user_id.get(), since)


@app.get("/api/usage", deprecated=True)
async def usage():
    """Renamed /api/watchtower in 0.3.0. Answers for one more release."""
    return watchtower.report(db.current_user_id.get())


@app.get("/api/mcp/capabilities")
async def mcp_capabilities():
    """Read-only parity summary of MCP tools, prompts, SEP-2640 skills, scopes, and protocol eras."""
    tools = await mcp.list_tools(run_middleware=False)
    prompts = await mcp.list_prompts(run_middleware=False)
    skills = []
    for skill in skill_resources.discover():
        raw = skill.path.read_bytes()
        skills.append(
            {
                "name": skill.name,
                "uri": skill.uri,
                "description": skill.description,
                "digest": f"sha256:{hashlib.sha256(raw).hexdigest()}",
                "size": len(raw),
            }
        )
    return {
        "protocol_versions": ["2026-07-28", "2025-11-25"],
        "tools": [
            {
                "name": t.name,
                "title": t.title,
                "scope": scopes.TOOL_SCOPES.get(t.name),
                "read_only": bool(t.annotations and t.annotations.read_only_hint),
            }
            for t in sorted(tools, key=lambda item: item.name)
        ],
        "prompts": [
            {
                "name": p.name,
                "title": p.title,
                "scope": scopes.PROMPT_SCOPES.get(p.name, scopes.WRITE),
            }
            for p in sorted(prompts, key=lambda item: item.name)
        ],
        "skills": skills,
        "scopes": {
            "read": scopes.READ,
            "propose": scopes.PROPOSE,
            "write": scopes.WRITE,
        },
    }


@app.get("/api/mcp/preview")
async def mcp_preview(
    scope: str = "minimal",
    detail: Optional[str] = None,
    topic: Optional[str] = None,
    include_inactive: bool = False,
    days: Optional[int] = None,
    limit: Optional[int] = None,
    as_of: Optional[str] = None,
):
    """Read-only preview of what MCP `get_context` returns plus its token receipt."""
    parts = [s.strip() for s in scope.split(",") if s.strip()] if "," in scope else None
    scope_arg: Any = parts if parts else scope
    effective_detail = (
        detail
        if detail is not None
        else ("full" if scope_arg == "minimal" else "titles")
    )
    payload = server.get_scoped_context(
        scope=scope_arg,
        topic=topic,
        include_inactive=include_inactive,
        days=days,
        limit=limit,
        detail=effective_detail,
        as_of=as_of,
    )
    if "error" in payload:
        raise HTTPException(status_code=400, detail=payload["error"])
    serialized = json.dumps(
        payload, ensure_ascii=False, separators=(",", ":"), default=str
    )
    if secret_patterns.match_secret(serialized):
        return JSONResponse(
            status_code=422,
            content={"error": "credential_like_text", "field": "document"},
        )
    receipt = context_receipts.build_receipt(
        len(serialized),
        context_receipts.baseline_chars(db.current_user_id.get()),
        trim_reason=context_receipts._trim_reason("get_context", payload),
    )
    return {**payload, "receipt": receipt}


@app.post("/api/auth/set-password")
async def set_password(body: SetPasswordRequest, request: Request):
    validate_new_password(body.password)
    try:
        db.set_password(
            db.current_user_id.get(),
            body.password,
            body.current_password,
            via_session=getattr(request.state, "credential_kind", None) == "session",
        )
    except db.InvalidCredentialsError:
        raise HTTPException(status_code=403, detail="current password is incorrect")
    except db.PasswordNeedsSessionError:
        raise HTTPException(
            status_code=403,
            detail="sign in to MyGist in a browser to set a first password",
        )
    return {"status": "ok"}


@app.post("/api/account/delete")
async def delete_account(body: DeleteAccountRequest, request: Request):
    """Delete the signed-in account and everything it owns. There is no undo.

    A browser sign-in only. No token and no connected app may do this, whatever
    its scope: an assistant holding a write token must never be able to end
    the account it writes to. Typing the username back is the check that this
    is meant, and is compared exactly.
    """
    if getattr(request.state, "credential_kind", None) != "session":
        raise HTTPException(
            status_code=403,
            detail="sign in to MyGist in a browser to delete your account",
        )
    if body.confirm != request.state.username:
        raise HTTPException(status_code=400, detail="type your username exactly to confirm")
    db.delete_account(db.current_user_id.get())
    return {"status": "deleted"}


@app.get("/api/auth/tokens")
async def list_tokens():
    return {"tokens": db.list_tokens(db.current_user_id.get())}


@app.post("/api/auth/tokens")
async def create_token(body: CreateTokenRequest):
    label = body.label.strip() or "token"
    token_scopes = (
        [s for s in body.scopes if s in scopes.ALL_SCOPES] if body.scopes is not None else None
    )
    token_id, token = db.create_token(
        db.current_user_id.get(), label, token_scopes=token_scopes
    )
    return {"id": token_id, "label": label, "token": token}


@app.delete("/api/auth/tokens/{token_id}")
async def revoke_token(token_id: str):
    if not db.revoke_token(db.current_user_id.get(), token_id):
        raise HTTPException(status_code=404, detail="token not found")
    return {"status": "revoked"}


@app.get("/api/files")
async def list_files():
    """List persona file types and whether the current user has data for them."""
    user_id = db.current_user_id.get()
    with db.get_pool().connection() as conn:
        rows = conn.execute(
            "select file_type from persona_data where user_id = %s", (user_id,)
        ).fetchall()
    existing = {row["file_type"] for row in rows}
    return {"files": {ft: {"exists": ft in existing} for ft in VALID_FILES}}


@app.get("/api/files/{file_type}")
async def get_file(file_type: str, as_of: Optional[str] = None):
    """Get the contents of a specific persona file, optionally as of an ISO-8601 timestamp."""
    if as_of is None:
        data = read_json_file(file_type)
        return {"file_type": file_type, "data": data}
    if file_type not in VALID_FILES:
        raise HTTPException(status_code=404, detail=f"{file_type} not found")
    try:
        parsed_as_of = persona_store.parse_as_of(as_of)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    data, meta = persona_store.load_as_of(file_type, parsed_as_of)
    return {
        "file_type": file_type,
        "data": data,
        "as_of": persona_store.format_as_of(parsed_as_of),
        "singletons_incomplete": bool(meta.get("singletons_incomplete")),
    }


@app.put("/api/files/{file_type}")
async def update_file(file_type: str, update: FileUpdate):
    """Update a specific persona file."""
    if file_type not in VALID_FILES:
        raise HTTPException(status_code=400, detail=f"Unknown file type: {file_type}")
    write_json_file(file_type, update.data)
    return {"status": "saved", "file_type": file_type}


class SettingsUpdate(BaseModel):
    disabled_sections: Optional[list[str]] = None
    enabled_sections: Optional[list[str]] = None
    # Omitted means "not my business", not "clear it". Every existing caller
    # sends only disabled_sections, and none of them may wipe onboarding
    # progress or export_filename as a side effect of toggling a section.
    onboarding: Optional[dict] = None
    export_filename: Optional[str] = None
    health_digest_email: Optional[bool] = None


@app.get("/api/settings")
async def get_settings():
    enabled = settings_store.enabled_sections()
    return {
        "disabled_sections": sorted(settings_store.get_disabled_sections()),
        "enabled_sections": sorted(settings_store.get_enabled_optins()),
        "toggleable": sorted(sections.toggleable_sections()),
        "always_on": sorted(sections.ALWAYS_ON_SECTIONS),
        "onboarding": settings_store.get_onboarding(),
        "export_filename": settings_store.get_export_filename(),
        "default_export_filename": persona_export.default_export_filename(
            persona_store.load("profile")
        ),
        "health_digest_email": settings_store.get_health_digest_email(),
        "routing_enabled": routing.enabled(),
        "packs": [
            {
                "key": key,
                "title": meta["title"],
                "description": meta["description"],
                "core": meta["core"],
                "default_enabled": meta["default_enabled"],
                "sections": meta["sections"],
                "entities": meta["entities"],
                "promotable": meta["promotable"],
                "defaults": meta["defaults"],
                "enabled": key in enabled,
            }
            for key, meta in sections.PACK_META.items()
        ],
    }


@app.put("/api/settings")
async def update_settings(update: SettingsUpdate):
    if update.disabled_sections is not None:
        requested = set(update.disabled_sections)
        invalid = requested - sections.toggleable_sections()
        if invalid:
            raise HTTPException(
                status_code=400,
                detail=f"Cannot disable: {sorted(invalid)}. "
                       f"Toggleable: {sorted(sections.toggleable_sections())}",
            )
        settings_store.set_disabled_sections(sorted(requested))
    if update.enabled_sections is not None:
        default_off = {k for k, on in sections.DEFAULT_ENABLED.items() if not on}
        bad_optins = set(update.enabled_sections) - default_off
        if bad_optins:
            raise HTTPException(
                status_code=400,
                detail=f"Cannot opt into: {sorted(bad_optins)}. "
                       f"Opt-in packs: {sorted(default_off)}",
            )
        settings_store.set_enabled_optins(sorted(set(update.enabled_sections)))
    if update.onboarding is not None:
        steps = update.onboarding.get("steps") or {}
        if not isinstance(steps, dict):
            raise HTTPException(status_code=400, detail="onboarding.steps must be an object")
        bad_steps = set(steps) - settings_store.ONBOARDING_STEP_KEYS
        if bad_steps:
            raise HTTPException(
                status_code=400,
                detail=f"Unknown onboarding steps: {sorted(bad_steps)}. "
                       f"Storable: {sorted(settings_store.ONBOARDING_STEP_KEYS)}",
            )
        bad_statuses = set(steps.values()) - settings_store.ONBOARDING_STATUSES
        if bad_statuses:
            raise HTTPException(
                status_code=400,
                detail=f"Unknown onboarding statuses: {sorted(bad_statuses)}. "
                       f"Valid: {sorted(settings_store.ONBOARDING_STATUSES)}",
            )
        settings_store.set_onboarding(update.onboarding)
    if update.export_filename is not None:
        if not persona_export.is_valid_export_filename(update.export_filename):
            raise HTTPException(
                status_code=400,
                detail=persona_export.EXPORT_FILENAME_RULE_MSG,
            )
        settings_store.set_export_filename(update.export_filename)
    if update.health_digest_email is not None:
        settings_store.set_health_digest_email(update.health_digest_email)
    return {
        "status": "saved",
        "disabled_sections": sorted(settings_store.get_disabled_sections()),
        "enabled_sections": sorted(settings_store.get_enabled_optins()),
        "onboarding": settings_store.get_onboarding(),
        "export_filename": settings_store.get_export_filename(),
        "health_digest_email": settings_store.get_health_digest_email(),
    }


class SeenRequest(BaseModel):
    key: str


@app.post("/api/onboarding/seen")
async def onboarding_seen(body: SeenRequest):
    """Remember a guide or hint as shown, for this account on every device."""
    if not settings_store.SEEN_KEY.match(body.key):
        raise HTTPException(status_code=400, detail="key must be 1-48 of a-z, 0-9, ':' and '-'")
    return {"seen": settings_store.add_seen(body.key)}


@app.get("/api/all")
async def get_all_files():
    """Get all persona files in one request."""
    all_data = {}
    for file_type in VALID_FILES:
        all_data[file_type] = read_json_file(file_type)
    return {"data": all_data}


@app.put("/api/all")
async def update_all_files(updates: Dict[str, Dict[str, Any]]):
    """Update multiple persona files at once."""
    saved = []
    for file_type, data in updates.items():
        if file_type in VALID_FILES:
            write_json_file(file_type, data)
            saved.append(file_type)
    return {"status": "saved", "files": saved}


@app.post("/api/reset/{file_type}")
async def reset_file(file_type: str):
    """Reset a file to its default state."""
    if file_type not in sections.SECTION_REGISTRY:
        raise HTTPException(status_code=400, detail=f"No default for: {file_type}")
    write_json_file(file_type, copy.deepcopy(sections.SECTION_REGISTRY[file_type].default))
    return {"status": "reset", "file_type": file_type}


# ============================================================================
# Backup & Restore
# ============================================================================

@app.get("/api/export")
async def export_data():
    """Export the current user's MyGist data as a downloadable zip file."""
    zip_buffer = io.BytesIO()
    with zipfile.ZipFile(zip_buffer, "w", zipfile.ZIP_DEFLATED) as zf:
        file_names = []
        for file_type in VALID_FILES:
            data = persona_store.load(file_type)
            name = f"{file_type}.json"
            zf.writestr(name, json.dumps(data, indent=2))
            file_names.append(name)
        metadata = {
            "exported_at": datetime.now().isoformat(),
            "version": "2.0.0",
            "files": file_names,
        }
        zf.writestr("_metadata.json", json.dumps(metadata, indent=2))

    zip_buffer.seek(0)
    timestamp = datetime.now().strftime("%Y%m%d_%H%M%S")
    filename = f"mygist_backup_{timestamp}.zip"
    return Response(
        content=zip_buffer.getvalue(),
        media_type="application/zip",
        headers={"Content-Disposition": f"attachment; filename={filename}"},
    )


@app.get("/api/export/persona")
async def export_persona_markdown(level: str = "standard"):
    """Render the current user's persona as portable Markdown at the chosen level."""
    if level not in persona_export.LEVELS:
        raise HTTPException(
            status_code=400,
            detail=(
                f"Unknown export level '{level}'. "
                f"Valid levels: {', '.join(persona_export.LEVELS)}"
            ),
        )
    try:
        result = persona_export.build_export(level)
    except persona_export.CredentialLikeTextError as exc:
        return JSONResponse(
            status_code=422,
            content={"error": "credential_like_text", "field": exc.field},
        )
    return {
        "filename": result.filename,
        "level": result.level,
        "text": result.text,
        "chars": result.chars,
        "lines": result.lines,
        "rendered_on": result.rendered_on,
        "empty": result.empty,
    }


@app.get("/api/export/card")
async def export_persona_card(level: str = "standard"):
    """Export the current user's persona as a `mygist-card/v1` JSON Card."""
    if level not in persona_export.LEVELS:
        raise HTTPException(
            status_code=400,
            detail=(
                f"Unknown export level '{level}'. "
                f"Valid levels: {', '.join(persona_export.LEVELS)}"
            ),
        )
    try:
        return persona_export.build_card(level)
    except persona_export.CredentialLikeTextError as exc:
        return JSONResponse(
            status_code=422,
            content={"error": "credential_like_text", "field": exc.field},
        )


@app.get("/api/export/prime")
async def export_persona_prime(budget: int = persona_prime.DEFAULT_BUDGET):
    """Render the current user's bounded always-on Prime card (`MYGIST-PRIME.md`)."""
    try:
        result = persona_prime.build_prime(budget=budget)
    except persona_export.CredentialLikeTextError as exc:
        return JSONResponse(
            status_code=422,
            content={"error": "credential_like_text", "field": exc.field},
        )
    return {
        "filename": persona_prime.PRIME_FILENAME,
        "text": result.text,
        "tokens_estimate": result.tokens_estimate,
        "budget": result.budget,
        "truncated": result.truncated,
        "generated_at": result.generated_at,
        "persona_version": result.persona_version,
    }


def deep_merge(existing: dict, incoming: dict) -> dict:
    """Deep merge two dicts. Arrays are concatenated (with dedup for objects with 'id')."""
    result = existing.copy()
    
    for key, incoming_val in incoming.items():
        if key not in result:
            result[key] = incoming_val
        elif isinstance(result[key], dict) and isinstance(incoming_val, dict):
            result[key] = deep_merge(result[key], incoming_val)
        elif isinstance(result[key], list) and isinstance(incoming_val, list):
            # Merge arrays - dedupe by 'id' if objects have it
            existing_list = result[key]
            existing_ids = {item.get('id') for item in existing_list if isinstance(item, dict) and 'id' in item}
            
            for item in incoming_val:
                if isinstance(item, dict) and 'id' in item:
                    if item['id'] not in existing_ids:
                        existing_list.append(item)
                        existing_ids.add(item['id'])
                elif item not in existing_list:  # Simple values - avoid duplicates
                    existing_list.append(item)
            result[key] = existing_list
        else:
            # Scalar values - incoming overwrites
            result[key] = incoming_val
    
    return result


@app.post("/api/import")
async def import_data(file: UploadFile = File(...), mode: str = "replace"):
    """
    Import the current user's MyGist data from an uploaded zip file.

    mode: "replace" (default) - overwrites each file type
          "merge" - merges with existing data (arrays concatenated, objects merged)
    """
    if mode not in ("replace", "merge"):
        raise HTTPException(status_code=400, detail="Mode must be 'replace' or 'merge'")
    if not file.filename.endswith(".zip"):
        raise HTTPException(status_code=400, detail="File must be a .zip archive")

    zip_data = await file.read()
    try:
        zip_buffer = io.BytesIO(zip_data)
        with zipfile.ZipFile(zip_buffer, "r") as zf:
            # Security check: reject path-traversal names
            for name in zf.namelist():
                if not name.endswith(".json"):
                    continue
                if ".." in name or name.startswith("/"):
                    raise HTTPException(status_code=400, detail=f"Invalid filename: {name}")

            imported_files = []
            for name in zf.namelist():
                if not (name.endswith(".json") and not name.startswith("_")):
                    continue
                file_type = name[:-5]
                if file_type not in VALID_FILES:
                    continue
                incoming_data = json.loads(zf.read(name))
                if mode == "merge":
                    existing_data = persona_store.load(file_type)
                    incoming_data = deep_merge(existing_data, incoming_data)
                persona_store.save(file_type, incoming_data)
                imported_files.append(name)

            return {"status": "success", "mode": mode, "imported_files": imported_files}
    except zipfile.BadZipFile:
        raise HTTPException(status_code=400, detail="Invalid zip file")


# ============================================================================
# Bring-Your-Memory import (MYGIST-16)
# ============================================================================


@app.get("/api/import/prompt")
async def get_import_prompt():
    """Static prompt users copy into ChatGPT/Claude/Gemini to export memories."""
    return {
        "prompt": memory_import.EXPORT_PROMPT_TEXT,
        "instructions": memory_import.EXPORT_PROMPT_INSTRUCTIONS,
    }


def _values_equivalent(incoming: Any, existing: Any) -> bool:
    if isinstance(incoming, str) and isinstance(existing, str):
        return incoming.strip() == existing.strip()
    if isinstance(incoming, list) and isinstance(existing, list):
        if len(incoming) != len(existing):
            return False
        return all(_values_equivalent(a, b) for a, b in zip(incoming, existing))
    if isinstance(incoming, dict) and isinstance(existing, dict):
        keys = (set(incoming) | set(existing)) - integrity_guard.BOOKKEEPING_KEYS
        for k in keys:
            iv = incoming.get(k)
            ev = existing.get(k)
            if iv in (None, "", [], {}) and ev in (None, "", [], {}):
                continue
            if not _values_equivalent(iv, ev):
                return False
        return True
    return incoming == existing


def _dedupe_against_persona(
    candidate: memory_import.ImportCandidate,
) -> tuple[Optional[memory_import.ImportCandidate], bool]:
    """Check one candidate against live `persona_store`.

    Returns `(updated_candidate_or_None, skipped_existing)`.
    When an entry with the same identifier exists and differs, switches
    `action` to `"update"` (when the entity supports update).
    """
    if candidate.kind != "entity" or not candidate.entity:
        return candidate, False

    entity = candidate.entity.lower()
    data = dict(candidate.data or {})
    section = server._section_for_entity(entity)
    if section is None:
        return candidate, False

    blob = persona_store.load(section)
    if not isinstance(blob, dict):
        return candidate, False

    if entity == "basic_info":
        changed = {
            k: v
            for k, v in data.items()
            if not _values_equivalent(v, blob.get(k, ""))
        }
        if not changed:
            return None, True
        return (
            memory_import.ImportCandidate(
                kind="entity",
                action="update",
                entity="basic_info",
                data=changed,
                identifier="",
                rationale=candidate.rationale,
                evidence=candidate.evidence,
            ),
            False,
        )

    if entity == "communication_default":
        existing_cd = (
            blob.get("communication", {}).get("default", {})
            if isinstance(blob.get("communication"), dict)
            else {}
        )
        changed = {
            k: v
            for k, v in data.items()
            if not _values_equivalent(v, existing_cd.get(k, ""))
        }
        if not changed:
            return None, True
        return (
            memory_import.ImportCandidate(
                kind="entity",
                action="update",
                entity="communication_default",
                data=changed,
                identifier="",
                rationale=candidate.rationale,
                evidence=candidate.evidence,
            ),
            False,
        )

    if entity == "sleep":
        day_type = str(data.get("day_type") or "weekday")
        existing_sleep = (
            blob.get("wellness", {}).get("sleep", {}).get(day_type, {})
            if isinstance(blob.get("wellness"), dict)
            else {}
        )
        changed = {"day_type": day_type}
        for k in ("bedtime", "wakeup"):
            if k in data and not _values_equivalent(data[k], existing_sleep.get(k, "")):
                changed[k] = data[k]
        if len(changed) <= 1:
            return None, True
        return (
            memory_import.ImportCandidate(
                kind="entity",
                action="update",
                entity="sleep",
                data=changed,
                identifier=day_type,
                rationale=candidate.rationale,
                evidence=candidate.evidence,
            ),
            False,
        )

    if entity in ("like", "dislike"):
        items = blob.get("likes_dislikes") or []
        item_val = str(data.get("item") or "").strip()
        stance = str(data.get("stance") or entity).strip().lower()
        _, existing = server.find_in_array(items, item_val, "item")
        if existing is not None:
            if (existing.get("stance") or "like").strip().lower() == stance:
                return None, True
            return (
                memory_import.ImportCandidate(
                    kind="entity",
                    action="update",
                    entity=entity,
                    data={"item": item_val, "stance": stance},
                    identifier=item_val,
                    rationale=candidate.rationale,
                    evidence=candidate.evidence,
                ),
                False,
            )
        return candidate, False

    if entity == "learning_entry":
        entries = blob.get("entries") or []
        topic = str(data.get("topic") or "").strip()
        _, existing = server.find_in_array(entries, topic, "topic")
        if existing is not None:
            if all(
                _values_equivalent(v, existing.get(k))
                for k, v in data.items()
                if k not in integrity_guard.BOOKKEEPING_KEYS
            ):
                return None, True
            return (
                memory_import.ImportCandidate(
                    kind="entity",
                    action="update",
                    entity="learning_entry",
                    data=data,
                    identifier=topic,
                    rationale=candidate.rationale,
                    evidence=candidate.evidence,
                ),
                False,
            )
        return candidate, False

    resolved = server._target_for(entity)
    if resolved is None:
        return candidate, False
    _, target = resolved
    cur: Any = blob
    for step in target["path"]:
        if not isinstance(cur, dict):
            cur = None
            break
        cur = cur.get(step)
    if not isinstance(cur, list):
        return candidate, False

    if target["kind"] == "strings":
        ident_val = str(data.get(target["identifier"]) or "").strip()
        if ident_val and any(
            isinstance(x, str) and x.strip().lower() == ident_val.lower() for x in cur
        ):
            return None, True
        return candidate, False

    if target["kind"] == "rows" and target["identifier"]:
        ident_key = target["identifier"]
        ident_val = str(
            data.get(ident_key) or data.get(target["param"]) or candidate.identifier or ""
        ).strip()
        _, existing = server.find_in_array(cur, ident_val, ident_key)
        if existing is not None:
            def _existing_val(key: str) -> Any:
                if key == target["param"] and key not in existing and ident_key in existing:
                    return existing.get(ident_key)
                return existing.get(key)

            all_match = all(
                _values_equivalent(v, _existing_val(k))
                for k, v in data.items()
                if k not in integrity_guard.BOOKKEEPING_KEYS
                and not (v in (None, "", [], {}) and _existing_val(k) in (None, "", [], {}))
            )
            if all_match:
                return None, True
            actions = server.ENTITY_SCHEMA.get(section, {}).get(entity, {}).get("actions", [])
            if "update" in actions:
                return (
                    memory_import.ImportCandidate(
                        kind="entity",
                        action="update",
                        entity=entity,
                        data=data,
                        identifier=ident_val,
                        rationale=candidate.rationale,
                        evidence=candidate.evidence,
                    ),
                    False,
                )
    return candidate, False


@app.post("/api/import/memory")
async def import_memory(request: Request):
    """Bring-Your-Memory import into Review (`persona_proposals`).

    Accepts `application/json` or `multipart/form-data`. Parses strictly in
    memory, runs Memory Integrity Guard on every candidate, enforces the
    100-proposal per-import cap, and discards raw input immediately.
    """
    content_length = request.headers.get("content-length")
    if content_length:
        try:
            if int(content_length) > memory_import.MAX_BODY_BYTES + 65_536:
                return JSONResponse(
                    status_code=400,
                    content={
                        "error": "payload_too_large",
                        "detail": "Import payload exceeds the 2 MB limit.",
                    },
                )
        except ValueError:
            pass

    content_type = (request.headers.get("content-type") or "").lower()
    raw_input: bytes | str = ""
    filename: Optional[str] = None
    source = "other"
    fmt = "auto"
    auto_classify = False

    if "multipart/form-data" in content_type:
        form = await request.form()
        upload = form.get("file")
        if upload is None or not hasattr(upload, "read"):
            return JSONResponse(
                status_code=400,
                content={"error": "missing_file", "detail": "Upload file is required."},
            )
        filename = getattr(upload, "filename", None) or ""
        lower_name = filename.lower()
        if not lower_name.endswith((".md", ".txt", ".json", ".zip")):
            return JSONResponse(
                status_code=400,
                content={
                    "error": "unsupported_file_type",
                    "detail": "Supported file types are .md, .txt, .json, and .zip.",
                },
            )
        raw_input = await upload.read(memory_import.MAX_BODY_BYTES + 1)
        if len(raw_input) > memory_import.MAX_BODY_BYTES:
            return JSONResponse(
                status_code=400,
                content={
                    "error": "payload_too_large",
                    "detail": "Uploaded file exceeds the 2 MB limit.",
                },
            )
        source = str(form.get("source") or "other").strip().lower()
        fmt = str(form.get("format") or "auto").strip().lower()
        auto_classify = str(form.get("auto_classify") or "").strip().lower() in (
            "1",
            "true",
            "yes",
            "on",
        )
    else:
        raw_body = await request.body()
        if len(raw_body) > memory_import.MAX_BODY_BYTES:
            return JSONResponse(
                status_code=400,
                content={
                    "error": "payload_too_large",
                    "detail": "Import body exceeds the 2 MB limit.",
                },
            )
        try:
            payload = json.loads(raw_body)
        except json.JSONDecodeError:
            return JSONResponse(
                status_code=400,
                content={"error": "invalid_json", "detail": "Request body must be valid JSON."},
            )
        if not isinstance(payload, dict):
            return JSONResponse(
                status_code=400,
                content={"error": "invalid_payload", "detail": "Request body must be a JSON object."},
            )
        raw_input = str(payload.get("text") or "")
        source = str(payload.get("source") or "other").strip().lower()
        fmt = str(payload.get("format") or "auto").strip().lower()
        auto_classify = bool(payload.get("auto_classify", False))
        filename = payload.get("filename")

    if source not in memory_import.VALID_SOURCES:
        return JSONResponse(
            status_code=400,
            content={
                "error": "invalid_source",
                "detail": f"source must be one of: {', '.join(sorted(memory_import.VALID_SOURCES))}",
            },
        )

    source_label = memory_import.source_display_label(source)
    try:
        parsed = memory_import.parse_import(
            raw_input,
            filename=filename,
            format=fmt,
            source_label=source_label,
        )
    except memory_import.ImportValidationError as exc:
        return JSONResponse(
            status_code=400,
            content={"error": exc.code, "detail": exc.message},
        )
    finally:
        # Never keep raw input buffers around beyond parsing.
        raw_input = ""

    candidates: list[memory_import.ImportCandidate] = list(parsed.candidates)
    if auto_classify and routing.enabled() and candidates:
        candidates = await memory_import.classify_candidates(
            candidates, _promotable_packs(), enabled=True
        )

    batch_id = str(uuid.uuid4())
    proposed_by = f"import:{source}"
    counts = {
        "pending": 0,
        "quarantined": 0,
        "duplicate_pending": 0,
        "previously_rejected": 0,
        "skipped_existing": 0,
        "truncated": 0,
    }
    batch_flags: list[dict[str, str]] = []

    for cand in candidates:
        deduped, skipped = _dedupe_against_persona(cand)
        if skipped or deduped is None:
            counts["skipped_existing"] += 1
            continue

        persisted = counts["pending"] + counts["quarantined"]
        if persisted >= memory_import.MAX_IMPORT_ITEMS:
            counts["truncated"] += 1
            continue

        if deduped.kind == "entity":
            raw_prop = {
                "kind": "entity",
                "action": deduped.action,
                "entity": deduped.entity,
                "data": deduped.data or {},
                "rationale": deduped.rationale,
                "evidence": deduped.evidence,
            }
            kwargs, err = server._validate_proposal(raw_prop)
            if err or not kwargs:
                # Fall back to a note rather than silently dropping a valid claim.
                fallback_text = (
                    deduped.identifier
                    or str((deduped.data or {}).get("name") or (deduped.data or {}).get("title") or "")
                ).strip()
                if not fallback_text:
                    continue
                kwargs = {
                    "note": fallback_text,
                    "section_hint": server._section_for_entity(str(deduped.entity or "")),
                    "rationale": deduped.rationale,
                    "evidence": deduped.evidence,
                    "confidence": None,
                }
                kind = "note"
            else:
                kind = "entity"
        else:
            kind = "note"
            kwargs = {
                "note": deduped.text,
                "section_hint": deduped.section_hint,
                "rationale": deduped.rationale,
                "evidence": deduped.evidence,
                "confidence": None,
            }

        scan = integrity_guard.scan_payload(
            data=kwargs.get("data"),
            note=kwargs.get("note"),
            rationale=kwargs.get("rationale"),
            evidence=kwargs.get("evidence"),
            entity=kwargs.get("entity"),
            origin="imported",
        )
        is_quarantined = scan.verdict != "clean"
        flag_dicts = scan.flags_as_dicts() if is_quarantined else []

        outcome = proposals_store.create(
            kind,
            client=proposed_by,
            origin="imported",
            trust_level="quarantined" if is_quarantined else "untrusted",
            integrity_flags=flag_dicts,
            status="quarantined" if is_quarantined else "pending",
            batch_id=batch_id,
            **kwargs,
        )
        res = outcome["result"]
        if res == "stored":
            counts["pending"] += 1
        elif res == "quarantined":
            counts["quarantined"] += 1
            batch_flags.extend(flag_dicts)
            integrity_guard.record_audit_event(
                "proposal_quarantined",
                "import_memory",
                target_id=outcome["id"],
                flags=scan.flags,
                actor=proposed_by,
            )
        elif res in ("duplicate_pending", "duplicate_quarantined"):
            counts["duplicate_pending"] += 1
        elif res == "previously_rejected":
            counts["previously_rejected"] += 1

    integrity_guard.record_audit_event(
        "import_completed",
        "import_memory",
        target_id=batch_id,
        flags=batch_flags,
        actor=proposed_by,
    )

    return {
        "batch_id": batch_id,
        "source": source,
        "format": parsed.format,
        "counts": counts,
    }


# ============================================================================
# The review queue: what agents proposed and the user has not resolved yet
# ============================================================================


class ResolveRequest(BaseModel):
    """Optional overrides supplied when resolving a proposal.

    `data` lets the user correct an entity proposal before approving it --
    agents get details slightly wrong often enough that edit-then-approve is
    the difference between a usable queue and an abandoned one.
    `entity` names the destination when promoting a note.
    `acknowledge_flags` confirms the user reviewed non-secret Memory Integrity
    Guard warnings before releasing a quarantined proposal.
    """
    data: Optional[Dict[str, Any]] = None
    entity: Optional[str] = None
    acknowledge_flags: bool = False
    # Curator findings (MYGIST-33): apply a reviewed preview action instead of
    # creating a new note-derived entity.
    mode: Optional[str] = None
    entity_id: Optional[str] = None
    secondary_entity_id: Optional[str] = None


def _can_release_quarantine(request: Request) -> bool:
    """Whether this HTTP caller may release a quarantined proposal.

    When Better Auth is enabled (`jwt_auth.is_enabled()`), releasing quarantine
    requires an authenticated browser session JWT (`credential_kind == "session"`),
    blocking opaque machine tokens and OAuth credentials. On bare detached
    self-hosted instances without Better Auth (where the SPA itself uses an
    opaque `persona:write` token), `/api/proposals/{id}/approve` and `/promote`
    may release with explicit `acknowledge_flags=True` while MCP
    `review_proposals` stays completely blocked.
    """
    kind = getattr(request.state, "credential_kind", None)
    if kind == "oauth":
        return False
    if jwt_auth.is_enabled():
        return kind == "session"
    return True


@app.get("/api/proposals")
async def list_proposals(
    kind: Optional[str] = None,
    status: str = "pending",
    batch_id: Optional[str] = None,
):
    """Pending or quarantined proposals.

    Defaults to `status="pending"` (quarantined rows never appear unless
    explicitly requested). Listing pending rows marks them seen, which is what
    protects a row from eviction.
    """
    if status not in ("pending", "quarantined"):
        raise HTTPException(status_code=400, detail="status must be 'pending' or 'quarantined'")
    if batch_id is not None:
        try:
            uuid.UUID(batch_id)
        except (ValueError, AttributeError, TypeError):
            raise HTTPException(status_code=400, detail="invalid batch_id")
    if status == "quarantined":
        if kind is not None and kind not in ("entity", "note"):
            raise HTTPException(status_code=400, detail="kind must be 'entity' or 'note'")
        return {"proposals": proposals_store.list_quarantined(kind=kind, batch_id=batch_id)}

    effective_kind = kind if kind is not None else "entity"
    if effective_kind not in ("entity", "note"):
        raise HTTPException(status_code=400, detail="kind must be 'entity' or 'note'")
    return {"proposals": proposals_store.list_pending(effective_kind, batch_id=batch_id)}


@app.get("/api/integrity/audit")
async def integrity_audit(limit: int = 50):
    """Newest-first Memory Integrity Guard audit events for the current user.

    Never exposed over MCP. Stores only rule/field metadata -- never raw
    secrets or proposal prose.
    """
    return {"events": integrity_guard.list_audit_events(limit=limit)}


@app.get("/api/sweep")
async def sweep_status():
    """When the unattended sweep last ran, and what it found.

    A background process with no surface is one nobody can tell has silently
    stopped -- and this one's failure mode looks exactly like a persona with
    nothing wrong with it. `null` means it has never run here.
    """
    return {"last_sweep": settings_store.get_settings().get("last_sweep")}


class CuratorRunRequest(BaseModel):
    dry_run: bool = False
    cap: int = curator.PER_RUN_CAP


@app.post("/api/curator/run")
async def run_curator(body: CuratorRunRequest = Body(default_factory=CuratorRunRequest)):
    """Run deterministic Curator synchronously for the authenticated user (REST-only)."""
    result = curator.run_for_user(
        db.current_user_id.get(),
        trigger="manual",
        dry_run=body.dry_run,
        cap=body.cap,
        client=curator.CURATOR_CLIENT,
    )
    out = {
        "run_id": result["run_id"],
        "trigger": result["trigger"],
        "mode": result["mode"],
        "found": result["found"],
        "filed": result["filed"],
        "already_open": result["already_open"],
        "dismissed": result["dismissed"],
        "suppressed": result["suppressed"],
        "over_cap": result["over_cap"],
        "checks_summary": result["checks_summary"],
    }
    if body.dry_run:
        out["findings"] = result.get("findings", [])
    return out


@app.get("/api/curator/runs")
async def list_curator_runs(limit: int = 20):
    """Newest-first Curator run history for the authenticated user."""
    return {"runs": curator.list_runs(db.current_user_id.get(), limit=limit)}


@app.get("/api/health-digest")
async def get_health_digest():
    """Read-only Persona Health digest for the authenticated user."""
    return curator.health_digest(db.current_user_id.get())


@app.get("/api/search")
async def search_persona(q: str = "", limit: int = 5):
    """What the app's search dialog cannot find itself.

    The dialog word-searches the sections it has loaded, and loads a section
    only when it is opened, so this covers the rest: keyword hits always
    (`match: "words"`), and hits by meaning alone where embeddings are
    configured (`match: "meaning"`). Sections the user turned off are skipped,
    as search_context skips them.
    """
    if len(q.strip()) < 2:
        return {"results": []}
    import search_index
    out = search_index.search(
        db.current_user_id.get(), q.strip(), None, max(1, min(limit, 20)),
        exclude_sections=list(settings_store.get_disabled_sections()),
    )
    return {"results": [
        {"entity_id": r["entity_id"], "section": r["section"], "title": r["title"],
         "snippet": server._clean_snippet(r["snippet"], r["title"]),
         "match": "words" if r.get("fts_hit") else "meaning"}
        for r in out["results"]
    ]}


class BatchUndoRequest(BaseModel):
    force: bool = False


class EntityRevertRequest(BaseModel):
    state: str = "after"


@app.get("/api/history/batches")
async def list_history_batches(limit: int = 20):
    """Newest-first applied proposal batches for the authenticated user (REST-only)."""
    return {"batches": persona_store.list_batches(limit=limit)}


@app.post("/api/history/batches/{batch_id}/undo")
async def undo_history_batch(
    batch_id: str,
    request: Request,
    body: BatchUndoRequest = Body(default_factory=BatchUndoRequest),
):
    """Conflict-safe batch undo for applied import or Curator batches (REST-only)."""
    if not _can_release_quarantine(request):
        raise HTTPException(
            status_code=403,
            detail="sign in to MyGist in a browser to undo history batches",
        )
    bid = _validate_batch_uuid(batch_id)
    result = persona_store.undo_batch(bid, force=body.force)
    if result is None:
        raise HTTPException(status_code=404, detail="batch not found")
    if result.get("conflict"):
        return JSONResponse(
            status_code=409,
            content={
                "error": "subsequent_edits_conflict",
                "conflicts": result["conflicts"],
            },
        )
    return result


@app.get("/api/history/entity/{entity_id}/as-of")
async def entity_history_as_of(entity_id: str, at: Optional[str] = None):
    """Point-in-time entity lookup as of an ISO-8601 timestamp (REST-only)."""
    if not at:
        raise HTTPException(status_code=400, detail="at query parameter is required")
    try:
        parsed = persona_store.parse_as_of(at)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    normalized_iso = persona_store.format_as_of(parsed)
    found = persona_store.entity_as_of(entity_id, parsed)
    if found is None:
        raise HTTPException(
            status_code=404,
            detail=f"Entity did not exist at {normalized_iso} (or predates revision tracking)",
        )
    return {
        **found,
        "as_of": normalized_iso,
    }


@app.get("/api/history/entity/{entity_id}")
async def entity_history_timeline(entity_id: str, limit: int = 50):
    """Newest-first per-entity revision timeline (REST-only)."""
    return {
        "entity_id": entity_id,
        "revisions": persona_store.entity_history(entity_id, limit=limit),
    }


@app.post("/api/history/entity/{entity_id}/revert/{revision_id}")
async def revert_entity_history(
    entity_id: str,
    revision_id: int,
    request: Request,
    body: EntityRevertRequest = Body(default_factory=EntityRevertRequest),
):
    """Restore a single entity to its state before or after `revision_id` (REST-only)."""
    if not _can_release_quarantine(request):
        raise HTTPException(
            status_code=403,
            detail="sign in to MyGist in a browser to revert entity history",
        )
    try:
        result = persona_store.revert_entity(entity_id, revision_id, state=body.state)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    if result is None:
        raise HTTPException(status_code=404, detail="revision not found")
    return result


@app.get("/api/history/{file_type}")
async def list_history(file_type: str):
    """Previous versions of one section, newest first.

    Deliberately REST-only, with no MCP tool alongside it: an agent that can
    revert can undo a rejection, and "anything you reject is never raised again"
    is a guarantee this product makes. History is a user affordance.
    """
    if file_type not in VALID_FILES:
        raise HTTPException(status_code=404, detail=f"{file_type} not found")
    return {"history": persona_store.history(file_type)}


@app.get("/api/history/{file_type}/{history_id}")
async def history_version(file_type: str, history_id: int):
    """One previous version and the section as it is now, so the app can show
    what restoring would change before it does. REST-only, like the list."""
    if file_type not in VALID_FILES:
        raise HTTPException(status_code=404, detail=f"{file_type} not found")
    found = persona_store.version(file_type, history_id)
    if found is None:
        raise HTTPException(status_code=404, detail="no such version")
    return found


@app.post("/api/history/{file_type}/revert/{history_id}")
async def revert_history(file_type: str, history_id: int):
    """Restore one section to a previous version.

    Itself reversible: the revert goes through persona_store.save(), so the
    version it replaces is snapshotted like any other write.
    """
    if file_type not in VALID_FILES:
        raise HTTPException(status_code=404, detail=f"{file_type} not found")
    if not persona_store.revert(file_type, history_id):
        raise HTTPException(status_code=404, detail="no such version")
    return {"status": "reverted", "section": file_type}


@app.get("/api/provenance/{file_type}")
async def section_provenance(file_type: str):
    """Where each entry of one section came from, how old it is, and whether
    it has gone stale. Kept apart from /api/files so none of it can round-trip
    through the editor's save and be written back as persona data."""
    if file_type not in VALID_FILES:
        raise HTTPException(status_code=404, detail=f"{file_type} not found")
    return persona_store.provenance(file_type)


@app.get("/api/stale")
async def stale_entries():
    """Stale entries from every section that declares a window, oldest first."""
    return {"stale": persona_store.stale_entries()}


@app.post("/api/provenance/{entity_id}/keep")
async def keep_entry(entity_id: str):
    """The reader looked and it stands: restart the entry's stale window
    without changing it. For the assistants' `stale` flag too."""
    if not persona_store.keep(entity_id):
        raise HTTPException(status_code=404, detail="no such entry")
    return {"status": "kept"}


@app.get("/api/proposals/for/{entity_id}")
async def proposals_for_entity(entity_id: str):
    """Why is this in my persona?

    The resolved proposals that produced one entity, with the client that
    proposed it, its reasoning, and the user's own words as evidence. Answerable
    only because approve and promote now record the entity id rather than the
    entity type.
    """
    return {"proposals": proposals_store.for_entity(entity_id)}


@app.get("/api/proposals/count")
async def count_proposals():
    """How many proposals are waiting. Drives the sidebar dot, so it is polled
    from every tab -- and unlike listing, it does not mark anything seen."""
    return proposals_store.pending_counts()


class BatchApproveRequest(BaseModel):
    section: Optional[str] = None
    proposal_ids: Optional[list[str]] = None


class BatchRejectRequest(BaseModel):
    include_quarantined: bool = False


def _validate_batch_uuid(batch_id: str) -> str:
    try:
        return str(uuid.UUID(batch_id))
    except (ValueError, AttributeError, TypeError):
        raise HTTPException(status_code=400, detail="invalid batch_id")


@app.get("/api/proposals/batches")
async def list_proposal_batches():
    """Open proposal batches grouped by `batch_id`."""
    return {"batches": proposals_store.list_batches()}


@app.post("/api/proposals/batches/{batch_id}/approve")
async def approve_proposal_batch(
    batch_id: str,
    body: Optional[BatchApproveRequest] = None,
):
    """Approve clean `pending` entity proposals in a batch.

    Strictly skips `quarantined` proposals and `note` proposals.
    """
    bid = _validate_batch_uuid(batch_id)
    rows = proposals_store.list_batch_proposals(bid)
    quarantined = [r for r in rows if r["status"] == "quarantined"]
    id_filter = set(body.proposal_ids) if body and body.proposal_ids is not None else None
    section_filter = body.section if body and body.section else None

    approved: list[dict[str, Any]] = []
    failed: list[dict[str, Any]] = []
    for row in rows:
        if row["status"] != "pending" or row["kind"] != "entity":
            continue
        if id_filter is not None and row["id"] not in id_filter:
            continue
        if section_filter is not None and server._section_for_entity(row["entity"]) != section_filter:
            continue
        try:
            res = proposal_resolution.approve_entity_proposal(
                row,
                acknowledge_flags=False,
                allow_quarantine_release=False,
                audit_source="review_ui",
            )
            approved.append({
                "id": row["id"],
                "entity": row["entity"],
                "section": res["section"],
            })
        except integrity_guard.SecretDetectedError:
            failed.append({"id": row["id"], "reason": "secret_must_be_removed"})
        except integrity_guard.IntegrityError:
            failed.append({"id": row["id"], "reason": "quarantine_requires_review"})
        except ValueError as exc:
            failed.append({"id": row["id"], "reason": str(exc)})

    return {
        "approved": approved,
        "failed": failed,
        "skipped_quarantined": len(quarantined),
    }


@app.post("/api/proposals/batches/{batch_id}/reject")
async def reject_proposal_batch(
    batch_id: str,
    body: Optional[BatchRejectRequest] = None,
):
    """Reject proposals in a batch (tombstoning fingerprints)."""
    bid = _validate_batch_uuid(batch_id)
    include_quarantined = bool(body.include_quarantined) if body else False
    rows = proposals_store.list_batch_proposals(bid)
    rejected = 0
    for row in rows:
        if row["status"] == "quarantined" and not include_quarantined:
            continue
        if proposal_resolution.reject_proposal(
            row["id"],
            allow_quarantined=include_quarantined,
            audit_source="review_ui",
        ):
            rejected += 1
    return {"status": "rejected", "rejected": rejected, "batch_id": bid}


def _load_pending(proposal_id: str) -> dict:
    try:
        proposal = proposals_store.get(proposal_id)
    except Exception:  # malformed uuid, etc -- indistinguishable from absent
        proposal = None
    if proposal is None or proposal["status"] != "pending":
        raise HTTPException(status_code=404, detail="proposal not found")
    return proposal


def _load_resolvable(proposal_id: str) -> dict:
    """Load a pending or quarantined proposal for explicit web approval/promotion."""
    try:
        proposal = proposals_store.get(proposal_id)
    except Exception:
        proposal = None
    if proposal is None or proposal["status"] not in ("pending", "quarantined"):
        raise HTTPException(status_code=404, detail="proposal not found")
    return proposal


@app.post("/api/proposals/{proposal_id}/approve")
async def approve_proposal(
    proposal_id: str,
    request: Request,
    body: Optional[ResolveRequest] = None,
):
    """Approve an entity proposal, writing it through the same path
    persona_modify uses so every existing validation and advisory applies."""
    proposal = _load_resolvable(proposal_id)
    try:
        return proposal_resolution.approve_entity_proposal(
            proposal,
            override_data=body.data if body else None,
            acknowledge_flags=bool(body.acknowledge_flags) if body else False,
            allow_quarantine_release=_can_release_quarantine(request),
            audit_source="review_ui",
        )
    except integrity_guard.SecretDetectedError as exc:
        return JSONResponse(
            status_code=422,
            content={"error": "secret_must_be_removed", "flags": exc.flags_as_dicts()},
        )
    except integrity_guard.QuarantineRequiresSessionError as exc:
        raise HTTPException(status_code=403, detail=str(exc))
    except integrity_guard.QuarantineRequiresAckError as exc:
        return JSONResponse(
            status_code=409,
            content={
                "error": "quarantine_requires_acknowledgement",
                "flags": exc.flags_as_dicts(),
            },
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.post("/api/proposals/{proposal_id}/reject")
async def reject_proposal(proposal_id: str):
    """Reject it (pending or quarantined). The row becomes a tombstone so no
    agent raises it again."""
    if not proposal_resolution.reject_proposal(
        proposal_id, allow_quarantined=True, audit_source="review_ui"
    ):
        raise HTTPException(status_code=404, detail="proposal not found")
    # Nothing changed, so there is nothing for the UI to link to.
    return {"status": "rejected", "section": None}


@app.get("/api/proposals/{proposal_id}/curator-preview")
async def curator_preview(
    proposal_id: str,
    primary_entity_id: Optional[str] = None,
):
    """Read-only, zero-egress editable preview for a Curator finding."""
    proposal = _load_resolvable(proposal_id)
    if proposal.get("origin") != "curator":
        raise HTTPException(
            status_code=400, detail="only curator findings have a curator preview"
        )
    try:
        return curator_promote.build_preview(
            proposal, primary_entity_id=primary_entity_id
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.post("/api/proposals/{proposal_id}/promote")
async def promote_proposal(
    proposal_id: str,
    body: ResolveRequest,
    request: Request,
):
    """Turn a note into typed data.

    Provenance is recorded on the ledger row regardless -- `promoted_to` says
    what the note became, and the row keeps the evidence and the client that
    proposed it. The agent-observation tag is applied on top wherever the
    target entity declares a `tags` field, which today is four of them.
    Curator findings use the structured preview actions and never take the
    generic add path.
    """
    proposal = _load_resolvable(proposal_id)
    if proposal["kind"] != "note":
        raise HTTPException(status_code=400, detail="only notes are promoted")
    origin = proposal.get("origin") or "agent_proposed"
    if origin == "curator":
        if not body.mode:
            raise HTTPException(
                status_code=400,
                detail="curator findings must be promoted via curator preview actions",
            )
        try:
            return curator_promote.apply_promotion(
                proposal,
                body,
                allow_quarantine_release=_can_release_quarantine(request),
            )
        except integrity_guard.SecretDetectedError as exc:
            return JSONResponse(
                status_code=422,
                content={
                    "error": "secret_must_be_removed",
                    "flags": exc.flags_as_dicts(),
                },
            )
        except integrity_guard.QuarantineRequiresSessionError as exc:
            raise HTTPException(status_code=403, detail=str(exc))
        except integrity_guard.QuarantineRequiresAckError as exc:
            return JSONResponse(
                status_code=409,
                content={
                    "error": "quarantine_requires_acknowledgement",
                    "flags": exc.flags_as_dicts(),
                },
            )
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc))
    if not body.entity or not body.data:
        raise HTTPException(status_code=400, detail="entity and data are required")

    entity = body.entity.lower()
    data = dict(body.data)
    was_quarantined = proposal["status"] == "quarantined"

    scan = integrity_guard.scan_payload(
        data=data, entity=entity, origin=origin
    )
    if scan.has_secret:
        return JSONResponse(
            status_code=422,
            content={"error": "secret_must_be_removed", "flags": scan.flags_as_dicts()},
        )
    if was_quarantined or scan.verdict != "clean":
        effective_flags = (
            proposal.get("integrity_flags") or scan.flags_as_dicts()
            if was_quarantined
            else scan.flags_as_dicts()
        )
        if not _can_release_quarantine(request):
            raise HTTPException(
                status_code=403,
                detail="sign in to MyGist in a browser to release a quarantined proposal",
            )
        if not body.acknowledge_flags:
            return JSONResponse(
                status_code=409,
                content={
                    "error": "quarantine_requires_acknowledgement",
                    "flags": effective_flags,
                },
            )

    section = server._section_for_entity(entity)
    spec = server.ENTITY_SCHEMA.get(section, {}).get(entity, {}) if section else {}
    if "tags" in set(spec.get("required", [])) | set(spec.get("optional", [])):
        tags = list(data.get("tags") or [])
        if "agent-observation" not in tags:
            tags.append("agent-observation")
        data["tags"] = tags

    result = proposal_resolution.as_review(proposal, server.execute_modify, "add", entity, data)
    if result.startswith("❌"):
        raise HTTPException(status_code=400, detail=result)

    # Prefer the assigned id over the entity type: `project_c140959c` makes the
    # ledger reversible, where `project` only says what kind of thing it became.
    allowed = ("pending", "quarantined") if was_quarantined else ("pending",)
    proposals_store.resolve(
        proposal_id,
        "promoted",
        promoted_to=proposal_resolution.written_entity_id() or entity,
        allowed_statuses=allowed,
    )
    if was_quarantined:
        integrity_guard.record_audit_event(
            "proposal_released",
            "review_ui",
            target_id=str(proposal["id"]),
            flags=proposal.get("integrity_flags") or scan.flags_as_dicts(),
            actor="user",
        )
    return {"status": "promoted", "result": result, "section": section}


def _promotable_packs() -> list[dict]:
    """The reader's enabled sections, with what each can take from a sentence."""
    enabled = settings_store.enabled_sections()
    return [
        {"key": key, "title": meta["title"], "promotable": meta["promotable"]}
        for key, meta in sections.PACK_META.items()
        if key in enabled
    ]


def _promotable(packs: list[dict], section: str, entity: str) -> Optional[dict]:
    pack = next((p for p in packs if p["key"] == section), None)
    return next((t for t in (pack or {}).get("promotable", []) if t["entity"] == entity), None)


@app.post("/api/proposals/{proposal_id}/suggest")
async def suggest_destination(proposal_id: str):
    """Where a pending observation might belong, for the Promote dialog.

    Asks Jev when the instance has TYPESAFE_API_KEY (routing.py), over the
    types the reader's enabled sections offer. `enabled: false` without one,
    and no suggestions when Jev fails: the dialog then works as it did. A POST
    because it sends the observation to a third party, which no prefetch or
    cache should do on the reader's behalf.

    When Jev is sure, the answer carries `fill` too, the chosen type's fields
    filled from the observation, so the dialog opens ready in one round trip.
    """
    proposal = _load_pending(proposal_id)
    if proposal["kind"] != "note":
        raise HTTPException(status_code=400, detail="only notes are promoted")
    packs = _promotable_packs()
    result = await routing.suggest(proposal, packs)
    if result["confident"]:
        first = result["suggestions"][0]
        target = _promotable(packs, first["section"], first["entity"])
        if target:
            result["fill"] = await filling.fill(proposal, target)
    return result


class FillRequest(BaseModel):
    section: str
    entity: str


@app.post("/api/proposals/{proposal_id}/fill")
async def fill_proposal_fields(proposal_id: str, body: FillRequest):
    """A type's fields, filled from what a pending proposal says (filling.py).

    An observation is read from its note and quote, for Promote. A suggested
    new entry is read from the value in its name field -- an assistant that
    put a whole sentence there -- and its quote, for Edit before approving,
    which only ever offers the result. Only an addition: an update's name is
    how it finds the entry it changes, so it is not the reader's to split.
    """
    proposal = _load_pending(proposal_id)
    target = _promotable(_promotable_packs(), body.section, body.entity)
    if target is None:
        raise HTTPException(status_code=400, detail="not a type this can fill")
    if proposal["kind"] == "note":
        observation = proposal
    elif proposal.get("action") == "add" and proposal.get("entity") == body.entity:
        identifier = next(f["key"] for f in target["fields"] if f["identifier"])
        observation = {
            "note": str((proposal.get("data") or {}).get(identifier) or ""),
            "rationale": proposal.get("rationale"),
            "evidence": proposal.get("evidence"),
        }
    else:
        raise HTTPException(status_code=400, detail="only observations and additions are filled")
    return await filling.fill(observation, target)


# ============================================================================
# Static assets: the SPA, and the docs site once Phase 2 lands
# ============================================================================
# The root Dockerfile builds frontend/ and copies the result to backend/static
# (and docs-site/ to backend/static/docs). Neither exists in a plain source
# checkout, so every route here is conditional and backend-only development is
# unaffected. STATIC_DIR is defined above, where the CSP scans it for inline
# script hashes.


class ImmutableStaticFiles(StaticFiles):
    """StaticFiles that adds a one-year immutable cache header.

    Only ever mounted at /assets, whose filenames Vite content-hashes -- a
    new build produces new names, so a cached file can never go stale.
    index.html must never be served this way: it *names* the hashed files.
    """

    def file_response(self, *args, **kwargs) -> Response:
        response = super().file_response(*args, **kwargs)
        response.headers["Cache-Control"] = "public, max-age=31536000, immutable"
        return response


def register_static_routes(app: FastAPI, static_dir: Path) -> bool:
    """Register the SPA and docs routes. Returns whether anything mounted.

    MUST be called before the MCP app is mounted at "/" below: FastAPI
    matches routes in registration order and a mount at "/" matches
    everything. The SPA has no client-side router, so only these concrete
    paths are needed -- no catch-all -- which is what lets the two coexist.
    """
    if not static_dir.is_dir():
        return False

    assets_dir = static_dir / "assets"
    if assets_dir.is_dir():
        app.mount("/assets", ImmutableStaticFiles(directory=assets_dir), name="assets")

    docs_dir = static_dir / "docs"
    if docs_dir.is_dir():
        # A mount at "/docs" serves everything UNDER /docs/ but does not match
        # the bare "/docs" itself -- that fell through to the MCP mount at "/"
        # and 404'd. StaticFiles issues its own 307 for sub-directories
        # ("/docs/use" -> "/docs/use/"), which is what made the gap easy to
        # miss: only the mount root was affected, and only without the slash.
        #
        # Every human-typed link is the bare form, and so is every link in the
        # README and the docs themselves, so this is the common case rather
        # than an edge one. Registered BEFORE the mount because FastAPI matches
        # in registration order.
        @app.get("/docs", include_in_schema=False)
        async def docs_index_redirect() -> Response:
            return RedirectResponse("/docs/", status_code=308)

        app.mount("/docs", StaticFiles(directory=docs_dir, html=True), name="docs")

    # One shell, two pages: the landing page at "/" and the app under "/app".
    # main.jsx picks which to render from the path, so every one of these
    # serves the same index.html. Named routes, deliberately not a catch-all:
    # the MCP app is mounted at "/" and matches everything, so a fallback would
    # need a hand-maintained exclusion list for /mcp, /api, /auth, /docs and
    # /.well-known. The app itself stays on the hash router under /app.
    #
    # /app/sign-in and /app/consent are OAuth surface: Better Auth's loginPage
    # and consentPage (auth/src/oauth.js), real paths because it appends query
    # parameters to them.
    @app.get("/", include_in_schema=False)
    @app.get("/app/", include_in_schema=False)
    @app.get("/app/sign-in", include_in_schema=False)
    @app.get("/app/consent", include_in_schema=False)
    async def spa_index() -> Response:
        # The shell must not be cached: it names the hashed asset files.
        return FileResponse(
            static_dir / "index.html", headers={"Cache-Control": "no-cache"}
        )

    # /app/ is the canonical address, so hash routes read /app/#/profile. A
    # bare /app is sent there; the browser carries any #fragment across the
    # redirect itself.
    @app.get("/app", include_in_schema=False)
    async def spa_app_slash(request: Request) -> Response:
        query = f"?{request.url.query}" if request.url.query else ""
        return RedirectResponse(f"/app/{query}", status_code=308)

    # Where the OAuth screens lived before the app moved under /app. An
    # authorize flow already in flight, or a client that cached the old URL,
    # still lands -- 308 with the query intact, because the query IS the flow.
    @app.get("/sign-in", include_in_schema=False)
    @app.get("/consent", include_in_schema=False)
    async def spa_oauth_moved(request: Request) -> Response:
        query = f"?{request.url.query}" if request.url.query else ""
        return RedirectResponse(f"/app{request.url.path}{query}", status_code=308)

    # Marketing-page artwork: the gradient edge strip and hero field.
    #
    # A mount rather than a route per file, unlike favicon.svg and logo.svg
    # below. Those two are a closed set; this is a directory that grows, and
    # the per-file alternative means remembering to add a route every time
    # something is added to it -- which is exactly how the first four of these
    # came to 404 in a built image while working perfectly under `vite dev`,
    # whose dev server serves the whole of public/ and so hides the problem.
    #
    # Plain StaticFiles, not ImmutableStaticFiles: these filenames are stable
    # rather than content-hashed, so immutable caching would pin a gradient
    # that had since been regenerated. ETag revalidation is the right trade.
    landing_dir = static_dir / "landing"
    if landing_dir.is_dir():
        app.mount("/landing", StaticFiles(directory=landing_dir), name="landing")

    @app.get("/favicon.svg", include_in_schema=False)
    async def favicon() -> Response:
        return FileResponse(static_dir / "favicon.svg")

    @app.get("/logo.svg", include_in_schema=False)
    async def logo() -> Response:
        return FileResponse(static_dir / "logo.svg")

    return True


STATIC_MOUNTED = register_static_routes(app, STATIC_DIR)

# /auth/* -> the Better Auth service, when one is configured. Registered here
# for the same reason the static routes are: the MCP app is mounted at "/"
# below and matches everything, so anything needing its own path must be
# registered before it. This is the trap that made a bare /docs 404 while
# /docs/ worked.
AUTH_PROXIED = auth_proxy.register(app)

# OAuth discovery, for MCP clients. Registered here for the same reason as the
# static and auth routes: the MCP app is mounted at "/" below and matches
# everything, so anything needing its own path must come first.
import oauth_metadata  # noqa: E402

OAUTH_METADATA_MOUNTED = oauth_metadata.register(app)


# ============================================================================
# Mount MCP app
# ============================================================================
# Mounted at root (not "/mcp") and registered last so the /api and /health
# routes above take precedence - the MCP app itself already owns the exact
# "/mcp" route internally.
app.mount("/", mcp_app)


# ============================================================================
# Entry Point
# ============================================================================

if __name__ == "__main__":
    import uvicorn
    
    port = int(os.getenv("PORT", 1120))
    host = os.getenv("HOST", "127.0.0.1")
    
    print(f"Starting MyGist API...")
    print(f"Database: {'configured' if os.getenv('DATABASE_URL') else 'MISSING DATABASE_URL'}")
    print(f"Server: http://{host}:{port}")
    
    uvicorn.run(app, host=host, port=port)
