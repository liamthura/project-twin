/**
 * Connected applications -- the other half of the consent screen.
 *
 * Consent.jsx hands out access; this is where it comes back. That is why it
 * ships in the same feature rather than "later": access you can see but
 * cannot withdraw is the part that ages badly.
 *
 * Revoking here marks the connection's refresh tokens revoked and then
 * deletes the consent -- in that order, and both, because Better Auth's
 * refresh grant validates the token row and never reads the consent one.
 * Deleting the consent alone would hide the connection from this screen while
 * leaving it able to mint access tokens for another thirty days.
 *
 * What that still cannot reach is an access token already issued and in
 * flight: it is a signed artifact the auth service does not track, so it keeps
 * working until it expires on its own (up to ten minutes). That has to be said
 * plainly, not implied away: "revoked" reading as an instant cutoff when it
 * isn't is exactly the kind of gap that erodes trust in the control.
 *
 * Presentational only: `grants` and `onRevoke` are handed in as props so
 * this can be rendered and asserted on without a network (see
 * ConnectedApps.test.jsx). settings/AppsPanel.jsx is what actually calls
 * listConnectedApps()/revokeConnectedApp() and wires this up to the API.
 *
 * `grants` is the already-normalised shape AppsPanel produces from
 * GET /oauth2/get-consents:
 *   { id, clientName, scopes: string[] }
 *
 * There is no "last used" here, and there was: the consent row carries only
 * id, clientId, scopes and timestamps of its own creation, and the auth
 * service exposes nothing else. The row rendered `grant.lastUsedAt`, which
 * nothing ever set, so it never appeared. Showing `updatedAt` in its place
 * would have been worse than showing nothing -- it moves when consent is
 * re-granted, not when the connection is used, so it would have answered
 * "is this still in use?" with a confidently wrong date.
 */
import { useState } from "react";
import { Loader2 } from "lucide-react";

import { Button } from "@/components/ui/button";
// Read is the floor for every grant (Consent.jsx never lets it be declined),
// so the row below lists it unconditionally rather than checking `scopes`.
import { SCOPE_LABELS } from "@/lib/scopes.js";

export default function ConnectedApps({ grants, onRevoke }) {
  const [confirmId, setConfirmId] = useState(null);
  const [revokingId, setRevokingId] = useState(null);

  const handleRevoke = async (id) => {
    setRevokingId(id);
    try {
      await onRevoke(id);
      setConfirmId(null);
    } catch {
      // The caller (settings/AppsPanel.jsx) already surfaced this -- a
      // toast, typically. Swallowed here only so a failed revoke doesn't
      // become an unhandled rejection; skipping setConfirmId(null) above is
      // what actually matters, since it's what keeps this row in confirm
      // mode instead of collapsing as though the revoke had gone through.
    } finally {
      setRevokingId(null);
    }
  };

  if (grants.length === 0) {
    return (
      // Says where the others are: "no app" above a token named Claude
      // Desktop read as though that connection had gone.
      <p className="max-w-prose text-sm text-muted-foreground">
        No app has signed in with your account yet. Apps that connect with a
        token are listed under Tokens.
      </p>
    );
  }

  return (
    <div className="space-y-3">
      <div className="rounded-lg border divide-y">
        {grants.map((grant) => {
          const granted = grant.scopes || [];
          return (
            <div key={grant.id} data-guide="app" className="flex flex-wrap items-start justify-between gap-3 p-3 sm:flex-nowrap">
              <div className="min-w-0 space-y-1">
                <p className="truncate text-sm font-medium">{grant.clientName}</p>
                <ul className="space-y-0.5 text-xs text-muted-foreground">
                  <li>Read your persona</li>
                  {SCOPE_LABELS.filter(([scope]) => granted.includes(scope)).map(
                    ([scope, label]) => (
                      <li key={scope}>{label}</li>
                    ),
                  )}
                </ul>
              </div>
              {confirmId === grant.id ? (
                <div className="flex shrink-0 flex-col items-end gap-2">
                  <div className="flex gap-2">
                    <Button
                      size="sm"
                      variant="destructive"
                      onClick={() => handleRevoke(grant.id)}
                      disabled={revokingId === grant.id}
                    >
                      {revokingId === grant.id ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        "Revoke access"
                      )}
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setConfirmId(null)}
                      disabled={revokingId === grant.id}
                    >
                      Cancel
                    </Button>
                  </div>
                </div>
              ) : (
                <Button
                  variant="outline"
                  size="sm"
                  className="shrink-0 border-destructive/30 text-destructive hover:bg-destructive/10 hover:text-destructive"
                  onClick={() => setConfirmId(grant.id)}
                >
                  Revoke access
                </Button>
              )}
            </div>
          );
        })}
      </div>
      {/* Not decoration -- this is the one thing this screen must not get
          wrong. See the module comment: the refresh token dies now, but an
          access token already handed out is not revoked with it. */}
      <p className="text-xs text-muted-foreground">
        Revoking ends a connection&apos;s ability to get new access right away.
        A request already in progress can keep working for up to 10 minutes,
        since its access token stays valid until it expires on its own.
      </p>
    </div>
  );
}
