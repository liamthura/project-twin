/**
 * Slim Settings page (#/settings/account | sections | server) — MYGIST-27 Wave 2.
 *
 * Connections, tokens, cards, and backups now live in MCP Control Room
 * (#/mcp/assistants, #/mcp/portability, #/mcp/trust). Legacy Settings routes
 * redirect cleanly in App.jsx via resolveLegacySettingsRedirect.
 */
import { useEffect, useState } from "react";

import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { whoami } from "@/lib/api.js";
import { SETTINGS_TABS, resolveTab } from "./settingsTabs.js";
import { AccountPanel } from "./AccountPanel";
import { SectionsPanel } from "./SectionsPanel";
import { ServerPanel } from "./ServerPanel";

const VERSION =
  typeof __APP_VERSION__ === "undefined" ? null : `v${__APP_VERSION__} (${__APP_COMMIT__})`;

export function SettingsPage({
  tab,
  onTabChange,
  isAutosaveEnabled = true,
  onAutosaveChange = () => {},
  healthDigestEmail = false,
  onHealthDigestEmailChange,
  disabledSections = [],
  packs = [],
  onTogglePack,
  onConnectionChange,
  addEmailRequest = 0,
}) {
  const active = resolveTab(tab);
  const [username, setUsername] = useState(null);

  useEffect(() => {
    let cancelled = false;
    whoami()
      .then((me) => {
        if (!cancelled) setUsername(me.username || "your account");
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div data-slot="settings-page" className="space-y-6">
      <div className="space-y-1">
        <h1 className="text-[22px] font-semibold leading-[1.25] tracking-[-0.025em] text-foreground">
          Settings
        </h1>
        <p className="max-w-prose text-[13.5px] text-muted-foreground">
          Manage your account, persona sections, and server connection.
        </p>
      </div>

      <Tabs value={active} onValueChange={onTabChange}>
        <TabsList className="flex-nowrap">
          {SETTINGS_TABS.map((t) => (
            <TabsTrigger
              key={t.id}
              value={t.id}
              className="px-3 max-md:min-h-[44px] sm:px-4"
            >
              {t.label}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>

      <div className="max-w-2xl">
        {active === "account" && (
          <AccountPanel
            isOpen
            username={username}
            isAutosaveEnabled={isAutosaveEnabled}
            onAutosaveChange={onAutosaveChange}
            healthDigestEmail={healthDigestEmail}
            onHealthDigestEmailChange={onHealthDigestEmailChange}
            disabledSections={disabledSections}
            version={VERSION}
            addEmailRequest={addEmailRequest}
            onSignedOut={() => onConnectionChange?.()}
          />
        )}
        {active === "sections" && (
          <SectionsPanel packs={packs} onTogglePack={onTogglePack} />
        )}
        {active === "server" && (
          <ServerPanel
            isSignedIn
            onConnectionChange={onConnectionChange}
            onClose={() => {}}
          />
        )}
      </div>
    </div>
  );
}
