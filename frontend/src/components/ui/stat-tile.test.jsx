import { describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { StatTile } from "./stat-tile";

describe("StatTile", () => {
  it("renders metric value with tabular-nums and interactive concentration chart readout", () => {
    render(
      <StatTile
        label="Persona coverage"
        value="88%"
        meta="8 / 10 sections"
        chart={{
          type: "concentration",
          bars: [
            { label: "Profile", count: 6 },
            { label: "Projects", count: 9 },
            { label: "Media", count: 0 },
          ],
        }}
        footerLeft="8 populated · 2 empty"
        footerAction="Sections"
      />,
    );

    expect(screen.getByText("Persona coverage")).toBeInTheDocument();
    expect(screen.getByText("88%")).toHaveClass("tabular-nums");
    expect(screen.getByText("Section distribution")).toBeInTheDocument();

    const projectsBar = screen.getByRole("button", { name: "Projects: 9 entries" });
    fireEvent.mouseEnter(projectsBar);
    expect(screen.getByText("Projects · 9 entries")).toBeInTheDocument();

    fireEvent.mouseLeave(projectsBar);
    expect(screen.getByText("Section distribution")).toBeInTheDocument();
  });

  it("renders freshness histogram and breakdown chart modes", () => {
    const { rerender } = render(
      <StatTile
        label="Freshness & hygiene"
        value="94%"
        chart={{
          type: "freshness",
          segments: [
            { label: "Fresh", pct: 80, tone: "verdigris" },
            { label: "Stale", pct: 20, tone: "clay" },
          ],
          buckets: [
            { label: "<7d", pct: 70, tone: "verdigris" },
            { label: ">90d", pct: 15, tone: "clay" },
          ],
        }}
      />,
    );

    expect(screen.getByRole("img", { name: "Freshness distribution" })).toBeInTheDocument();
    expect(screen.getByText("<7d")).toBeInTheDocument();
    expect(screen.getByText(">90d")).toBeInTheDocument();

    rerender(
      <StatTile
        label="Review & integrity"
        value="3 pending"
        chart={{
          type: "breakdown",
          segments: [
            { label: "Ready in Inbox", count: 1, tone: "cobalt" },
            { label: "Standing instruction", count: 1, tone: "warning" },
            { label: "Secret blocked", count: 1, tone: "destructive" },
          ],
        }}
      />,
    );

    expect(screen.getByRole("img", { name: "Queue breakdown" })).toBeInTheDocument();
    expect(screen.getByText("Ready in Inbox")).toBeInTheDocument();
    expect(screen.getByText("Secret blocked")).toBeInTheDocument();
  });
});
