/**
 * The account: who you are, how to reach you, your password, and two
 * preferences.
 *
 * The two preferences are slice 1's and slice 4's footholds. Both were put in
 * the old `connection` panel with a comment saying slice 5 would rebuild this
 * dialog with an Account tab and that inventing one early would prejudge it.
 * This is that tab.
 *
 * Deleting the account is the last group, and the only destructive thing here
 * (DeleteAccount.jsx).
 *
 * Neither preference is destructive. Auto-save changes when a write happens, not
 * whether one does, and restoring the getting-started card brings back a card
 * rather than data.
 */
import { useCallback, useEffect, useState } from "react";
import {
  CaretDownIcon,
  CaretUpIcon,
  CircleNotchIcon,
  SignOutIcon,
  UserIcon,
} from "@phosphor-icons/react";

import { FOCUS_RING } from "@/components/controls";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useToast } from "@/components/ui/use-toast";
import {
  clearConfig,
  getInstance,
  saveHealthDigestEmail,
  setPassword,
} from "@/lib/api.js";
import { listAccounts, signOut, SSO_LABEL } from "@/lib/session.js";
import { getOnboarding, saveOnboarding } from "@/lib/onboarding.js";
import { EmailSettings } from "@/components/EmailSettings";
import { LinkedAccounts } from "@/components/LinkedAccounts";
import { DeleteAccount } from "./DeleteAccount";

// Matches MIN_PASSWORD_LENGTH in backend/main.py and Better Auth's own minimum.
// Checked here so the failure arrives before a round trip, not instead of the
// server's check.
const MIN_PASSWORD_LENGTH = 8;

/**
 * A failed link, read off the URL and then removed from it.
 *
 * A link attempt leaves Settings entirely -- it is a full redirect to the
 * provider -- and Better Auth sends the failure back to `errorCallbackURL` with
 * `?error=<code>` appended. Nothing in the signed-in app read that: WelcomeAuth
 * reads the same parameter, but only ever renders when signed out.
 *
 * Removed once read, for two reasons: the code would otherwise reappear every
 * time this panel is opened, and it would surface as a failed *sign-in* on the
 * WelcomeAuth banner if the person signed out with it still in the URL.
 */
function takeLinkError() {
  if (typeof window === "undefined") return "";
  const params = new URLSearchParams(window.location.search);
  const code = params.get("error");
  if (!code) return "";
  params.delete("error");
  params.delete("error_description");
  const query = params.toString();
  window.history.replaceState(
    null,
    "",
    `${window.location.pathname}${query ? `?${query}` : ""}${window.location.hash}`,
  );
  return code;
}

export function AccountPanel({
  isOpen,
  username,
  isAutosaveEnabled = true,
  onAutosaveChange = () => {},
  healthDigestEmail = false,
  onHealthDigestEmailChange,
  disabledSections = [],
  onSignedOut = () => {},
  version = null,
  addEmailRequest = 0,
}) {
  const { toast } = useToast();

  // Local fallback state when AccountPanel is rendered standalone without a parent setter
  const [localDigestEmail, setLocalDigestEmail] = useState(Boolean(healthDigestEmail));
  const [savingDigestEmail, setSavingDigestEmail] = useState(false);

  useEffect(() => {
    setLocalDigestEmail(Boolean(healthDigestEmail));
  }, [healthDigestEmail]);

  const effectiveDigestEmail = onHealthDigestEmailChange
    ? Boolean(healthDigestEmail)
    : localDigestEmail;

  const handleDigestEmailToggle = async (next) => {
    const prev = effectiveDigestEmail;
    setLocalDigestEmail(next);
    onHealthDigestEmailChange?.(next);
    setSavingDigestEmail(true);
    try {
      await saveHealthDigestEmail(next);
      toast({
        title: next ? "Weekly Persona Health email enabled" : "Weekly Persona Health email disabled",
        description: next
          ? "Sanitized titles and counts only — never persona prose or secrets."
          : "You will not receive weekly digest emails.",
        variant: "success",
      });
    } catch (err) {
      setLocalDigestEmail(prev);
      onHealthDigestEmailChange?.(prev);
      toast({
        title: "Could not update email digest setting",
        description: err.message,
        variant: "destructive",
      });
    } finally {
      setSavingDigestEmail(false);
    }
  };

  // Whether the getting-started card has been dismissed. Only read to decide
  // whether to OFFER the restore -- there is nothing to say to someone whose
  // card is already on screen.
  const [onboardingDismissed, setOnboardingDismissed] = useState(false);

  // Fetched here rather than inside LinkedAccounts, because the password form
  // below needs the same two answers -- and two components asking the same
  // question is two answers free to disagree.
  const [sso, setSso] = useState(false);
  const [accounts, setAccounts] = useState([]);
  // True until the first fetch resolves. The password block below must default
  // to hidden, not shown: "sso" and "accounts" start at their no-SSO values, so
  // reading them before the fetch lands would offer a password change on an
  // SSO-only account for the one render before the truth arrives -- exactly the
  // control that cannot work.
  const [loadingAccounts, setLoadingAccounts] = useState(true);

  const [showPasswordForm, setShowPasswordForm] = useState(false);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [passwordSaving, setPasswordSaving] = useState(false);
  const [passwordError, setPasswordError] = useState(null);

  const loadAccounts = useCallback(async (isCancelled = () => false) => {
    const [instance, list] = await Promise.all([
      getInstance().catch(() => null),
      listAccounts().catch(() => []),
    ]);
    // Same guard as the getOnboarding chain below: a promise that resolves
    // after the effect that started it was cleaned up must not write into a
    // closure nobody is looking at any more.
    if (isCancelled()) return;
    setSso(instance?.sso === true);
    setAccounts(list);
    setLoadingAccounts(false);
  }, []);

  useEffect(() => {
    if (!isOpen) return undefined;
    let cancelled = false;
    getOnboarding()
      .then((s) => {
        if (!cancelled) setOnboardingDismissed(!!s.dismissed);
      })
      .catch(() => {
        // Nothing to offer if we cannot tell. The card is either showing
        // already or genuinely unavailable, and a control that might do nothing
        // is worse than no control.
      });
    loadAccounts(() => cancelled);
    return () => {
      cancelled = true;
    };
  }, [isOpen, loadAccounts]);

  // Once, on mount. A link failure has already happened by the time this
  // panel exists again -- there is nothing to poll and nothing that can arrive
  // later.
  useEffect(() => {
    const code = takeLinkError();
    if (!code) return;
    toast({
      variant: "destructive",
      title: `Could not link ${SSO_LABEL}`,
      description: `Nothing was changed. The most likely reason is that this ${SSO_LABEL} account is already linked to a different MyGist account. Check which one you signed in as, then try again. (${code})`,
    });
  }, []);

  const handleSignOut = async () => {
    // The session cookie is HttpOnly, so only the service can revoke it.
    // Clearing localStorage alone would look signed out and sign you back in on
    // the next reload.
    await signOut();
    clearConfig();
    onSignedOut();
  };

  const handleSetPassword = async (e) => {
    e.preventDefault();
    setPasswordError(null);

    if (newPassword.length < MIN_PASSWORD_LENGTH) {
      setPasswordError(`Password must be at least ${MIN_PASSWORD_LENGTH} characters.`);
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordError("Passwords do not match.");
      return;
    }

    setPasswordSaving(true);
    try {
      await setPassword(newPassword, currentPassword || undefined);
      toast({ title: "Password updated", variant: "success" });
      setShowPasswordForm(false);
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
    } catch (err) {
      setPasswordError(err.message);
    } finally {
      setPasswordSaving(false);
    }
  };

  const restoreGettingStarted = () => {
    setOnboardingDismissed(false);
    // Brings the card back as it was, progress included: "pick up where you
    // left off" used to send empty steps. A lost write costs one more click.
    getOnboarding()
      .then((saved) => saveOnboarding({ ...saved, dismissed: false }, disabledSections))
      .catch(() => {});
  };

  // An account with a linked provider and no password has nothing to change,
  // and this form cannot set a first one. Offering it would be offering a
  // control that cannot work -- which is why this defaults to false while
  // loadingAccounts is still true, rather than assuming "no SSO" until told
  // otherwise.
  const hasPassword = accounts.some((a) => a.providerId === "credential");
  const offerPasswordChange = !loadingAccounts && (!sso || hasPassword);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-secondary/50 p-3 text-sm">
        <span className="flex min-w-0 items-center gap-2">
          <UserIcon size={16} weight="regular" className="shrink-0 text-muted-foreground" aria-hidden="true" />
          <span className="truncate">
            Signed in as <strong>{username || "your account"}</strong>
          </span>
        </span>
        <Button
          variant="ghost"
          size="sm"
          onClick={handleSignOut}
          className="shrink-0 text-muted-foreground hover:text-foreground"
        >
          <SignOutIcon size={14} weight="regular" aria-hidden="true" />
          Sign out
        </Button>
      </div>

      <EmailSettings addEmailRequest={addEmailRequest} />

      <LinkedAccounts accounts={accounts} sso={sso} onChanged={loadAccounts} />

      {offerPasswordChange && (
        <div className="border-t pt-4">
          <button
            type="button"
            aria-expanded={showPasswordForm}
            onClick={() => setShowPasswordForm((v) => !v)}
            // tap-target: the row draws 20px tall; a phone needs 44 to hit it.
            className={`tap-target flex max-md:min-h-[44px] w-full items-center justify-between rounded-md text-sm font-medium ${FOCUS_RING}`}
          >
            Change password
            {showPasswordForm ? (
              <CaretUpIcon size={16} weight="regular" className="shrink-0 text-muted-foreground" aria-hidden="true" />
            ) : (
              <CaretDownIcon size={16} weight="regular" className="shrink-0 text-muted-foreground" aria-hidden="true" />
            )}
          </button>
          {showPasswordForm && (
            <form onSubmit={handleSetPassword} className="mt-3 space-y-3">
              <div className="space-y-1.5">
                <Label htmlFor="current-password">Current password</Label>
                <Input
                  id="current-password"
                  type="password"
                  autoComplete="current-password"
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                />
                <p className="text-xs text-muted-foreground">
                  Leave empty if you have not set a password before.
                </p>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="new-password">New password</Label>
                <Input
                  id="new-password"
                  type="password"
                  autoComplete="new-password"
                  placeholder={`At least ${MIN_PASSWORD_LENGTH} characters`}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="confirm-new-password">Confirm new password</Label>
                <Input
                  id="confirm-new-password"
                  type="password"
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                />
              </div>
              {passwordError && (
                <p role="alert" className="text-xs text-destructive">{passwordError}</p>
              )}
              <Button type="submit" size="sm" disabled={passwordSaving}>
                {passwordSaving ? (
                  <CircleNotchIcon size={16} weight="regular" className="animate-spin" aria-hidden="true" />
                ) : (
                  "Update password"
                )}
              </Button>
            </form>
          )}
        </div>
      )}

      <div className="space-y-3 border-t pt-4">
        <h2 className="text-base font-semibold">Preferences</h2>

        {/* One bordered list, as Sections is: two cards with a gap between them
            read as two unrelated things. */}
        <div className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-card">
          {/* Auto-save, evicted from the header in slice 1. */}
          <div className="flex items-center justify-between gap-3 p-3.5">
            <div className="min-w-0 space-y-1">
              <Label htmlFor="autosave-preference" className="text-sm font-medium">
                Save as you type
              </Label>
              <p className="text-xs leading-relaxed text-muted-foreground">
                Changes are saved automatically. Turn this off and the header keeps
                a Save now button instead.
              </p>
            </div>
            <Switch
              id="autosave-preference"
              checked={isAutosaveEnabled}
              onCheckedChange={onAutosaveChange}
              aria-label="Auto-save"
              className="shrink-0"
            />
          </div>

          {/* Weekly Persona Health Digest email opt-in (default OFF) */}
          <div className="flex items-center justify-between gap-3 p-3.5">
            <div className="min-w-0 space-y-1">
              <Label htmlFor="health-digest-email-preference" className="text-sm font-medium">
                Weekly Persona Health email
              </Label>
              <p className="text-xs leading-relaxed text-muted-foreground">
                Opt-in weekly summary of stale entries and persona coverage. Sends sanitized
                titles and counts only — never persona prose, notes, or secrets.
              </p>
            </div>
            <Switch
              id="health-digest-email-preference"
              checked={effectiveDigestEmail}
              disabled={savingDigestEmail}
              onCheckedChange={handleDigestEmailToggle}
              aria-label="Weekly Persona Health email"
              className="shrink-0"
            />
          </div>

          {onboardingDismissed && (
            <div className="flex flex-wrap items-center justify-between gap-3 p-3.5">
              <div className="min-w-0 space-y-1">
                <p className="text-sm font-medium">Getting started</p>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  You dismissed the setup card. Bring it back to pick up where you
                  left off.
                </p>
              </div>
              <Button
                variant="secondary"
                size="sm"
                className="shrink-0"
                onClick={restoreGettingStarted}
              >
                Show getting started
              </Button>
            </div>
          )}
        </div>
      </div>

      <DeleteAccount username={username} />

      {version && (
        <p className="border-t pt-3 font-mono text-xs text-muted-foreground">{version}</p>
      )}
    </div>
  );
}
