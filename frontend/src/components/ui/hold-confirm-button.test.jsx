import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { HoldConfirmButton } from "./hold-confirm-button";

describe("HoldConfirmButton", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "visible",
    });
  });

  it("confirms after holding pointer for 1200ms and announces via aria-live", () => {
    const onConfirm = vi.fn();
    render(<HoldConfirmButton label="Hold to revoke" confirmedLabel="Revoked" onConfirm={onConfirm} />);

    const btn = screen.getByRole("button", { name: "Hold to revoke" });
    expect(btn).toHaveAttribute("data-hold-state", "idle");

    fireEvent.pointerDown(btn, { button: 0 });
    expect(btn).toHaveAttribute("data-hold-state", "holding");
    expect(screen.getByRole("status")).toHaveTextContent(/Holding to confirm/i);

    act(() => {
      vi.advanceTimersByTime(1199);
    });
    expect(onConfirm).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(btn).toHaveAttribute("data-hold-state", "confirmed");
    expect(screen.getByRole("status")).toHaveTextContent("Revoked");
  });

  it("cancels on early pointer release, pointerleave, blur, Escape, and visibilitychange", () => {
    const onConfirm = vi.fn();
    render(<HoldConfirmButton onConfirm={onConfirm} />);
    const btn = screen.getByRole("button", { name: "Hold to revoke" });

    // Early pointerup
    fireEvent.pointerDown(btn, { button: 0 });
    act(() => vi.advanceTimersByTime(500));
    fireEvent.pointerUp(btn);
    expect(btn).toHaveAttribute("data-hold-state", "idle");
    act(() => vi.advanceTimersByTime(1500));
    expect(onConfirm).not.toHaveBeenCalled();

    // pointerleave
    fireEvent.pointerDown(btn, { button: 0 });
    fireEvent.pointerLeave(btn);
    expect(btn).toHaveAttribute("data-hold-state", "idle");

    // blur
    fireEvent.pointerDown(btn, { button: 0 });
    fireEvent.blur(btn);
    expect(btn).toHaveAttribute("data-hold-state", "idle");

    // Escape
    fireEvent.pointerDown(btn, { button: 0 });
    fireEvent.keyDown(btn, { key: "Escape" });
    expect(btn).toHaveAttribute("data-hold-state", "idle");

    // visibilitychange
    fireEvent.pointerDown(btn, { button: 0 });
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "hidden",
    });
    fireEvent(document, new Event("visibilitychange"));
    expect(btn).toHaveAttribute("data-hold-state", "idle");
    act(() => vi.advanceTimersByTime(1500));
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("supports keyboard Space and Enter hold and ignores key repeat", () => {
    const onConfirm = vi.fn();
    render(<HoldConfirmButton onConfirm={onConfirm} />);
    const btn = screen.getByRole("button", { name: "Hold to revoke" });

    fireEvent.keyDown(btn, { key: " " });
    expect(btn).toHaveAttribute("data-hold-state", "holding");
    fireEvent.keyDown(btn, { key: " ", repeat: true });

    act(() => vi.advanceTimersByTime(1200));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(btn).toHaveAttribute("data-hold-state", "confirmed");
  });

  it("never starts holding when disabled", () => {
    const onConfirm = vi.fn();
    render(<HoldConfirmButton disabled onConfirm={onConfirm} />);
    const btn = screen.getByRole("button", { name: "Hold to revoke" });

    fireEvent.pointerDown(btn, { button: 0 });
    expect(btn).toHaveAttribute("data-hold-state", "idle");
    act(() => vi.advanceTimersByTime(1500));
    expect(onConfirm).not.toHaveBeenCalled();
  });
});
