import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { FocusDeckCard } from "./focus-deck-card";

describe("FocusDeckCard", () => {
  it("renders a 2-layer stacked deck card by default", () => {
    const { container } = render(
      <FocusDeckCard>
        <p>Proposal card body</p>
      </FocusDeckCard>,
    );

    const root = container.querySelector('[data-slot="focus-deck-card"]');
    const surface = container.querySelector('[data-slot="focus-deck-surface"]');

    expect(root).toHaveAttribute("data-stacked", "true");
    expect(root).toHaveAttribute("data-severity", "default");
    expect(root.className).toContain("mygist-deck-stack");
    expect(surface.className).toContain("mygist-deck-card");
    expect(screen.getByText("Proposal card body")).toBeInTheDocument();
  });

  it("applies secret and standing quarantine border tokens and unstacked mode", () => {
    const { container, rerender } = render(
      <FocusDeckCard severity="secret" stacked={false}>
        Secret item
      </FocusDeckCard>,
    );

    let root = container.querySelector('[data-slot="focus-deck-card"]');
    let surface = container.querySelector('[data-slot="focus-deck-surface"]');
    expect(root).toHaveAttribute("data-stacked", "false");
    expect(root.className).not.toContain("mygist-deck-stack");
    expect(surface.className).toContain("border-destructive-border");

    rerender(
      <FocusDeckCard severity="standing">
        Standing instruction
      </FocusDeckCard>,
    );
    surface = container.querySelector('[data-slot="focus-deck-surface"]');
    expect(surface.className).toContain("border-warning-border");
  });
});
