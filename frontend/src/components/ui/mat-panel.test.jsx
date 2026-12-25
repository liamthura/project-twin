import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { MatPanel } from "./mat-panel";

describe("MatPanel", () => {
  it("renders a 5px concentric mat frame and inner stage with data-slot attributes", () => {
    const { container } = render(
      <MatPanel>
        <p>Preview payload</p>
      </MatPanel>,
    );

    const frame = container.querySelector('[data-slot="mat-panel"]');
    const stage = container.querySelector('[data-slot="mat-panel-stage"]');

    expect(frame).toBeInTheDocument();
    expect(stage).toBeInTheDocument();
    expect(frame.className).toContain("mygist-mat-frame");
    expect(stage.className).toContain("mygist-mat-stage");
    expect(screen.getByText("Preview payload")).toBeInTheDocument();
  });

  it("supports custom wrapper element and stageClassName", () => {
    const { container } = render(
      <MatPanel as="section" aria-label="Preview frame" stageClassName="p-4">
        <span>Inside</span>
      </MatPanel>,
    );

    const section = screen.getByRole("region", { name: "Preview frame" });
    expect(section.tagName).toBe("SECTION");
    expect(container.querySelector('[data-slot="mat-panel-stage"]').className).toContain("p-4");
  });
});
