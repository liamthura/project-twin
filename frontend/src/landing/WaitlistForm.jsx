import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

/**
 * The waitlist field (five states: idle, invalid, submitting, done, error).
 *
 * Posts to `POST /api/waitlist`, which stays silent on duplicate membership to
 * avoid acting as an oracle. `onJoined` synchronises the hero and closing CTAs
 * so a visitor who joins at the top is not asked a second time at the foot.
 */
export function WaitlistForm({
  label,
  tone = "default",
  align = "start",
  onSubmit,
  onJoined,
  className,
}) {
  const id = useId();
  const [email, setEmail] = useState("");
  const [state, setState] = useState("idle");
  const [message, setMessage] = useState("");
  const inverse = tone === "inverse";

  const submit = async (event) => {
    event.preventDefault();
    const trimmed = email.trim();
    // Deliberately loose: the server is the real validator.
    if (!/.+@.+\..+/.test(trimmed)) {
      setState("invalid");
      setMessage("That does not look like an email address.");
      return;
    }

    setState("submitting");
    setMessage("");
    try {
      const send =
        onSubmit ??
        (async (value) => {
          const res = await fetch("/api/waitlist", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ email: value }),
          });
          if (res.ok) return;
          const detail = await res.json().catch(() => null);
          throw new Error(
            res.status === 422 && typeof detail?.detail === "string"
              ? detail.detail
              : "Something went wrong. Try again, or email liam@thuradev.qzz.io.",
          );
        });
      await send(trimmed);
      setState("done");
      setMessage("You're on the list. We'll email you when a slot opens.");
      onJoined?.();
    } catch (err) {
      setState("error");
      setMessage(
        err?.message || "Something went wrong. Try again, or email liam@thuradev.qzz.io.",
      );
    }
  };

  if (state === "done") {
    return (
      <p
        role="status"
        className={cn(
          "text-base font-medium [overflow-wrap:anywhere]",
          inverse ? "text-on-inverse" : "text-foreground",
          className,
        )}
      >
        {message}
      </p>
    );
  }

  const failed = state === "invalid" || state === "error";

  return (
    <form
      onSubmit={submit}
      className={cn("w-full max-w-[440px]", align === "center" && "mx-auto", className)}
      noValidate
    >
      <div
        className={cn(
          "flex items-center gap-1 rounded-full border p-1 transition-colors duration-fast focus-within:ring-2 focus-within:ring-ring focus-within:ring-offset-2",
          inverse
            ? "border-on-inverse/30 bg-on-inverse/10 focus-within:ring-offset-ground-inverse"
            : "border-input bg-card focus-within:ring-offset-background",
          failed && "border-destructive",
        )}
      >
        <label htmlFor={id} className="sr-only">
          Email address
        </label>
        <Input
          id={id}
          type="email"
          name="email"
          autoComplete="email"
          placeholder="you@email.com"
          value={email}
          onChange={(e) => {
            setEmail(e.target.value);
            if (failed) {
              setState("idle");
              setMessage("");
            }
          }}
          aria-invalid={failed || undefined}
          aria-describedby={message ? `${id}-message` : undefined}
          className={cn(
            "h-10 min-w-0 flex-1 border-0 bg-transparent px-4 text-sm shadow-none focus-visible:ring-0 focus-visible:ring-offset-0 sm:text-[15px]",
            inverse
              ? "text-on-inverse placeholder:text-on-inverse/75"
              : "text-foreground placeholder:text-muted-foreground",
          )}
        />
        <Button
          type="submit"
          disabled={state === "submitting"}
          className="landing-press h-10 shrink-0 rounded-full px-4 text-sm sm:px-5"
        >
          {state === "submitting" ? "Joining…" : label}
        </Button>
      </div>
      {message ? (
        <p
          id={`${id}-message`}
          role="alert"
          className={cn(
            "mt-2 text-sm [overflow-wrap:anywhere]",
            inverse ? "text-on-inverse/85" : "text-destructive",
          )}
        >
          {message}
        </p>
      ) : null}
    </form>
  );
}
