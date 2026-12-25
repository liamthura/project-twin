/**
 * Which server this UI talks to.
 *
 * The prototype leads with MyGist Cloud. That reproduces a bug this code already
 * fixed once: the old panel selected Cloud whenever there was no saved config,
 * while getApiBase() with no config returns /api -- the origin that served the
 * page. On a self-hosted instance it therefore claimed to be talking to the
 * cloud while talking to itself, and printed the contradiction two panels below.
 * WelcomeAuth.jsx documents the same mistake on the sign-up path, where it sent
 * self-hosters' registrations to a host their browser then refused.
 *
 * So this leads with the instance that served the page. MyGist Cloud is what
 * that resolves to when the serving origin IS the cloud, and it stays available
 * as a preset for the case api.js describes: running this UI somewhere other
 * than the server it talks to.
 *
 * Reset signs you out, and says so. A token in the config belongs to the server
 * being left behind, and it has always been cleared -- "Reset to Default" just
 * never mentioned it.
 */
import { useEffect, useState } from "react";
import {
  CheckIcon,
  CircleNotchIcon,
  WifiHighIcon,
  XIcon,
} from "@phosphor-icons/react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  CLOUD_API_URL,
  getConfig,
  saveConfig,
  clearConfig,
  testConnection,
  whoami,
  getApiBase,
  getInstanceEgress,
} from "@/lib/api.js";
import { signOut } from "@/lib/session.js";

const EGRESS_ROWS = [
  { key: "embeddings", label: "Embeddings" },
  { key: "routing_fill", label: "Routing & field fill" },
  { key: "email", label: "Email" },
];

export function ServerPanel({ isSignedIn, onConnectionChange, onClose }) {
  // A saved serverUrl means someone deliberately pointed this UI elsewhere.
  // Anything else -- no config at all -- means the origin that served this page,
  // which is what getApiBase() already returns.
  const saved = getConfig();
  const [custom, setCustom] = useState(() => !!saved?.serverUrl);
  const [url, setUrl] = useState(saved?.serverUrl || "");
  const [token, setToken] = useState(saved?.token || "");
  const [showToken, setShowToken] = useState(false);
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState(null);
  const [resetting, setResetting] = useState(false);
  const [egress, setEgress] = useState(null);

  useEffect(() => {
    if (!isSignedIn) {
      setEgress(null);
      return;
    }
    let cancelled = false;
    getInstanceEgress()
      .then((data) => {
        if (!cancelled && data && typeof data === "object") setEgress(data);
      })
      .catch(() => {
        if (!cancelled) setEgress(null);
      });
    return () => {
      cancelled = true;
    };
  }, [isSignedIn]);

  const handleTest = async () => {
    if (!url) {
      setResult({ ok: false, message: "Server URL is required" });
      return;
    }

    setTesting(true);
    setResult(null);
    try {
      await testConnection(url, token);
      try {
        const me = await whoami(url, token);
        setResult({ ok: true, message: `Connected as ${me.username}` });
      } catch {
        setResult({
          ok: true,
          message: "Server reachable, but the token is missing or invalid.",
        });
      }
    } catch (error) {
      setResult({ ok: false, message: error.message });
    } finally {
      setTesting(false);
    }
  };

  const handleSave = () => {
    if (url) saveConfig({ serverUrl: url, token });
    else clearConfig();
    onConnectionChange?.();
    onClose();
  };

  const handleReset = async () => {
    setResetting(true);
    try {
      // The token in the config belongs to the server being left behind, and
      // the session cookie is HttpOnly, so only the service can revoke it.
      await signOut();
      clearConfig();
      setCustom(false);
      setUrl("");
      setToken("");
      setResult(null);
      onConnectionChange?.();
    } finally {
      setResetting(false);
    }
  };

  const isZeroEgress =
    egress && EGRESS_ROWS.every(({ key }) => !egress[key] || egress[key] === "none");

  const egressCard = egress ? (
    <div className="space-y-2.5 rounded-lg border border-border bg-card p-3.5" data-testid="egress-ledger">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1 space-y-0.5">
          <p className="text-sm font-medium text-foreground">External egress</p>
          <p className="text-xs text-muted-foreground">
            External services configured to receive persona data.
          </p>
        </div>
        {isZeroEgress ? (
          <Badge variant="verdigris" mark className="shrink-0">
            Zero egress
          </Badge>
        ) : (
          <Badge variant="warning" mark className="shrink-0">
            External active
          </Badge>
        )}
      </div>
      <dl className="space-y-1.5 border-t border-border pt-2 text-xs">
        {EGRESS_ROWS.map(({ key, label }) => {
          const val = egress[key] || "none";
          return (
            <div key={key} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
              <dt className="shrink-0 text-muted-foreground">{label}</dt>
              <dd className="min-w-0 break-all font-mono text-foreground">{val}</dd>
            </div>
          );
        })}
      </dl>
    </div>
  ) : null;

  if (!custom) {
    return (
      <div className="space-y-3">
        <div className="space-y-1 rounded-lg border p-3">
          <p className="text-sm font-medium">This instance</p>
          <p className="break-all font-mono text-xs text-muted-foreground">
            {getApiBase()}
          </p>
          <p className="text-xs text-muted-foreground">
            The app and the API it talks to are served from here.
          </p>
        </div>
        {egressCard}
        <Button
          variant="link"
          className="h-auto p-0 text-xs"
          onClick={() => setCustom(true)}
        >
          Use a custom server
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <Label htmlFor="server-url">Server URL</Label>
        <Input
          id="server-url"
          placeholder="https://your-mygist-server.com/api"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
        />
        <p className="text-xs text-muted-foreground">
          Full URL to the MyGist API, including /api.
        </p>
        <Button
          variant="link"
          className="h-auto p-0 text-xs"
          onClick={() => setUrl(CLOUD_API_URL)}
        >
          Use MyGist Cloud
        </Button>
      </div>

      {/* Only without a credential. This is the recovery path: a session that
          has stopped working, or a UI pointed at a server it cannot hold a
          cookie for. */}
      {!isSignedIn && (
        <div className="space-y-2">
          <Label htmlFor="server-token">API token</Label>
          <div className="flex gap-2">
            <Input
              id="server-token"
              type={showToken ? "text" : "password"}
              placeholder="Your access token"
              value={token}
              onChange={(e) => setToken(e.target.value)}
              className="flex-1"
            />
            <Button
              type="button"
              variant="outline"
              onClick={() => setShowToken((v) => !v)}
              className="shrink-0"
            >
              {showToken ? "Hide" : "Show"}
            </Button>
          </div>
        </div>
      )}

      {result && (
        <div
          role={result.ok ? "status" : "alert"}
          className={`flex items-center gap-2 rounded-lg p-3 text-sm ${
            result.ok
              ? "bg-accent text-accent-foreground"
              : "border border-destructive-border bg-destructive-tint text-destructive-ink"
          }`}
        >
          {result.ok ? (
            <CheckIcon size={16} weight="regular" className="shrink-0" aria-hidden="true" />
          ) : (
            <XIcon size={16} weight="regular" className="shrink-0" aria-hidden="true" />
          )}
          <span className="min-w-0 break-words">{result.message}</span>
        </div>
      )}

      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
        <Button variant="secondary" onClick={handleTest} disabled={testing} className="w-full sm:w-auto">
          {testing ? (
            <>
              <CircleNotchIcon size={16} weight="regular" className="animate-spin" aria-hidden="true" />
              Testing…
            </>
          ) : (
            <>
              <WifiHighIcon size={16} weight="regular" aria-hidden="true" />
              Test connection
            </>
          )}
        </Button>
        <Button onClick={handleSave} className="w-full sm:w-auto">Save</Button>
      </div>

      <div className="border-t pt-3">
        <Button
          variant="secondary"
          size="sm"
          onClick={handleReset}
          disabled={resetting}
          className="w-full sm:w-auto"
        >
          {resetting ? (
            <CircleNotchIcon size={16} weight="regular" className="animate-spin" aria-hidden="true" />
          ) : (
            "Reset to this instance"
          )}
        </Button>
        <p className="mt-1.5 text-xs text-muted-foreground">
          Clears the custom server and signs you out.
        </p>
      </div>
      {egressCard}
    </div>
  );
}
