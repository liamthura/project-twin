/**
 * API Client for MyGist Server
 * Handles authentication and server connection
 */
import { getJwt, forgetJwt, authFetch } from "./session.js";

// Default hosted API base (full URL including the /api prefix). The hosted
// instance serves the UI and the API from one origin, but this stays absolute:
// it is the "cloud" preset offered to self-hosters running the UI elsewhere,
// where a relative path would resolve against their own origin.
const CLOUD_API_URL = "https://mygist.thuradev.qzz.io/api";

// Get config from localStorage or use defaults
function getConfig() {
  const stored = localStorage.getItem("mygist_config");
  if (stored) {
    try {
      return JSON.parse(stored);
    } catch {
      return null;
    }
  }
  return null;
}

function saveConfig(config) {
  localStorage.setItem("mygist_config", JSON.stringify(config));
}

function clearConfig() {
  localStorage.removeItem("mygist_config");
}

// Determine the API base URL
function getApiBase() {
  const config = getConfig();

  // If user configured a remote server, use it
  if (config?.serverUrl) {
    return config.serverUrl;
  }

  // In development, use proxy (relative URL)
  if (import.meta.env.DEV) {
    return "/api";
  }

  // In production, use environment variable or same-origin API
  return import.meta.env.VITE_API_URL || "/api";
}

/**
 * Where the server itself lives, as an absolute URL with no trailing slash.
 *
 * Everything MyGist serves sits beside `/api` on one origin -- the MCP endpoint
 * at `/mcp`, the documentation site at `/docs` -- which is the "one upstream,
 * one port" promise the whole deployment is built on. So these are derived from
 * the API base rather than configured separately, which would be more things to
 * get wrong.
 *
 * `getApiBase()` returns either an absolute base ending in `/api` or the
 * relative `/api`. A relative one is resolved against this origin, because both
 * callers below produce a URL that leaves the page: one gets pasted into a
 * config file on another machine, the other opens in a new tab.
 */
function serverBase() {
  const withoutApi = getApiBase().replace(/\/api\/?$/, "");
  if (/^https?:\/\//i.test(withoutApi)) return withoutApi;
  const origin = typeof window === "undefined" ? "" : window.location.origin;
  return `${origin}${withoutApi}`;
}

// The MCP endpoint an AI client should be pointed at.
function mcpUrl() {
  return `${serverBase()}/mcp`;
}

/**
 * A page on this server's documentation site.
 *
 * `path` carries its own trailing slash on purpose: the docs are a static
 * export, and `/docs/use/clients` answers 307 to `/docs/use/clients/`. Linking
 * the canonical form saves every reader a redirect.
 */
function docsUrl(path = "/") {
  return `${serverBase()}/docs${path}`;
}

// Get auth token
function getAuthToken() {
  const config = getConfig();
  return config?.token || import.meta.env.VITE_API_TOKEN || null;
}

/** The credential for an API call, and whether it came from the session.
 *
 * An explicitly configured token wins. That covers two cases that both have to
 * keep working: an account signed in before Better Auth existed, whose
 * thirty-day token is still in localStorage, and detached mode, where the UI
 * points at a remote instance and cookie auth cannot apply at all.
 *
 * Otherwise the Better Auth session provides a short-lived JWT. Returning
 * `fromSession` lets the caller know a 401 is worth one retry -- a stale
 * manual token is not, but an expired JWT is.
 */
async function resolveCredential() {
  const manual = getAuthToken();
  if (manual) return { credential: manual, fromSession: false };
  return { credential: await getJwt(), fromSession: true };
}

// API client with auth
async function api(endpoint, options = {}, { allowRetry = true } = {}) {
  const baseUrl = getApiBase();
  const { credential, fromSession } = await resolveCredential();

  const headers = {
    "Content-Type": "application/json",
    ...options.headers,
  };

  // Add auth header if token exists
  if (credential) {
    headers["Authorization"] = `Bearer ${credential}`;
  }

  const url = `${baseUrl}${endpoint}`;

  try {
    const response = await fetch(url, {
      ...options,
      headers,
    });

    // A session JWT is short-lived by design, so the first 401 after it
    // expires is expected rather than exceptional. Drop it, derive a fresh one
    // from the cookie and try once more. Only once: a second 401 means the
    // session itself is gone, and retrying would loop.
    if (response.status === 401 && fromSession && allowRetry) {
      forgetJwt();
      return api(endpoint, options, { allowRetry: false });
    }

    if (response.status === 401 || response.status === 403) {
      // Prefer the server's own detail (e.g. "current password is
      // incorrect") over the generic fallback, so callers like
      // set-password can show the real reason.
      let detail = null;
      try {
        const body = await response.json();
        detail = body?.detail;
      } catch {
        // no JSON body; fall back below
      }
      const fallback =
        response.status === 401
          ? "Authentication failed. Check your API token."
          : "Access forbidden. Invalid API token.";
      // The status rides along on the Error so a caller that needs to tell
      // "this credential is bad" apart from "this credential is fine but
      // underscoped for this endpoint" can, instead of pattern-matching the
      // fallback string. See listTokens below for why that distinction
      // matters here specifically.
      const error = new Error(detail || fallback);
      error.status = response.status;
      throw error;
    }

    if (!response.ok) {
      const text = await response.text();
      // The status rides along, as it does for 401 and 403 above, so a caller
      // can tell a 429 from a failure (the feedback island does).
      const error = new Error(`API Error ${response.status}: ${text}`);
      error.status = response.status;
      try {
        const parsed = JSON.parse(text);
        if (parsed && typeof parsed === "object") {
          if (parsed.detail) error.detail = parsed.detail;
          if (parsed.error) error.code = parsed.error;
          if (parsed.field) error.field = parsed.field;
          if (Array.isArray(parsed.flags)) error.flags = parsed.flags;
          if (Array.isArray(parsed.conflicts)) error.conflicts = parsed.conflicts;
        }
      } catch {
        // non-JSON error body
      }
      throw error;
    }

    return response.json();
  } catch (error) {
    if (error.name === "TypeError" && error.message.includes("fetch")) {
      throw new Error(`Cannot connect to server at ${baseUrl}. Is it running?`);
    }
    throw error;
  }
}

// Test connection to server
async function testConnection(serverUrl, token) {
  const headers = { "Content-Type": "application/json" };
  if (token) {
    headers["Authorization"] = `Bearer ${token}`;
  }

  const url = serverUrl.endsWith("/") ? serverUrl.slice(0, -1) : serverUrl;
  const response = await fetch(`${url}/health`, { headers });

  if (!response.ok) {
    if (response.status === 401 || response.status === 403) {
      throw new Error("Invalid API token");
    }
    throw new Error(`Server returned ${response.status}`);
  }

  return response.json();
}

// Register a new account. `serverUrl` is the full API base including the
// /api prefix, matching the Server URL field / getApiBase(). `password` is
// optional (bare-username/token-only accounts remain supported).
async function registerAccount(serverUrl, username, password) {
  const url = serverUrl.endsWith("/") ? serverUrl.slice(0, -1) : serverUrl;
  const body = { username };
  if (password) body.password = password;
  const res = await fetch(`${url}/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const errBody = await res.json().catch(() => ({}));
    throw new Error(errBody.detail || "Registration failed");
  }
  return res.json(); // { user_id, username, token }
}

// Sign in with username + password. `serverUrl` is the full API base
// including the /api prefix (same shape as registerAccount).
async function loginAccount(serverUrl, username, password) {
  const url = serverUrl.endsWith("/") ? serverUrl.slice(0, -1) : serverUrl;
  const res = await fetch(`${url}/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username, password }),
  });
  if (!res.ok) {
    const errBody = await res.json().catch(() => ({}));
    throw new Error(errBody.detail || "Sign in failed");
  }
  return res.json(); // { user_id, username, token }
}

// Identify the caller. With explicit (serverUrl, token) it checks those form
// values directly (used before Save); otherwise it uses the saved config.
async function whoami(serverUrl, token) {
  if (serverUrl) {
    const url = serverUrl.endsWith("/") ? serverUrl.slice(0, -1) : serverUrl;
    const res = await fetch(`${url}/auth/whoami`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) throw new Error(`whoami failed: ${res.status}`);
    return res.json();
  }
  return api("/auth/whoami");
}

/**
 * What this instance is, before anyone has a credential.
 *
 * Read by the sign-up screen to learn whether an invite code is required. No
 * credential is sent or needed -- it decides what a stranger is shown, so a
 * stranger has to be able to read it.
 *
 * Falls back to "not invite-only" when unreachable. That is the right way to
 * be wrong: an instance that IS invite-only still refuses the sign-up itself,
 * so the worst case is a form that asks for no code and is then told it needed
 * one. Guessing the other way would put an invite gate in front of every
 * self-hosted instance the moment this call failed.
 */
async function getInstanceEgress() {
  return api("/instance/egress");
}

async function getInstance() {
  // Both fallbacks name every key a caller reads. `mcp_oauth: false` is the
  // safe answer when we cannot ask: recommending that a client sign in, on an
  // instance that turns out to mount no discovery routes, sends someone through
  // a flow that ends in a 404. `sso: false` is safe for the mirror-image
  // reason: showing only a redirect button, on an instance that federates
  // nothing, leaves a person with no way in at all.
  const unknown = { invite_only: false, mcp_oauth: false, sso: false };
  try {
    const response = await fetch(`${getApiBase()}/instance`);
    if (!response.ok) return unknown;
    return await response.json();
  } catch {
    return unknown;
  }
}

// Export data as zip file download
async function exportData() {
  const baseUrl = getApiBase();
  const { credential: token } = await resolveCredential();

  const headers = {};
  if (token) {
    headers["Authorization"] = `Bearer ${token}`;
  }

  const response = await fetch(`${baseUrl}/export`, { headers });

  if (!response.ok) {
    const text = await response.text();
    throw new Error(`Export failed: ${text}`);
  }

  // Get filename from header or generate one
  const disposition = response.headers.get("content-disposition");
  let filename = "mygist_backup.zip";
  if (disposition) {
    const match = disposition.match(/filename=(.+)/);
    if (match) filename = match[1];
  }

  // Download the file
  const blob = await response.blob();
  const url = window.URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  window.URL.revokeObjectURL(url);
  document.body.removeChild(a);

  return { success: true, filename };
}

// Render the current user's persona as portable Markdown at the chosen level.
async function exportPersona(level = "standard") {
  return api(`/export/persona?level=${encodeURIComponent(level)}`);
}

// Export the current user's persona as a `mygist-card/v1` JSON Card.
async function exportCard(level = "standard") {
  return api(`/export/card?level=${encodeURIComponent(level)}`);
}

// Render a bounded always-on Prime card (`MYGIST-PRIME.md`).
async function exportPrime(budget = 600) {
  return api(`/export/prime?budget=${encodeURIComponent(budget)}`);
}

// Static prompt users copy into ChatGPT/Claude/Gemini to export saved memories.
async function getImportPrompt() {
  return api("/import/prompt");
}

// Bring-Your-Memory import into Review (accepts pasted text or uploaded file).
async function importMemory({
  text = "",
  file = null,
  source = "other",
  format = "auto",
  autoClassify = false,
} = {}) {
  if (file) {
    const baseUrl = getApiBase();
    const { credential: token } = await resolveCredential();
    const formData = new FormData();
    formData.append("file", file);
    formData.append("source", source);
    formData.append("format", format);
    formData.append("auto_classify", autoClassify ? "true" : "false");

    const headers = {};
    if (token) {
      headers["Authorization"] = `Bearer ${token}`;
    }
    const response = await fetch(`${baseUrl}/import/memory`, {
      method: "POST",
      headers,
      body: formData,
    });
    if (!response.ok) {
      const bodyText = await response.text();
      const error = new Error(`Import failed: ${response.status}`);
      error.status = response.status;
      try {
        const parsed = JSON.parse(bodyText);
        if (parsed && typeof parsed === "object") {
          if (parsed.detail) error.detail = parsed.detail;
          if (parsed.error) error.code = parsed.error;
        }
      } catch {
        // non-JSON error body
      }
      throw error;
    }
    return response.json();
  }
  return api("/import/memory", {
    method: "POST",
    body: JSON.stringify({
      text,
      source,
      format,
      auto_classify: !!autoClassify,
    }),
  });
}

// Memory Integrity Guard audit log (newest first, rule/field metadata only).
async function listIntegrityAudit(limit = 50) {
  const data = await api(`/integrity/audit?limit=${encodeURIComponent(limit)}`);
  return data.events || [];
}

// Save the preferred Markdown export filename in the per-user settings blob.
async function saveExportFilename(exportFilename) {
  return api("/settings", {
    method: "PUT",
    body: JSON.stringify({ export_filename: exportFilename }),
  });
}

// Import data from zip file
// mode: "replace" (default) or "merge"
async function importData(file, mode = "replace") {
  const baseUrl = getApiBase();
  const { credential: token } = await resolveCredential();

  const formData = new FormData();
  formData.append("file", file);

  const headers = {};
  if (token) {
    headers["Authorization"] = `Bearer ${token}`;
  }

  const response = await fetch(`${baseUrl}/import?mode=${mode}`, {
    method: "POST",
    headers,
    body: formData,
  });

  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new Error(data.error || `Import failed: ${response.status}`);
  }

  return response.json();
}

// Set (or change) the current user's password. `currentPassword` is only
// required when the account already has a password set.
async function setPassword(newPassword, currentPassword) {
  const body = { password: newPassword };
  if (currentPassword) body.current_password = currentPassword;
  return api("/auth/set-password", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

// Where a pending observation might belong: up to three {section, entity,
// probability}, and whether the first is sure. `enabled: false` when the
// instance does not ask Jev (backend/routing.py), which is the default.
async function suggestDestinations(proposalId) {
  return api(`/proposals/${proposalId}/suggest`, { method: "POST" });
}

// A type's fields filled from what a pending proposal says, for Promote and
// for Edit before approving: {enabled, values: {field: value}, confidence}.
async function fillFields(proposalId, section, entity) {
  return api(`/proposals/${proposalId}/fill`, {
    method: "POST",
    body: JSON.stringify({ section, entity }),
  });
}

// Delete the signed-in account and everything it owns. `confirm` is the
// username typed back; the server compares it exactly, and refuses anything
// but a browser sign-in.
async function deleteAccount(confirm) {
  return api("/account/delete", {
    method: "POST",
    body: JSON.stringify({ confirm }),
  });
}

// List the current user's API tokens (id, label, created_at, last_used_at,
// scopes). Account-management endpoints -- this one included -- require
// persona:write, so a read-scoped credential (an OAuth grant, or a token
// minted without the write toggle) gets a 403 here even though it works
// everywhere else. That is not a broken request, so it must not read like
// one: the generic 403 fallback ("Access forbidden. Invalid API token.")
// would tell someone with a perfectly valid token that it's invalid.
async function listTokens() {
  try {
    const result = await api("/auth/tokens");
    return result.tokens;
  } catch (err) {
    if (err.status === 403) {
      throw new Error(
        "This connection doesn't have permission to manage tokens -- it only has read access. Sign in on this device, or use a token with full access, to view or generate tokens.",
      );
    }
    throw err;
  }
}

// Create a new named API token, optionally scoped. `tokenScopes` omitted or
// null grants every scope, matching a token's historical default; passing an
// array limits it to exactly those (persona:read is always included
// server-side regardless -- see db.create_token). Returns { id, label, token }
// -- the plaintext token is only ever shown once, at creation time.
async function createToken(label, tokenScopes) {
  return api("/auth/tokens", {
    method: "POST",
    body: JSON.stringify({
      label,
      ...(tokenScopes ? { scopes: tokenScopes } : {}),
    }),
  });
}

// Revoke one of the current user's tokens.
async function revokeToken(id) {
  return api(`/auth/tokens/${id}`, { method: "DELETE" });
}

// ---------------------------------------------------------------------------
// Connected applications (OAuth grants)
// ---------------------------------------------------------------------------
//
// These talk to the auth service directly over authFetch, the same as
// Consent.jsx -- not through api()/getApiBase(), which point at the MyGist
// API and send a Bearer token rather than the session cookie Better Auth's
// /oauth2/* routes need.
//
// GET /oauth2/get-consents returns a bare array of consent rows -- confirmed
// by reading auth/node_modules/@better-auth/oauth-provider/dist/index.mjs's
// getConsentsEndpoint, which is a raw `adapter.findMany` with no join:
//   [{ id, clientId, userId, referenceId, scopes: string[], createdAt, updatedAt }]
// There is no client display name and no last-used time on the row itself --
// the display name comes from /oauth2/public-client?client_id=, the same
// public, session-gated endpoint Consent.jsx uses to name the client on the
// way in. Fetched once per distinct clientId rather than once per grant.

async function readAuthError(res, fallback) {
  const body = await res.json().catch(() => ({}));
  return body?.error_description || body?.message || fallback;
}

// The connected apps a user has granted access to, with each client's
// display name resolved and merged in. Normalises to
// { id, clientId, clientName, scopes, createdAt } -- ConnectedApps.jsx
// consumes this shape directly.
async function listConnectedApps() {
  const res = await authFetch("/oauth2/get-consents");

  // A 404 means the auth service registered no OAuth endpoints at all:
  // AUTH_MCP_RESOURCE is unset, so this instance has no OAuth and therefore no
  // connections. That is a configuration state, not a failure to report -- and
  // it is what EVERY instance looks like until its operator opts in, so
  // surfacing it as an error would greet most self-hosters with a red box on a
  // settings tab that is working exactly as intended.
  if (res.status === 404) return [];

  if (!res.ok) {
    throw new Error(await readAuthError(res, "Could not load connected applications."));
  }
  const consents = await res.json();

  const uniqueClientIds = [...new Set(consents.map((c) => c.clientId))];
  const names = await Promise.all(
    uniqueClientIds.map(async (clientId) => {
      try {
        const r = await authFetch(`/oauth2/public-client?client_id=${encodeURIComponent(clientId)}`);
        if (!r.ok) return [clientId, clientId];
        const body = await r.json();
        return [clientId, body?.client_name || clientId];
      } catch {
        // A client that no longer resolves (deleted, say) still had a
        // consent granted to it -- fall back to the id rather than losing
        // the row, since the user still needs to be able to revoke it.
        return [clientId, clientId];
      }
    }),
  );
  const nameByClientId = Object.fromEntries(names);

  return consents.map((c) => ({
    id: c.id,
    clientId: c.clientId,
    clientName: nameByClientId[c.clientId] || c.clientId,
    scopes: c.scopes || [],
    createdAt: c.createdAt,
    // MYGIST-35: optional protocol metadata, when the auth row carries it, so
    // Assistants can label Legacy (2025-11-25) clients truthfully.
    protocolVersion: c.protocolVersion ?? c.protocol_version ?? null,
  }));
}

// Revoke a connected application's access, by consent id (not client id).
//
// NOT /oauth2/delete-consent, which the plugin ships and which deletes only
// the consent row. Better Auth's refresh grant never reads that row -- it
// validates oauthRefreshToken alone -- so deleting the consent would hide the
// connection from the settings screen while leaving it able to mint access
// tokens for another thirty days. /oauth2/revoke-connection is MyGist's own
// endpoint (auth/src/auth.js): it marks the refresh tokens revoked, drops any
// stored access tokens, and then deletes the consent, in one transaction.
//
// It still cannot reach a JWT access token already in flight -- nothing can,
// they are not stored; see ConnectedApps.jsx for why that's stated in the UI
// rather than left implicit.
async function revokeConnectedApp(consentId) {
  const res = await authFetch("/oauth2/revoke-connection", {
    method: "POST",
    body: JSON.stringify({ id: consentId }),
  });
  if (!res.ok) {
    throw new Error(await readAuthError(res, "Could not revoke that connection."));
  }
}

// Pending proposals of one kind. Listing marks them seen server-side, which
// is what protects a row from eviction -- so this is not a free read.
// Previous versions of one section. Newest first, and the newest is the state
// BEFORE the most recent write -- the current state is not in here.
async function listHistory(section) {
  const data = await api(`/history/${encodeURIComponent(section)}`);
  return data.history || [];
}

// One previous version beside the section as it is now: {version, current}.
async function getHistoryVersion(section, historyId) {
  return api(`/history/${encodeURIComponent(section)}/${historyId}`);
}

// Restore a section to a previous version. Itself reversible: the revert goes
// through the same write path, so the version it replaces is kept too.
async function revertHistory(section, historyId) {
  return api(`/history/${encodeURIComponent(section)}/revert/${historyId}`, {
    method: "POST",
  });
}

// Where each entry of one section came from, how old it is, whether it is
// stale. Its own request, so none of it can ride back on a section save.
async function getProvenance(section) {
  return api(`/provenance/${encodeURIComponent(section)}`);
}

async function listStale() {
  const data = await api("/stale");
  return data.stale || [];
}

// "Keep": restarts a stale entry's window without changing it.
async function keepEntry(entityId) {
  return api(`/provenance/${encodeURIComponent(entityId)}/keep`, { method: "POST" });
}

// Entries matching `q` from the server's index, each marked `match: "words"`
// or `"meaning"`. The search dialog word-searches the sections it has loaded
// itself; this is how it reaches the ones it has not.
async function searchEntries(q) {
  const data = await api(`/search?q=${encodeURIComponent(q)}&limit=20`);
  return data.results || [];
}

// The Review suggestions that produced one entry: who, why, and the quote.
async function proposalsFor(entityId) {
  const data = await api(`/proposals/for/${encodeURIComponent(entityId)}`);
  return data.proposals || [];
}

async function listProposals(kind, { status = "pending", batchId = null } = {}) {
  const params = new URLSearchParams();
  if (kind) params.set("kind", kind);
  if (status) params.set("status", status);
  if (batchId) params.set("batch_id", batchId);
  const data = await api(`/proposals?${params.toString()}`);
  return data.proposals || [];
}

async function listQuarantinedProposals(kind = null, batchId = null) {
  const params = new URLSearchParams({ status: "quarantined" });
  if (kind) params.set("kind", kind);
  if (batchId) params.set("batch_id", batchId);
  const data = await api(`/proposals?${params.toString()}`);
  return data.proposals || [];
}

async function listProposalBatches() {
  const data = await api("/proposals/batches");
  return data.batches || [];
}

async function approveProposalBatch(batchId, { section, proposalIds } = {}) {
  const body = {};
  if (section) body.section = section;
  if (proposalIds) body.proposal_ids = proposalIds;
  return api(`/proposals/batches/${encodeURIComponent(batchId)}/approve`, {
    method: "POST",
    body: JSON.stringify(body),
  });
}

async function rejectProposalBatch(batchId, { includeQuarantined = false } = {}) {
  return api(`/proposals/batches/${encodeURIComponent(batchId)}/reject`, {
    method: "POST",
    body: JSON.stringify({ include_quarantined: !!includeQuarantined }),
  });
}

// How many proposals are waiting, per queue. Unlike listProposals this does not
// mark rows seen, and that is what makes it safe for a badge: listing marks a
// row seen, and a row marked seen loses its eviction protection. A count that
// did the same would quietly strip that off observations nobody has looked at.
async function proposalCount() {
  const data = await api("/proposals/count");
  return {
    entity: data?.entity ?? 0,
    note: data?.note ?? 0,
    quarantined: data?.quarantined ?? 0,
    total: data?.total ?? 0,
  };
}

// `data` overrides the proposal's own payload, for edit-then-approve.
async function approveProposal(id, data, { acknowledgeFlags = false } = {}) {
  const payload = {};
  if (data) payload.data = data;
  if (acknowledgeFlags) payload.acknowledge_flags = true;
  return api(`/proposals/${id}/approve`, {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

async function rejectProposal(id) {
  return api(`/proposals/${id}/reject`, { method: "POST" });
}

async function promoteProposal(
  id,
  entityOrPayload,
  data,
  { acknowledgeFlags = false, mode, entityId, secondaryEntityId } = {},
) {
  let payload;
  if (entityOrPayload && typeof entityOrPayload === "object") {
    // Curator findings send a structured mode/data payload.
    payload = { ...entityOrPayload };
    if (payload.acknowledgeFlags !== undefined && payload.acknowledge_flags === undefined) {
      payload.acknowledge_flags = payload.acknowledgeFlags;
    }
    delete payload.acknowledgeFlags;
  } else {
    payload = { entity: entityOrPayload, data };
    if (mode) payload.mode = mode;
    if (entityId) payload.entity_id = entityId;
    if (secondaryEntityId) payload.secondary_entity_id = secondaryEntityId;
    if (acknowledgeFlags) payload.acknowledge_flags = true;
  }
  return api(`/proposals/${id}/promote`, {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

async function getCuratorPreview(id, { primaryEntityId = null } = {}) {
  const query = primaryEntityId
    ? `?primary_entity_id=${encodeURIComponent(primaryEntityId)}`
    : "";
  return api(`/proposals/${id}/curator-preview${query}`);
}

// ---------------------------------------------------------------------------
// MYGIST-18 Curator & Persona Health Digest
// ---------------------------------------------------------------------------

async function runCurator({ dryRun = false, cap } = {}) {
  const body = { dry_run: !!dryRun };
  if (cap !== undefined && cap !== null) body.cap = cap;
  return api("/curator/run", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

async function listCuratorRuns(limit = 20) {
  const data = await api(`/curator/runs?limit=${encodeURIComponent(limit)}`);
  return data.runs || [];
}

async function getHealthDigest() {
  return api("/health-digest");
}

async function saveHealthDigestEmail(enabled) {
  return api("/settings", {
    method: "PUT",
    body: JSON.stringify({ health_digest_email: !!enabled }),
  });
}

// ---------------------------------------------------------------------------
// MYGIST-19 Time Machine (Entity Revisions, Point-in-Time & Batch Undo)
// ---------------------------------------------------------------------------

async function listHistoryBatches(limit = 20) {
  const data = await api(`/history/batches?limit=${encodeURIComponent(limit)}`);
  return data.batches || [];
}

async function undoHistoryBatch(batchId, { force = false } = {}) {
  return api(`/history/batches/${encodeURIComponent(batchId)}/undo`, {
    method: "POST",
    body: JSON.stringify({ force: !!force }),
  });
}

async function listEntityHistory(entityId, limit = 50) {
  const data = await api(
    `/history/entity/${encodeURIComponent(entityId)}?limit=${encodeURIComponent(limit)}`,
  );
  return data.revisions || [];
}

async function getEntityAsOf(entityId, at) {
  return api(
    `/history/entity/${encodeURIComponent(entityId)}/as-of?at=${encodeURIComponent(at)}`,
  );
}

async function revertEntityRevision(entityId, revisionId, { state = "after" } = {}) {
  return api(
    `/history/entity/${encodeURIComponent(entityId)}/revert/${encodeURIComponent(revisionId)}`,
    {
      method: "POST",
      body: JSON.stringify({ state }),
    },
  );
}

async function getFileAsOf(fileType, asOf) {
  const query = asOf ? `?as_of=${encodeURIComponent(asOf)}` : "";
  return api(`/files/${encodeURIComponent(fileType)}${query}`);
}

// ---------------------------------------------------------------------------
// Optional Wave 1A Two-Way MCP Parity Endpoints
// ---------------------------------------------------------------------------

async function getMcpCapabilities() {
  return api("/mcp/capabilities");
}

async function previewMcpContext({ scope = "minimal", detail = null, asOf = null } = {}) {
  const params = new URLSearchParams();
  if (scope) params.set("scope", scope);
  if (detail) params.set("detail", detail);
  if (asOf) params.set("as_of", asOf);
  return api(`/mcp/preview?${params.toString()}`);
}

export {
  CLOUD_API_URL,
  api,
  listProposals,
  listQuarantinedProposals,
  listProposalBatches,
  approveProposalBatch,
  rejectProposalBatch,
  proposalCount,
  approveProposal,
  rejectProposal,
  promoteProposal,
  getCuratorPreview,
  suggestDestinations,
  fillFields,
  getConfig,
  saveConfig,
  clearConfig,
  getApiBase,
  mcpUrl,
  docsUrl,
  getAuthToken,
  testConnection,
  registerAccount,
  loginAccount,
  whoami,
  getInstance,
  getInstanceEgress,
  exportData,
  exportPersona,
  exportCard,
  exportPrime,
  getImportPrompt,
  importMemory,
  listIntegrityAudit,
  saveExportFilename,
  importData,
  setPassword,
  deleteAccount,
  listTokens,
  createToken,
  revokeToken,
  listConnectedApps,
  revokeConnectedApp,
  listHistory,
  getHistoryVersion,
  revertHistory,
  getProvenance,
  listStale,
  keepEntry,
  proposalsFor,
  searchEntries,
  runCurator,
  listCuratorRuns,
  getHealthDigest,
  saveHealthDigestEmail,
  listHistoryBatches,
  undoHistoryBatch,
  listEntityHistory,
  getEntityAsOf,
  revertEntityRevision,
  getFileAsOf,
  getMcpCapabilities,
  previewMcpContext,
};
