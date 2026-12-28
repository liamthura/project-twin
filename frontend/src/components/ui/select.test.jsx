import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AlignedSelect } from "./select";

const OPTIONS = [
  {
    value: "read",
    label: "Read-only",
    description: "Can read your persona and prime card. Cannot suggest or save edits.",
  },
  {
    value: "propose",
    label: "Observe & propose",
    description: "Can read and send suggestions to your Review queue.",
  },
  {
    value: "write",
    label: "Read, propose & write",
    description: "Full access including direct updates to non-sensitive sections.",
  },
];

describe("AlignedSelect", () => {
  it("opens on click, displays option titles + helper descriptions, and selects an option", async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn();

    render(
      <AlignedSelect
        aria-label="Assistant autonomy"
        options={OPTIONS}
        value="read"
        onValueChange={onValueChange}
      />,
    );

    const trigger = screen.getByRole("combobox", { name: "Assistant autonomy" });
    expect(trigger).toHaveTextContent("Read-only");
    expect(trigger).toHaveAttribute("aria-expanded", "false");

    await user.click(trigger);
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("listbox")).toBeInTheDocument();
    expect(screen.getByText(/Can read and send suggestions/i)).toBeInTheDocument();

    const readOpt = screen.getByRole("option", { name: /Read-only/ });
    expect(readOpt).toHaveAttribute("aria-selected", "true");

    const proposeOpt = screen.getByRole("option", { name: /Observe & propose/ });
    await user.click(proposeOpt);

    expect(onValueChange).toHaveBeenCalledWith("propose");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  });

  it("supports keyboard navigation with Arrows, Home, End, Enter, Space, and Escape", () => {
    const onValueChange = vi.fn();
    render(
      <AlignedSelect
        aria-label="Assistant autonomy"
        options={OPTIONS}
        value="read"
        onValueChange={onValueChange}
      />,
    );

    const trigger = screen.getByRole("combobox", { name: "Assistant autonomy" });
    trigger.focus();

    // Open with Enter
    fireEvent.keyDown(trigger, { key: "Enter" });
    const listbox = screen.getByRole("listbox");
    expect(listbox).toBeInTheDocument();

    // Navigate down -> Observe & propose -> select with Space
    fireEvent.keyDown(listbox, { key: "ArrowDown" });
    fireEvent.keyDown(listbox, { key: " " });
    expect(onValueChange).toHaveBeenCalledWith("propose");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    expect(document.activeElement).toBe(trigger);

    // Reopen with ArrowDown, jump to End, then cancel with Escape
    fireEvent.keyDown(trigger, { key: "ArrowDown" });
    const list2 = screen.getByRole("listbox");
    fireEvent.keyDown(list2, { key: "End" });
    const lastOpt = screen.getByRole("option", { name: /Read, propose & write/ });
    expect(lastOpt).toHaveAttribute("data-highlighted", "true");

    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    expect(document.activeElement).toBe(trigger);
  });

  it("closes on click-outside", async () => {
    const user = userEvent.setup();
    render(
      <div>
        <AlignedSelect aria-label="Autonomy" options={OPTIONS} value="read" onValueChange={vi.fn()} />
        <button type="button">Outside</button>
      </div>,
    );

    await user.click(screen.getByRole("combobox", { name: "Autonomy" }));
    expect(screen.getByRole("listbox")).toBeInTheDocument();

    fireEvent.pointerDown(screen.getByRole("button", { name: "Outside" }));
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  });

  it("styles an empty placeholder with text-field-placeholder", () => {
    render(
      <AlignedSelect
        aria-label="Autonomy"
        options={OPTIONS}
        value=""
        placeholder="Choose a mode…"
        onValueChange={vi.fn()}
      />,
    );

    const placeholder = screen.getByText("Choose a mode…");
    expect(placeholder.className).toContain("text-field-placeholder");
    expect(placeholder.className).not.toContain("text-muted-foreground");
  });
});
