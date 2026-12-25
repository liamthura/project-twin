/**
 * The slimmed Settings page tabs (#/settings/<tab>) — MYGIST-27 Wave 2.
 *
 * Connections (OAuth apps + tokens) and Data (Prime, Bring-Your-Memory, Cards,
 * Backups, Integrity Log) moved into the MCP Control Room (#/mcp/assistants,
 * #/mcp/portability, #/mcp/trust). Legacy URLs redirect via routes.js.
 */
export const SETTINGS_TABS = [
  { id: "account", label: "Account" },
  { id: "sections", label: "Sections" },
  { id: "server", label: "Server" },
];

const MOVED = {
  history: "account",
};

export function defaultTab() {
  return "account";
}

/** The tab a requested id opens. Unknown ids, and none, open the default. */
export function resolveTab(id) {
  const tab = MOVED[id] || id;
  return SETTINGS_TABS.some((t) => t.id === tab) ? tab : defaultTab();
}
