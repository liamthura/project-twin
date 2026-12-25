import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { SwapActionButton } from "./swap-action-button";

describe("SwapActionButton", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("explicitly initializes data-state='idle' so idle labels always render visibly", () => {
    render(<SwapActionButton idleLabel="Copy Prime" doneLabel="Copied" />);

    const btn = screen.getByRole("button", { name: "Copy Prime" });
    expect(btn).toHaveAttribute("data-slot", "swap-action-button");
    expect(btn).toHaveAttribute("data-state", "idle");
    expect(btn.className).toContain("mygist-btn-swap");

    const idleFace = btn.querySelector('[data-face="idle"]');
    const doneFace = btn.querySelector('[data-face="done"]');
    expect(idleFace).not.toHaveAttribute("aria-hidden", "true");
    expect(doneFace).toHaveAttribute("aria-hidden", "true");
  });

  it("transitions idle -> pending -> done and auto-resets after resetMs", async () => {
    let resolveAction;
    const onAction = vi.fn(
      () =>
        new Promise((resolve) => {
          resolveAction = resolve;
        }),
    );

    render(
      <SwapActionButton
        idleLabel="Run Curator"
        pendingLabel="Scanning…"
        doneLabel="All clean"
        resetMs={2000}
        onAction={onAction}
      />,
    );

    const btn = screen.getByRole("button", { name: "Run Curator" });
    fireEvent.click(btn);

    expect(btn).toHaveAttribute("data-state", "pending");
    expect(btn).toBeDisabled();
    expect(btn).toHaveAttribute("aria-busy", "true");
    expect(screen.getByRole("status")).toHaveTextContent("Scanning…");

    await act(async () => {
      resolveAction();
      await Promise.resolve();
    });

    expect(btn).toHaveAttribute("data-state", "done");
    expect(btn).not.toBeDisabled();
    expect(btn.querySelector(".mygist-check-path")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("All clean");

    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(btn).toHaveAttribute("data-state", "idle");
  });

  it("transitions to error state when onAction rejects and resets cleanly", async () => {
    const onAction = vi.fn(() => Promise.reject(new Error("boom")));

    render(
      <SwapActionButton
        idleLabel="Promote"
        pendingLabel="Saving…"
        errorLabel="Failed"
        resetMs={1500}
        onAction={onAction}
      />,
    );

    const btn = screen.getByRole("button", { name: "Promote" });
    await act(async () => {
      fireEvent.click(btn);
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(btn).toHaveAttribute("data-state", "error");
    expect(screen.getByRole("status")).toHaveTextContent("Failed");

    act(() => {
      vi.advanceTimersByTime(1500);
    });
    expect(btn).toHaveAttribute("data-state", "idle");
  });
});
