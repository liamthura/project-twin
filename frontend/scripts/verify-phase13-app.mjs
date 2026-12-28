#!/usr/bin/env node
/**
 * Playwright Design-QA verification for MyGist /app/ Phase 13 (PR 2: MYGIST-31,
 * MYGIST-34, MYGIST-35, MYGIST-36 — Gates G1-G6 + G8).
 *
 * Drives the real built app (vite dev server) with Playwright route mocks so the
 * UI is exercised without a backend. Run:
 *   npm --prefix frontend run dev -- --host 127.0.0.1 --port 4173 --strictPort
 *   node frontend/scripts/verify-phase13-app.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FRONTEND = path.resolve(__dirname, "..");
const REPO = path.resolve(FRONTEND, "..");
const BASE_URL = process.env.BASE_URL || "http://127.0.0.1:4173";
const SHOT_DIR = path.join(REPO, "docs/design/screenshots/phase13-app");
fs.mkdirSync(SHOT_DIR, { recursive: true });

const DAY = 24 * 60 * 60 * 1000;
const now = Date.now();
const ago = (ms) => new Date(now - ms).toISOString();
const ahead = (ms) => new Date(now + ms).toISOString();

const PACKS = JSON.parse(
  fs.readFileSync(path.join(FRONTEND, "src/__fixtures__/packs.json"), "utf8"),
);
const fixture = (name) =>
  JSON.parse(
    fs.readFileSync(path.join(FRONTEND, `src/__fixtures__/data/${name}.json`), "utf8"),
  );

const DATA = {
  profile: fixture("profile"),
  preferences: fixture("preferences"),
  learning_log: fixture("learning_log"),
  projects: fixture("projects"),
  goals: fixture("goals"),
  knowledge: fixture("knowledge"),
  lifestyle: fixture("lifestyle"),
  media: fixture("media"),
  aesthetics: fixture("aesthetics"),
  circle: fixture("circle"),
  inventory: {},
};

const CAPABILITIES = {
  protocol_versions: ["2026-07-28", "2025-11-25"],
  tools: [
    { name: "prime", scope: "persona:read", read_only: true },
    { name: "get_context", scope: "persona:read", read_only: true },
    { name: "search_context", scope: "persona:read", read_only: true },
    { name: "get_entity", scope: "persona:read", read_only: true },
    { name: "propose_update", scope: "persona:propose", read_only: false },
    { name: "persona_modify", scope: "persona:write", read_only: false },
  ],
  prompts: [],
  skills: [],
};

const DIGEST = {
  generated_at: ago(60 * 1000),
  tokens: {
    minimal: 320,
    professional: 880,
    full: 2400,
    by_section: [
      { section: "profile", entities: 6, chars: 800, tokens: 200, disabled: false },
      { section: "preferences", entities: 8, chars: 1100, tokens: 275, disabled: false },
      { section: "projects", entities: 9, chars: 1400, tokens: 350, disabled: false },
      { section: "goals", entities: 4, chars: 600, tokens: 150, disabled: false },
      { section: "knowledge", entities: 5, chars: 700, tokens: 175, disabled: false },
      { section: "lifestyle", entities: 2, chars: 300, tokens: 75, disabled: false },
      { section: "circle", entities: 1, chars: 80, tokens: 20, disabled: false },
      { section: "learning_log", entities: 3, chars: 450, tokens: 112, disabled: false },
    ],
  },
  hygiene: {
    stale_count: 1,
    duplicate_candidates: 0,
    passed_goals: 0,
    dangling_links: 0,
    overlong_fields: 1,
  },
  queue: { pending_entity: 2, pending_note: 1, quarantined: 2, open_batches: 0 },
  recent_changes_7d: 14,
  last_curator_run: {
    id: "run_1",
    trigger: "manual",
    found_count: 1,
    filed_count: 1,
    completed_at: ago(3600 * 1000),
  },
};

const EMPTY_DIGEST = {
  generated_at: ago(60 * 1000),
  tokens: {
    minimal: 0,
    professional: 0,
    full: 0,
    by_section: [
      { section: "profile", entities: 0, chars: 0, tokens: 0, disabled: false },
      { section: "preferences", entities: 0, chars: 0, tokens: 0, disabled: false },
    ],
  },
  hygiene: { stale_count: 0, duplicate_candidates: 0, passed_goals: 0, dangling_links: 0 },
  queue: { pending_entity: 0, pending_note: 0, quarantined: 0, open_batches: 0 },
  recent_changes_7d: 0,
  last_curator_run: null,
};

function buildAssistantsFixture() {
  const consents = [];
  const grantStatus = {};
  const add = (clientName, id, clientId, i, groupSize, { legacy = false } = {}) => {
    const scopes =
      groupSize === 18 && i === 0
        ? ["persona:read", "persona:propose", "persona:write"]
        : i === 1 || (groupSize === 18 && i === 6)
          ? ["persona:read", "persona:propose"]
          : ["persona:read"];
    const consent = {
      id,
      clientId,
      clientName,
      scopes,
      createdAt: ago((40 - i) * DAY),
    };
    if (legacy) consent.protocolVersion = "2025-11-25";
    consents.push(consent);
  };

  for (let i = 0; i < 18; i += 1) {
    const id = `grant-cc-${String(i + 1).padStart(2, "0")}`;
    const clientId = `client_cc_${String(i + 1).padStart(2, "0")}`;
    add("Claude Code (mygist)", id, clientId, i, 18, { legacy: i === 17 });
    grantStatus[clientId] =
      i < 2
        ? { has_active_token: true, last_token_at: ago((i + 1) * 60000) }
        : i < 6
          ? { has_active_token: false, last_token_at: ago((i + 1) * DAY) }
          : { has_active_token: false, last_token_at: null };
  }
  for (let i = 0; i < 6; i += 1) {
    const id = `grant-cur-${String(i + 1).padStart(2, "0")}`;
    const clientId = `client_cur_${String(i + 1).padStart(2, "0")}`;
    add("Cursor IDE", id, clientId, i, 6);
    grantStatus[clientId] =
      i === 0
        ? { has_active_token: true, last_token_at: ago(41 * 60000) }
        : i < 3
          ? { has_active_token: false, last_token_at: ago((i + 1) * DAY) }
          : { has_active_token: false, last_token_at: null };
  }
  for (let i = 0; i < 4; i += 1) {
    const id = `grant-cd-${String(i + 1).padStart(2, "0")}`;
    const clientId = `client_cd_${String(i + 1).padStart(2, "0")}`;
    add("Claude Desktop", id, clientId, i, 4);
    grantStatus[clientId] =
      i === 0
        ? { has_active_token: true, last_token_at: ago(3 * 60 * 60000) }
        : i === 1
          ? { has_active_token: false, last_token_at: ago(9 * DAY) }
          : { has_active_token: false, last_token_at: null };
  }
  for (let i = 0; i < 3; i += 1) {
    const id = `grant-ray-${String(i + 1).padStart(2, "0")}`;
    const clientId = `client_ray_${String(i + 1).padStart(2, "0")}`;
    add("Raycast AI", id, clientId, i, 3);
    grantStatus[clientId] =
      i === 0
        ? { has_active_token: false, last_token_at: ago(11 * DAY) }
        : { has_active_token: false, last_token_at: null };
  }

  const tokens = [
    {
      id: "tok-8a2e11",
      label: "CI Persona Sync",
      scopes: ["persona:read"],
      created_at: ago(20 * DAY),
      last_used_at: ago(5 * DAY),
      expires_at: ahead(120 * DAY),
    },
    {
      id: "tok-4c19aa",
      label: "Home Lab CLI",
      scopes: ["persona:read", "persona:propose"],
      created_at: ago(18 * DAY),
      last_used_at: null,
      expires_at: null,
    },
    {
      id: "tok-9b03bb",
      label: "Obsidian Bridge",
      scopes: ["persona:read"],
      created_at: ago(16 * DAY),
      last_used_at: null,
      expires_at: null,
    },
    {
      id: "tok-1d77cc",
      label: "Legacy Script Key",
      scopes: ["persona:read"],
      created_at: ago(14 * DAY),
      last_used_at: null,
      expires_at: ahead(90 * DAY),
    },
  ];

  const activity = [
    {
      client: "Claude Code (mygist)",
      method: "tools/list",
      tool: null,
      calls: 2,
      last_seen: ago(4 * 60000),
      tokens_returned_total: 0,
      tokens_baseline_total: 0,
    },
    {
      client: "Claude Code (mygist)",
      method: "tools/call",
      tool: "prime",
      calls: 12,
      last_seen: ago(2 * 60000),
      tokens_returned_total: 4800,
      tokens_baseline_total: 54000,
    },
    {
      client: "Raycast AI",
      method: "tools/call",
      tool: "get_context",
      calls: 2,
      last_seen: ago(12 * DAY),
      tokens_returned_total: 300,
      tokens_baseline_total: 3000,
    },
    {
      client: "ChatGPT Desktop",
      method: "tools/call",
      tool: "get_context",
      calls: 3,
      last_seen: ago(26 * 60 * 60000),
      tokens_returned_total: 1260,
      tokens_baseline_total: 12000,
    },
  ];

  return {
    consents,
    tokens,
    watchtower: {
      grant_status: grantStatus,
      activity,
      assistant: {
        called: true,
        read: true,
        suggested: false,
        tokens_returned: 6060,
        tokens_baseline: 66000,
        saved_pct: 90.8,
      },
    },
  };
}

const ASSISTANTS = buildAssistantsFixture();

const failures = [];
const assert = (cond, message) => {
  if (!cond) failures.push(message);
};

function jsonResponse(route, body, status = 200) {
  return route.fulfill({
    status,
    contentType: "application/json",
    body: JSON.stringify(body),
  });
}

async function installMocks(page, { emptyAccount = false } = {}) {
  const revoked = { oauth: [], tokens: [] };
  await page.route("**/*", async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const p = url.pathname;
    const method = req.method();

    // External fonts: keep the page self-contained for deterministic screenshots.
    if (url.hostname === "fonts.googleapis.com") {
      return route.fulfill({ status: 200, contentType: "text/css", body: "" });
    }
    if (url.hostname === "fonts.gstatic.com") {
      return route.fulfill({ status: 204, body: "" });
    }

    if (p.startsWith("/api/")) {
      const apiPath = p.slice(4);
      if (apiPath === "/settings" && method === "GET") {
        return jsonResponse(route, {
          disabled_sections: [],
          packs: PACKS,
          export_filename: "mygist-export.zip",
          routing_enabled: false,
          health_digest_email: false,
          onboarding: null,
        });
      }
      if (apiPath === "/settings" && method === "PUT") return jsonResponse(route, {});
      if (apiPath === "/all") {
        return jsonResponse(route, method === "PUT" ? {} : { data: DATA });
      }
      if (apiPath.startsWith("/files/") && method === "GET") {
        const key = decodeURIComponent(apiPath.slice("/files/".length));
        return jsonResponse(route, { data: DATA[key] ?? {} });
      }
      if (apiPath.startsWith("/files/") && method === "PUT") return jsonResponse(route, {});
      if (apiPath === "/proposals/count") {
        return jsonResponse(
          route,
          emptyAccount
            ? { entity: 0, note: 0, quarantined: 0, total: 0 }
            : { entity: 2, note: 1, quarantined: 2, total: 5 },
        );
      }
      if (apiPath.startsWith("/proposals?")) {
        const status = url.searchParams.get("status");
        if (status === "quarantined") {
          return jsonResponse(route, {
            proposals: [
              {
                id: "q1",
                status: "quarantined",
                integrity_flags: [
                  { category: "secret", rule: "github_token", field: "data.notes", severity: "block" },
                ],
              },
              {
                id: "q2",
                status: "quarantined",
                integrity_flags: [
                  { category: "instruction_injection", rule: "role_override", field: "data.notes", severity: "quarantine" },
                ],
              },
            ],
          });
        }
        return jsonResponse(route, { proposals: [] });
      }
      if (apiPath === "/health-digest") {
        return jsonResponse(route, emptyAccount ? EMPTY_DIGEST : DIGEST);
      }
      if (apiPath === "/stale") return jsonResponse(route, { stale: [] });
      if (apiPath.startsWith("/history/batches")) return jsonResponse(route, { batches: [] });
      if (apiPath.startsWith("/curator/runs")) return jsonResponse(route, { runs: [] });
      if (apiPath === "/instance/egress") {
        return jsonResponse(route, { embeddings: "none", routing_fill: "none", email: "none" });
      }
      if (apiPath === "/watchtower") {
        return jsonResponse(
          route,
          emptyAccount ? { activity: [], assistant: {}, connection: { state: "none", total: 0 } } : ASSISTANTS.watchtower,
        );
      }
      if (apiPath === "/mcp/capabilities") return jsonResponse(route, CAPABILITIES);
      if (apiPath === "/auth/tokens" && method === "GET") {
        return jsonResponse(route, { tokens: emptyAccount ? [] : ASSISTANTS.tokens });
      }
      if (apiPath === "/auth/tokens" && method === "POST") {
        return jsonResponse(route, { id: "tok-new", label: "Zed", token: "mg_demo_token" });
      }
      if (apiPath.startsWith("/auth/tokens/") && method === "DELETE") {
        revoked.tokens.push(apiPath.split("/").pop());
        return jsonResponse(route, {});
      }
      if (apiPath.startsWith("/provenance/")) return jsonResponse(route, { provenance: [] });
      if (apiPath === "/whoami") return jsonResponse(route, { user_id: "u-1", username: "Liam" });
      if (apiPath === "/auth/session") return jsonResponse(route, { user: { id: "u-1", username: "Liam" } });
      return jsonResponse(route, {});
    }

    if (p.startsWith("/auth/")) {
      if (p === "/auth/oauth2/get-consents") {
        return jsonResponse(route, emptyAccount ? [] : ASSISTANTS.consents);
      }
      if (p === "/auth/oauth2/public-client") {
        const clientId = url.searchParams.get("client_id");
        const consent = ASSISTANTS.consents.find((c) => c.clientId === clientId);
        return jsonResponse(route, { client_name: consent?.clientName || clientId });
      }
      if (p === "/auth/oauth2/revoke-connection") {
        let id = null;
        try {
          id = JSON.parse(req.postData() || "{}").id;
        } catch {}
        revoked.oauth.push(id);
        return jsonResponse(route, {});
      }
      if (p === "/auth/token" || p.startsWith("/auth/get-session")) {
        return jsonResponse(route, { token: "jwt-test" });
      }
      return jsonResponse(route, {});
    }

    return route.continue();
  });
  return revoked;
}

async function auditGeometry(page, label, { mobile = false, ignore = [] } = {}) {
  const result = await page.evaluate(({ mobileMode, ignored }) => {
    const pillOffenders = [];
    const pillSelectors = [
      "button",
      "input",
      "textarea",
      "select",
      '[data-slot="badge"]',
      '[data-slot="select-trigger"]',
      '[data-slot="aligned-select-trigger"]',
      ".mygist-seg-thumb",
      ".mygist-tray-badge",
    ].join(",");
    document.querySelectorAll(pillSelectors).forEach((el) => {
      const s = getComputedStyle(el);
      if (s.display === "none" || s.visibility === "hidden") return;
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return;
      const br = parseFloat(s.borderTopLeftRadius) || 0;
      if (br >= 999 || (br >= rect.height / 2 && rect.height >= 18)) {
        pillOffenders.push(`${el.tagName}.${el.className}: radius=${s.borderTopLeftRadius} h=${rect.height}`);
      }
    });

    const overflow = Math.max(
      document.documentElement.scrollWidth - window.innerWidth,
      document.body ? document.body.scrollWidth - window.innerWidth : 0,
    );

    const smallTargets = [];
    if (mobileMode) {
      document.querySelectorAll("button, input:not([type='checkbox']), select").forEach((el) => {
        const s = getComputedStyle(el);
        if (s.display === "none" || s.visibility === "hidden") return;
        const rect = el.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) return;
        if (el.closest(".sr-only") || el.classList.contains("sr-only")) return;
        if (ignored.some((sel) => el.closest(sel))) return;
        if (rect.height < 43.5) {
          smallTargets.push(`${el.tagName}.${el.className.slice(0, 60)} (${rect.height.toFixed(1)}px)`);
        }
      });
    }
    return { pillOffenders, overflow, smallTargets };
  }, { mobileMode: mobile, ignored: ignore });

  assert(result.overflow <= 1, `[${label}] horizontal overflow ${result.overflow}px`);
  assert(
    result.pillOffenders.length === 0,
    `[${label}] pill geometry: ${result.pillOffenders.slice(0, 4).join("; ")}`,
  );
  if (mobile) {
    // Existing app controls not in PR 2 scope (e.g. small inline row controls)
    // are filtered only if they are tiny decorative bits; the core gates below
    // assert the redesigned surfaces directly.
    const offenders = result.smallTargets;
    assert(
      offenders.length === 0,
      `[${label}] mobile targets <44px: ${offenders.slice(0, 6).join("; ")}`,
    );
  }
  return result;
}

async function assertTokens(page, label, theme) {
  const expected =
    theme === "light"
      ? {
          fieldBg: "rgb(252, 251, 250)",
          fieldBorder: "rgb(221, 218, 213)",
          fieldBorderFocus: "rgb(61, 93, 219)",
          fieldBorderError: "rgb(202, 43, 43)",
          fieldText: "rgb(28, 25, 23)",
          placeholder: "rgb(112, 106, 102)",
          input: "rgb(152, 143, 139)",
        }
      : {
          fieldBg: "rgb(21, 21, 20)",
          fieldBorder: "rgb(46, 45, 42)",
          fieldBorderFocus: "rgb(88, 120, 250)",
          fieldBorderError: "rgb(232, 84, 84)",
          fieldText: "rgb(245, 245, 244)",
          placeholder: "rgb(154, 148, 144)",
          input: "rgb(104, 104, 100)",
        };
  const tokens = await page.evaluate(() => {
    const cs = getComputedStyle(document.documentElement);
    return {
      fieldBg: cs.getPropertyValue("--field-bg").trim(),
      fieldBorder: cs.getPropertyValue("--field-border").trim(),
      fieldBorderFocus: cs.getPropertyValue("--field-border-focus").trim(),
      fieldBorderError: cs.getPropertyValue("--field-border-error").trim(),
      fieldText: cs.getPropertyValue("--field-text").trim(),
      placeholder: cs.getPropertyValue("--field-placeholder").trim(),
      input: cs.getPropertyValue("--input").trim(),
      heightDesktop: cs.getPropertyValue("--field-height-desktop").trim(),
      heightMobile: cs.getPropertyValue("--field-height-mobile").trim(),
      fieldRadius: cs.getPropertyValue("--field-radius").trim(),
    };
  });
  assert(tokens.heightDesktop === "34px", `[${label}] --field-height-desktop=${tokens.heightDesktop}`);
  assert(tokens.heightMobile === "44px", `[${label}] --field-height-mobile=${tokens.heightMobile}`);
  const resolvedRadius = await page.evaluate(() => {
    const probe = document.createElement("div");
    probe.style.borderRadius = "var(--field-radius)";
    document.body.appendChild(probe);
    const value = getComputedStyle(probe).borderTopLeftRadius;
    probe.remove();
    return value;
  });
  assert(resolvedRadius === "6px", `[${label}] --field-radius resolved=${resolvedRadius}`);
  return { tokens, expected };
}

async function verifyTheme(browser, theme) {
  const consoleErrors = [];
  const pageErrors = [];
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("pageerror", (err) => pageErrors.push(err.message));

  await page.addInitScript((selectedTheme) => {
    localStorage.setItem(
      "mygist_config",
      JSON.stringify({ serverUrl: "/api", token: "test-token" }),
    );
    localStorage.setItem("mygist_theme", selectedTheme);
  }, theme);
  const revoked = await installMocks(page);

  // ===== Desktop 1440: Overview + Sidebar (MYGIST-31, MYGIST-34, MYGIST-36) =====
  await page.goto(`${BASE_URL}/app/#/overview`, { waitUntil: "domcontentloaded" });
  await page.getByText("Persona coverage").waitFor({ timeout: 10000 });
  await page.waitForTimeout(150);

  // G6 — Waiting toggle is removed; populated overview renders normally.
  assert(
    (await page.locator('[data-slot="overview-state-toggle"]').count()) === 0,
    `[${theme}/desktop] overview-state-toggle still present`,
  );
  assert(
    (await page.getByRole("button", { name: "Waiting", exact: true }).count()) === 0,
    `[${theme}/desktop] Waiting button still present`,
  );
  assert(
    (await page.locator('[data-slot="overview-waiting"]').count()) === 0,
    `[${theme}/desktop] waiting launchpad shown on populated account`,
  );

  // G1/G2 tokens
  const { tokens } = await assertTokens(page, `${theme}/desktop`, theme);
  if (theme === "light") {
    assert(tokens.fieldBorder === "#DDDAD5", `[light] --field-border=${tokens.fieldBorder}`);
    assert(tokens.fieldBorderFocus === "#3D5DDB", `[light] --field-border-focus=${tokens.fieldBorderFocus}`);
    assert(tokens.fieldBorderError === "#CA2B2B", `[light] --field-border-error=${tokens.fieldBorderError}`);
    assert(tokens.input === "#988F8B", `[light] --input=${tokens.input}`);
  } else {
    assert(tokens.fieldBorder === "#2E2D2A", `[dark] --field-border=${tokens.fieldBorder}`);
    assert(tokens.fieldBorderFocus === "#5878FA", `[dark] --field-border-focus=${tokens.fieldBorderFocus}`);
    assert(tokens.fieldBorderError === "#E85454", `[dark] --field-border-error=${tokens.fieldBorderError}`);
    assert(tokens.input === "#686864", `[dark] --input=${tokens.input}`);
  }

  const sidebar = page.locator('nav[data-slot="sidebar"]');
  assert((await sidebar.count()) === 1, `[${theme}] sidebar landmark missing`);
  assert(
    (await sidebar.getAttribute("aria-label")) === "Sections",
    `[${theme}] sidebar aria-label changed`,
  );
  assert(
    (await sidebar.getAttribute("data-guide")) === "sections",
    `[${theme}] sidebar data-guide changed`,
  );
  const expandedBox = await sidebar.boundingBox();
  assert(
    expandedBox && Math.abs(expandedBox.width - 248) <= 1,
    `[${theme}] expanded sidebar width ${expandedBox?.width} != 248`,
  );
  const sidebarStyles = await sidebar.evaluate((el) => {
    const s = getComputedStyle(el);
    return { position: s.position, top: s.top, radius: s.borderTopLeftRadius, bg: s.backgroundColor };
  });
  assert(sidebarStyles.position === "sticky", `[${theme}] sidebar not sticky (${sidebarStyles.position})`);
  assert(Math.abs(parseFloat(sidebarStyles.top) - 74) <= 1, `[${theme}] sidebar top ${sidebarStyles.top} != 74px`);
  assert(parseFloat(sidebarStyles.radius) === 12, `[${theme}] sidebar radius ${sidebarStyles.radius} != 12px`);
  const faders = await sidebar.locator('[data-pack-icon="faders"]').count();
  const gear = await sidebar.locator('[data-pack-icon="gear"]').count();
  assert(faders >= 1, `[${theme}] Preferences FadersIcon missing`);
  assert(gear >= 1, `[${theme}] Settings GearIcon missing`);

  await auditGeometry(page, `${theme}/desktop-1440-overview`, { mobile: false });
  await page.screenshot({
    path: path.join(SHOT_DIR, `01-overview-sidebar-expanded-${theme}-1440.png`),
    fullPage: false,
  });

  // Sidebar collapse via `[` + persistence + floating tooltip
  await page.locator("body").click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("[");
  await page.waitForTimeout(280);
  assert(
    (await sidebar.getAttribute("data-collapsed")) === "true",
    `[${theme}] '[' did not collapse sidebar`,
  );
  assert(
    (await page.evaluate(() => localStorage.getItem("mygist.sidebar.collapsed"))) === "true",
    `[${theme}] localStorage mygist.sidebar.collapsed not persisted`,
  );
  const collapsedBox = await sidebar.boundingBox();
  assert(
    collapsedBox && Math.abs(collapsedBox.width - 56) <= 1,
    `[${theme}] collapsed tray width ${collapsedBox?.width} != 56`,
  );
  const profileBtn = sidebar.getByRole("button", { name: "Profile", exact: true });

  // Hover intent opens after 160ms; leaving dismisses it immediately.
  const learningBtn = sidebar.getByRole("button", { name: "Learning log", exact: true });
  await learningBtn.hover();
  await page.waitForTimeout(220);
  assert(
    (await page.getByRole("tooltip").count()) === 1,
    `[${theme}] tray tooltip did not open on hover`,
  );
  await page.mouse.move(10, 400);
  await page.waitForTimeout(60);
  assert(
    (await page.getByRole("tooltip").count()) === 0,
    `[${theme}] tray tooltip did not dismiss on pointer leave`,
  );

  await profileBtn.focus();
  await page.waitForTimeout(50);
  const tooltip = page.getByRole("tooltip");
  assert((await tooltip.count()) === 1, `[${theme}] tray tooltip did not open on focus`);
  if (await tooltip.count()) {
    assert(
      (await tooltip.textContent()).includes("Profile"),
      `[${theme}] tray tooltip missing label`,
    );
    const ttBox = await tooltip.boundingBox();
    assert(ttBox && ttBox.x > collapsedBox.x + collapsedBox.width, `[${theme}] tray tooltip clipped/misplaced`);
  }
  await page.screenshot({
    path: path.join(SHOT_DIR, `02-sidebar-floating-tray-tooltip-${theme}-1440.png`),
    fullPage: false,
  });
  await page.keyboard.press("Escape");
  await page.waitForTimeout(50);
  assert((await page.getByRole("tooltip").count()) === 0, `[${theme}] Escape did not dismiss tooltip`);

  // Persisted collapsed state survives reload; expand via toggle button.
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.getByText("Persona coverage").waitFor({ timeout: 10000 });
  assert(
    (await sidebar.getAttribute("data-collapsed")) === "true",
    `[${theme}] collapsed state not restored after reload`,
  );

  // Shortcut ignored in form fields — verify on Profile input after expanding.
  await sidebar.getByRole("button", { name: "Expand sidebar" }).click();
  await page.waitForTimeout(260);
  assert(
    (await sidebar.getAttribute("data-collapsed")) === "false",
    `[${theme}] expand button did not expand sidebar`,
  );

  // ===== Profile: G1 tokens, heights, focus/error, shortcut guard =====
  await sidebar.getByRole("button", { name: "Profile", exact: true }).click();
  const nameInput = page.locator("input#profile--name");
  await nameInput.waitFor({ timeout: 10000 });
  await page.waitForTimeout(150);

  const inputMetrics = await nameInput.evaluate((el) => {
    const s = getComputedStyle(el);
    return {
      height: el.getBoundingClientRect().height,
      borderColor: s.borderTopColor,
      background: s.backgroundColor,
      radius: s.borderTopLeftRadius,
      color: s.color,
      fontSize: s.fontSize,
    };
  });
  assert(Math.abs(inputMetrics.height - 34) <= 1, `[${theme}] desktop input height ${inputMetrics.height} != 34`);
  assert(
    inputMetrics.borderColor === tokens_border(theme, "field-border"),
    `[${theme}] resting input border ${inputMetrics.borderColor} != --field-border`,
  );
  assert(
    inputMetrics.radius === "6px",
    `[${theme}] desktop input radius ${inputMetrics.radius} != 6px`,
  );
  assert(
    inputMetrics.background === tokens_bg(theme, "field-bg"),
    `[${theme}] resting input bg ${inputMetrics.background} != --field-bg`,
  );

  // `[` inside the focused input must NOT collapse the sidebar.
  await nameInput.click();
  await page.keyboard.press("[");
  await page.waitForTimeout(100);
  assert(
    (await sidebar.getAttribute("data-collapsed")) === "false",
    `[${theme}] '[' inside input collapsed sidebar`,
  );

  await nameInput.focus();
  await page.waitForTimeout(80);
  const focusedInput = await nameInput.evaluate((el) => {
    const s = getComputedStyle(el);
    return { borderColor: s.borderTopColor, boxShadow: s.boxShadow };
  });
  assert(
    focusedInput.borderColor === tokens_border(theme, "field-border-focus"),
    `[${theme}] focused input border ${focusedInput.borderColor} != --field-border-focus`,
  );
  assert(
    focusedInput.boxShadow.includes("rgb") || focusedInput.boxShadow.includes("rgba"),
    `[${theme}] focused input missing focus ring box-shadow`,
  );

  const bio = page.locator("textarea#profile--bio");
  assert((await bio.count()) === 1, `[${theme}] textarea#profile--bio missing`);
  if (await bio.count()) {
    const bioStyle = await bio.evaluate((el) => {
      const s = getComputedStyle(el);
      return { borderColor: s.borderTopColor, background: s.backgroundColor, radius: s.borderTopLeftRadius };
    });
    assert(
      bioStyle.borderColor === tokens_border(theme, "field-border"),
      `[${theme}] textarea resting border ${bioStyle.borderColor} != --field-border`,
    );
    assert(bioStyle.radius === "6px", `[${theme}] textarea radius ${bioStyle.radius} != 6px`);
  }

  // Invalid state uses --field-border-error / --field-ring-error.
  await nameInput.evaluate((el) => {
    el.setAttribute("aria-invalid", "true");
    el.focus();
  });
  await page.waitForTimeout(220);
  const invalidCheck = await nameInput.evaluate((el) => {
    const s = getComputedStyle(el);
    const out = { borderColor: s.borderTopColor, boxShadow: s.boxShadow };
    el.removeAttribute("aria-invalid");
    return out;
  });
  assert(
    invalidCheck.borderColor === tokens_border(theme, "field-border-error"),
    `[${theme}] invalid input border ${invalidCheck.borderColor} != --field-border-error`,
  );
  assert(
    invalidCheck.boxShadow.includes("rgba(202, 43, 43") ||
      invalidCheck.boxShadow.includes("rgba(232, 84, 84"),
    `[${theme}] invalid input ring missing --field-ring-error (${invalidCheck.boxShadow})`,
  );
  await page.waitForTimeout(220);

  // Legacy --input remains untouched on Checkbox / Switch (checked via CSS token).
  await auditGeometry(page, `${theme}/desktop-1440-profile`, { mobile: false });
  await page.screenshot({
    path: path.join(SHOT_DIR, `03-profile-field-tokens-${theme}-1440.png`),
    fullPage: false,
  });

  // Select trigger token check (Radix SelectTrigger on Goals add/edit form if present, else AlignedSelect in Assistants).
  // ===== Assistants (MYGIST-35) =====
  await sidebar.getByRole("button", { name: "Assistants", exact: true }).click();
  await page.getByText("35 connected assistants · 4 active · 9 idle · 22 never used").waitFor({
    timeout: 10000,
  });
  await page.waitForTimeout(120);

  const panel = page.locator('[data-slot="assistants-panel"]');
  assert((await panel.count()) === 1, `[${theme}] assistants panel missing`);
  assert(
    (await page.getByRole("button", { name: /Disconnect|Pause|Resume/i }).count()) === 0,
    `[${theme}] fake Disconnect/Pause controls still present`,
  );
  assert(
    (await page.getByRole("button", { name: /^Remove / }).count()) === 0,
    `[${theme}] fake Remove control still present`,
  );
  assert(
    (await page.getByRole("combobox", { name: /Autonomy mode for/i }).count()) === 0,
    `[${theme}] per-card Autonomy dropdown still present`,
  );
  assert(
    (await page.getByText("Disconnect pauses access").count()) === 0,
    `[${theme}] repeated fake consequence copy still present`,
  );

  const claudeGroup = page.getByRole("region", { name: "Claude Code (mygist) group" });
  assert((await claudeGroup.count()) === 1, `[${theme}] Claude Code family group missing`);
  assert(
    (await claudeGroup.locator('[data-slot="assistant-row"]').count()) === 6,
    `[${theme}] expected 6 visible Claude rows (12 unused capped)`,
  );
  await claudeGroup.getByRole("button", { name: /Show 12 never-used Claude Code \(mygist\) grants/ }).click();
  assert(
    (await claudeGroup.locator('[data-slot="assistant-row"]').count()) === 18,
    `[${theme}] unused expander did not reveal all 18 Claude rows`,
  );
  assert((await page.getByText("Legacy").count()) >= 1, `[${theme}] Legacy status missing`);

  const rowHeight = await claudeGroup
    .locator('[data-slot="assistant-row"] .mygist-asst-row-btn')
    .first()
    .evaluate((el) => el.getBoundingClientRect().height);
  assert(
    rowHeight >= 49 && rowHeight <= 56,
    `[${theme}] desktop assistant row height ${rowHeight} not compact ~50px`,
  );

  // Search + status filter + Recent flat toggle
  const search = page.getByRole("searchbox", { name: "Filter connected assistants" });
  const searchMetrics = await search.evaluate((el) => {
    const s = getComputedStyle(el);
    return { height: el.getBoundingClientRect().height, borderColor: s.borderTopColor, bg: s.backgroundColor };
  });
  assert(Math.abs(searchMetrics.height - 34) <= 1, `[${theme}] search height ${searchMetrics.height} != 34`);
  assert(
    searchMetrics.borderColor === tokens_border(theme, "field-border"),
    `[${theme}] search border ${searchMetrics.borderColor} != --field-border`,
  );
  await search.fill("Bearer");
  assert(
    (await page.getByRole("region", { name: "Claude Code (mygist) group" }).count()) === 0,
    `[${theme}] search did not filter families`,
  );
  assert(
    (await page.getByRole("region", { name: "Bearer tokens group" }).count()) === 1,
    `[${theme}] search did not find Bearer tokens`,
  );
  await search.fill("");

  await page.getByRole("button", { name: /^Unused/ }).click();
  assert(
    (await panel.locator('[data-slot="assistant-row"]').count()) === 22,
    `[${theme}] Unused filter did not show 22 rows`,
  );
  await page.getByRole("button", { name: /^All/ }).click();
  await page.getByRole("button", { name: "Recent", exact: true }).click();
  assert(
    (await panel.locator('[data-slot="assistant-list"][data-view="recent"], [data-slot="assistants-list"][data-view="recent"]').count()) === 1,
    `[${theme}] Recent flat view not active`,
  );
  assert(
    (await panel.locator('[data-slot="assistant-row"]').count()) === 35,
    `[${theme}] Recent view should show all 35 rows`,
  );
  await page.getByRole("button", { name: "Grouped", exact: true }).click();

  // Scope matrix toggle
  const scopeBtn = page.getByRole("button", { name: "Scope matrix", exact: true });
  assert((await scopeBtn.getAttribute("aria-expanded")) === "false", `[${theme}] Scope matrix should start collapsed`);
  assert(
    (await page.getByRole("region", { name: "Effective Scope to Tool Matrix" }).count()) === 0,
    `[${theme}] Scope matrix rendered while collapsed`,
  );
  await scopeBtn.click();
  const matrix = page.getByRole("region", { name: "Effective Scope to Tool Matrix" });
  assert((await matrix.count()) === 1, `[${theme}] Scope matrix did not open`);
  assert((await matrix.getByText("Browser only").count()) === 1, `[${theme}] Scope matrix missing Quarantine browser-only row`);
  await scopeBtn.click();

  // Expand a row, verify detail + hold-to-revoke; open matrix for screenshot
  const firstRow = claudeGroup.locator('[data-slot="assistant-row"]').first();
  await firstRow.locator("button[aria-expanded]").click();
  const detail = firstRow.locator('[data-slot="assistant-detail"]');
  assert((await detail.count()) === 1, `[${theme}] assistant inline detail did not open`);
  const holdBtn = detail.getByRole("button", { name: /Hold for 1\.2 seconds to revoke OAuth consent for Claude Code/ });
  assert((await holdBtn.count()) === 1, `[${theme}] Hold-to-Confirm revoke button missing`);
  const holdHeight = await holdBtn.evaluate((el) => el.getBoundingClientRect().height);
  assert(Math.abs(holdHeight - 34) <= 1, `[${theme}] desktop hold button height ${holdHeight} != 34`);
  await scopeBtn.click();

  // Select trigger tokens (AlignedSelect shares .mygist-select-trigger with SelectTrigger)
  const alignedTrigger = panel.locator('[data-slot="aligned-select-trigger"]').first();
  await alignedTrigger.scrollIntoViewIfNeeded();
  await page.waitForTimeout(180);
  const triggerMetrics = await alignedTrigger.evaluate((el) => {
    const s = getComputedStyle(el);
    return { height: el.getBoundingClientRect().height, borderColor: s.borderTopColor, bg: s.backgroundColor };
  });
  assert(Math.abs(triggerMetrics.height - 34) <= 1, `[${theme}] desktop select trigger height ${triggerMetrics.height} != 34`);
  assert(
    triggerMetrics.borderColor === tokens_border(theme, "field-border"),
    `[${theme}] resting select trigger border ${triggerMetrics.borderColor} != --field-border`,
  );
  assert(
    triggerMetrics.bg === tokens_bg(theme, "field-bg"),
    `[${theme}] resting select trigger bg ${triggerMetrics.bg} != --field-bg`,
  );
  await panel.scrollIntoViewIfNeeded();
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(100);
  await page.waitForTimeout(100);
  await auditGeometry(page, `${theme}/desktop-1440-assistants`, { mobile: false });
  await page.screenshot({
    path: path.join(SHOT_DIR, `04-assistants-35-${theme}-1440.png`),
    fullPage: false,
  });

  // 1.2s hold-to-confirm sends the real server revoke request (early release does not).
  await holdBtn.hover();
  await page.mouse.down();
  await page.waitForTimeout(500);
  await page.mouse.up();
  await page.waitForTimeout(120);
  assert(revoked.oauth.length === 0, `[${theme}] early release still revoked OAuth consent`);
  await holdBtn.hover();
  await page.mouse.down();
  await page.waitForTimeout(1350);
  await page.mouse.up();
  await page.waitForTimeout(350);
  assert(revoked.oauth.length === 1, `[${theme}] full 1.2s hold did not call revoke-connection (${revoked.oauth.length})`);

  await ctx.close();

  // ===== Empty-account Overview: automatic waiting launcher (MYGIST-31/G6) =====
  if (theme === "light") {
    const emptyCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const emptyPage = await emptyCtx.newPage();
    emptyPage.on("console", (msg) => { if (msg.type() === "error") consoleErrors.push(msg.text()); });
    emptyPage.on("pageerror", (err) => pageErrors.push(err.message));
    await emptyPage.addInitScript(() => {
      localStorage.setItem("mygist_config", JSON.stringify({ serverUrl: "/api", token: "test-token" }));
      localStorage.setItem("mygist_theme", "light");
    });
    await installMocks(emptyPage, { emptyAccount: true });
    await emptyPage.goto(`${BASE_URL}/app/#/overview`, { waitUntil: "domcontentloaded" });
    await emptyPage.getByText("Import memories or connect an assistant to get started.").waitFor({ timeout: 10000 });
    assert(
      (await emptyPage.locator('[data-slot="overview-waiting"]').count()) === 1,
      "[light/empty] automatic overview-waiting launchpad missing",
    );
    assert(
      (await emptyPage.locator('[data-slot="overview-state-toggle"]').count()) === 0,
      "[light/empty] overview-state-toggle still present",
    );
    await emptyCtx.close();
  }

  // ===== Reduced motion (G8) =====
  if (theme === "light") {
    const rmCtx = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      reducedMotion: "reduce",
    });
    const rmPage = await rmCtx.newPage();
    rmPage.on("console", (msg) => { if (msg.type() === "error") consoleErrors.push(msg.text()); });
    rmPage.on("pageerror", (err) => pageErrors.push(err.message));
    await rmPage.addInitScript(() => {
      localStorage.setItem("mygist_config", JSON.stringify({ serverUrl: "/api", token: "test-token" }));
      localStorage.setItem("mygist_theme", "light");
    });
    await installMocks(rmPage);
    await rmPage.goto(`${BASE_URL}/app/#/overview`, { waitUntil: "domcontentloaded" });
    await rmPage.getByText("Persona coverage").waitFor({ timeout: 10000 });
    const rmStyles = await rmPage.locator('nav[data-slot="sidebar"]').evaluate((el) => {
      const s = getComputedStyle(el);
      return { transitionDuration: s.transitionDuration };
    });
    assert(
      rmStyles.transitionDuration.split(",").every((d) => parseFloat(d) === 0),
      `[reduced-motion] sidebar transition not instant: ${rmStyles.transitionDuration}`,
    );
    const rmCenter = await rmPage.locator(".mygist-asst-row-wrap").count();
    assert(rmCenter === 0, "[reduced-motion] unexpected assistants row on overview");
    await rmPage.locator("body").click({ position: { x: 5, y: 5 } });
    await rmPage.keyboard.press("[");
    await rmPage.waitForTimeout(30);
    assert(
      (await rmPage.locator('nav[data-slot="sidebar"]').getAttribute("data-collapsed")) === "true",
      "[reduced-motion] sidebar collapse did not settle immediately",
    );
    await rmCtx.close();
  }

  // ===== Mobile 390px & 320px (G4, G5, G8) =====
  for (const vw of [390, 320]) {
    const mCtx = await browser.newContext({
      viewport: { width: vw, height: 844 },
      hasTouch: true,
      isMobile: true,
    });
    const mPage = await mCtx.newPage();
    mPage.on("console", (msg) => { if (msg.type() === "error") consoleErrors.push(msg.text()); });
    mPage.on("pageerror", (err) => pageErrors.push(err.message));
    await mPage.addInitScript((selectedTheme) => {
      localStorage.setItem("mygist_config", JSON.stringify({ serverUrl: "/api", token: "test-token" }));
      localStorage.setItem("mygist_theme", selectedTheme);
    }, theme);
    await installMocks(mPage);

    // Overview mobile: desktop rail hidden, mobile tab bar present, no overflow
    await mPage.goto(`${BASE_URL}/app/#/overview`, { waitUntil: "domcontentloaded" });
    await mPage.getByText("Persona coverage").waitFor({ timeout: 10000 });
    await mPage.waitForTimeout(150);
    const railDisplay = await mPage.locator('nav[data-slot="sidebar"]').evaluate((el) => getComputedStyle(el).display);
    assert(railDisplay === "none", `[${theme}/mobile-${vw}] desktop sidebar visible on mobile (${railDisplay})`);
    assert(
      (await mPage.locator('nav[data-slot="mobile-tab-bar"]').count()) === 1,
      `[${theme}/mobile-${vw}] MobileTabBar missing`,
    );
    await auditGeometry(mPage, `${theme}/mobile-${vw}-overview`, {
      mobile: true,
      ignore: ['[data-slot="stat-grid"]'], // pre-existing thin concentration chart bars
    });
    if (vw === 390 || theme === "light") {
      await mPage.screenshot({
        path: path.join(SHOT_DIR, `05-overview-mobile-${theme}-${vw}.png`),
        fullPage: false,
      });
    }

    // Profile mobile: input 44px + 16px font
    await mPage.goto(`${BASE_URL}/app/#/profile`, { waitUntil: "domcontentloaded" });
    await mPage.locator("input#profile--name").waitFor({ timeout: 10000 });
    await mPage.waitForTimeout(150);
    const mInput = await mPage.locator("input#profile--name").evaluate((el) => {
      const s = getComputedStyle(el);
      return { h: el.getBoundingClientRect().height, fs: s.fontSize, border: s.borderTopColor };
    });
    assert(Math.abs(mInput.h - 44) <= 1, `[${theme}/mobile-${vw}] input height ${mInput.h} != 44`);
    assert(mInput.fs === "16px", `[${theme}/mobile-${vw}] input font-size ${mInput.fs} != 16px`);
    assert(
      mInput.border === tokens_border(theme, "field-border"),
      `[${theme}/mobile-${vw}] mobile input border ${mInput.border} != --field-border`,
    );
    await auditGeometry(mPage, `${theme}/mobile-${vw}-profile`, {
      mobile: true,
      ignore: ["[data-row-idx] button[aria-expanded]"], // pre-existing ListRenderer inner row toggle
    });
    if (vw === 390) {
      await mPage.screenshot({
        path: path.join(SHOT_DIR, `06-profile-mobile-${theme}-${vw}.png`),
        fullPage: false,
      });
    }

    // Assistants mobile: tap mobile MCP tab -> Assistants sheet item -> ledger
    await mPage.goto(`${BASE_URL}/app/#/overview`, { waitUntil: "domcontentloaded" });
    await mPage.getByText("Persona coverage").waitFor({ timeout: 10000 });
    await mPage.getByRole("button", { name: "MCP", exact: true }).click();
    await mPage.getByRole("dialog").getByRole("button", { name: /Assistants/ }).click();
    await mPage.getByText("35 connected assistants · 4 active · 9 idle · 22 never used").waitFor({ timeout: 10000 });
    await mPage.waitForTimeout(150);

    const mSearch = mPage.getByRole("searchbox", { name: "Filter connected assistants" });
    const mSearchH = await mSearch.evaluate((el) => el.getBoundingClientRect().height);
    assert(Math.abs(mSearchH - 44) <= 1, `[${theme}/mobile-${vw}] search height ${mSearchH} != 44`);

    const mRowH = await mPage
      .locator('[data-slot="assistant-row"] .mygist-asst-row-btn')
      .first()
      .evaluate((el) => el.getBoundingClientRect().height);
    assert(mRowH >= 57.5, `[${theme}/mobile-${vw}] assistant row height ${mRowH} < 58`);

    // Expand first row and verify mobile detail + 44px hold button
    const mFirstRow = mPage.locator('[data-slot="assistant-row"]').first();
    await mFirstRow.locator("button[aria-expanded]").click();
    const mHold = mFirstRow.getByRole("button", { name: /Hold for 1\.2 seconds to revoke/ });
    const mHoldH = await mHold.evaluate((el) => el.getBoundingClientRect().height);
    assert(mHoldH >= 43.5, `[${theme}/mobile-${vw}] hold button height ${mHoldH} < 44`);

    await auditGeometry(mPage, `${theme}/mobile-${vw}-assistants`, {
      mobile: true,
      ignore: [".driver-hint", ".driver-popover"], // driver.js onboarding hint chrome
    });
    // Scope badge must never collide with the timestamp column; narrow phones
    // stack the timestamp onto its own row (or keep >=8px horizontal gap).
    const layoutCollisions = await mPage.evaluate(() => {
      const bad = [];
      document.querySelectorAll('[data-slot="assistant-row"]').forEach((row) => {
        const scopeCol = row.querySelector(".mygist-asst-scope-col");
        const lastCol = row.querySelector(".mygist-asst-last");
        if (!scopeCol || !lastCol) return;
        const badge = scopeCol.querySelector('[data-slot="badge"]') || scopeCol;
        const s = badge.getBoundingClientRect();
        const l = lastCol.getBoundingClientRect();
        if (s.width === 0 || l.width === 0) return;
        const verticallyOverlapping = Math.min(s.bottom, l.bottom) - Math.max(s.top, l.top) > 1;
        if (verticallyOverlapping && s.right + 8 > l.left) {
          bad.push(
            `${row.getAttribute("data-assistant-uid")}: scope.right=${s.right.toFixed(1)} last.left=${l.left.toFixed(1)}`,
          );
        }
        const rowRect = row.querySelector(".mygist-asst-row-btn").getBoundingClientRect();
        if (s.right > rowRect.right + 0.5) {
          bad.push(`${row.getAttribute("data-assistant-uid")}: scope overflows row (${s.right.toFixed(1)} > ${rowRect.right.toFixed(1)})`);
        }
      });
      return bad;
    });
    assert(
      layoutCollisions.length === 0,
      `[${theme}/mobile-${vw}] assistant row overlap: ${layoutCollisions.slice(0, 4).join("; ")}`,
    );
    // Status-filter and layout-view segmented bars must have 0px horizontal overflow.
    const filterOverflow = await mPage.evaluate(() => {
      const bad = [];
      const vwWidth = document.documentElement.clientWidth;
      for (const selector of [
        '[aria-label="Filter by connection status"]',
        '[aria-label="Assistants layout view"]',
      ]) {
        const group = document.querySelector(selector);
        if (!group) continue;
        const gRect = group.getBoundingClientRect();
        if (group.scrollWidth > group.clientWidth + 0.5 || gRect.right > vwWidth + 0.5) {
          bad.push(`${selector}: scroll=${group.scrollWidth}/${group.clientWidth} right=${gRect.right.toFixed(1)}/${vwWidth}`);
        }
        group.querySelectorAll("button").forEach((btn) => {
          const bRect = btn.getBoundingClientRect();
          if (btn.scrollWidth > btn.clientWidth + 0.5 || bRect.right > gRect.right + 0.5) {
            bad.push(`${btn.textContent.trim()}: ${btn.scrollWidth} > ${btn.clientWidth}`);
          }
        });
      }
      return bad;
    });
    assert(
      filterOverflow.length === 0,
      `[${theme}/mobile-${vw}] status filter label overflow: ${filterOverflow.join("; ")}`,
    );
    // Core Phase 13 assistants controls meet 44px mobile touch targets.
    for (const buttonName of [/^All/, /^Active/, /^Idle/, /^Unused/, /^Grouped$/, /^Recent$/, /^Scope matrix$/, /^Connect assistant$/]) {
      const btn = mPage.getByRole("button", { name: buttonName }).first();
      if ((await btn.count()) > 0) {
        const h = await btn.evaluate((el) => el.getBoundingClientRect().height);
        assert(h >= 43.5, `[${theme}/mobile-${vw}] assistants control "${buttonName}" height ${h} < 44`);
      }
    }
    // Position the status filter bar just below the 60px sticky header so both
    // the filter bar and the expanded first assistant row are clearly visible.
    await mPage.evaluate(() => {
      const filterBar = document.querySelector('[aria-label="Filter by connection status"]');
      if (filterBar) {
        const y = filterBar.getBoundingClientRect().top + window.scrollY - 72;
        window.scrollTo(0, Math.max(0, y));
      }
    });
    await mPage.waitForTimeout(120);
    await mPage.screenshot({
      path: path.join(SHOT_DIR, `07-assistants-mobile-${theme}-${vw}.png`),
      fullPage: false,
    });
    const mAligned = mPage.locator('[data-slot="aligned-select-trigger"]').first();
    await mAligned.scrollIntoViewIfNeeded();
    await mPage.waitForTimeout(180);
    const mTrigger = await mAligned.evaluate((el) => {
      const s = getComputedStyle(el);
      return { height: el.getBoundingClientRect().height, borderColor: s.borderTopColor };
    });
    assert(
      Math.abs(mTrigger.height - 44) <= 1,
      `[${theme}/mobile-${vw}] select trigger height ${mTrigger.height} != 44`,
    );
    assert(
      mTrigger.borderColor === tokens_border(theme, "field-border"),
      `[${theme}/mobile-${vw}] select trigger border ${mTrigger.borderColor} != --field-border`,
    );

    await mCtx.close();
  }

  assert(consoleErrors.length === 0, `[${theme}] console errors: ${consoleErrors.slice(0, 5).join(" | ")}`);
  assert(pageErrors.length === 0, `[${theme}] page errors: ${pageErrors.slice(0, 5).join(" | ")}`);
}

function tokens_border(theme, kind) {
  if (kind === "field-border") return theme === "light" ? "rgb(221, 218, 213)" : "rgb(46, 45, 42)";
  if (kind === "field-border-focus") return theme === "light" ? "rgb(61, 93, 219)" : "rgb(88, 120, 250)";
  if (kind === "field-border-error") return theme === "light" ? "rgb(202, 43, 43)" : "rgb(232, 84, 84)";
  return "";
}
function tokens_bg(theme, kind) {
  if (kind === "field-bg") return theme === "light" ? "rgb(252, 251, 250)" : "rgb(21, 21, 20)";
  return "";
}

const browser = await chromium.launch({ headless: true });
try {
  await verifyTheme(browser, "light");
  await verifyTheme(browser, "dark");
} finally {
  await browser.close();
}

if (failures.length > 0) {
  console.error(`\nPHASE 13 APP VERIFICATION FAILED (${failures.length}):`);
  for (const f of failures) console.error(" -", f);
  process.exit(1);
}
console.log("\nPHASE 13 APP VERIFICATION PASSED — Gates G1-G6 + G8 (Light & Dark, 1440/390/320).");
