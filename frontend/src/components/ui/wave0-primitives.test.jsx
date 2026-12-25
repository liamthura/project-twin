import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { Badge } from "./badge";
import { Button } from "./button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "./sheet";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

describe("Wave 0 UI craft & scaffold guards", () => {
  it("Badge renders a 4px micro-rect tag (never rounded-full) with optional semantic square mark", () => {
    const { container } = render(
      <Badge variant="clay" mark>
        MCP
      </Badge>,
    );
    const badge = container.querySelector('[data-slot="badge"]');
    expect(badge).toBeInTheDocument();
    expect(badge.className).toContain("rounded-sm");
    expect(badge.className).not.toContain("rounded-full");
    expect(badge.className).toContain("tabular-nums");
    expect(container.querySelector('[data-slot="badge-mark"]')).toBeInTheDocument();
  });

  it("Button applies uniform 34px / 6px whisper classes and renders hover sheen span", () => {
    render(<Button variant="secondary">Preview</Button>);
    const btn = screen.getByRole("button", { name: "Preview" });
    expect(btn).toHaveAttribute("data-slot", "button");
    expect(btn.className).toContain("h-[34px]");
    expect(btn.className).toContain("mygist-btn-secondary");
    expect(btn.className).not.toContain("rounded-full");
    expect(btn.querySelector(".mygist-btn__bg")).toBeInTheDocument();
  });

  it("Sheet opens a slide-over drawer and closes via the close button", async () => {
    const user = userEvent.setup();
    render(
      <Sheet>
        <SheetTrigger asChild>
          <Button variant="secondary">Preview as Assistant</Button>
        </SheetTrigger>
        <SheetContent side="right">
          <SheetHeader>
            <SheetTitle>Preview as Assistant</SheetTitle>
            <SheetDescription>Inspect what assistants receive.</SheetDescription>
          </SheetHeader>
        </SheetContent>
      </Sheet>,
    );

    await user.click(screen.getByRole("button", { name: "Preview as Assistant" }));
    expect(await screen.findByRole("dialog", { name: "Preview as Assistant" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("enforces zero lucide-react imports inside ui/ and shell/", () => {
    const dirs = [
      __dirname,
      path.resolve(__dirname, "../../shell"),
    ];
    const offenders = [];
    for (const dir of dirs) {
      for (const file of fs.readdirSync(dir)) {
        if (!file.endsWith(".js") && !file.endsWith(".jsx")) continue;
        if (file.includes(".test.")) continue;
        const src = fs.readFileSync(path.join(dir, file), "utf8");
        if (src.includes("lucide-react")) {
          offenders.push(path.relative(path.resolve(__dirname, "../.."), path.join(dir, file)));
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it("enforces zero forwardRef and zero rounded-full inside Wave 0 ui/ primitives", () => {
    const files = fs.readdirSync(__dirname);
    const forwardRefOffenders = [];
    const pillOffenders = [];
    for (const file of files) {
      if (!file.endsWith(".jsx") || file.includes(".test.") || file.includes(".stories.")) continue;
      // safari.jsx is a decorative macOS browser mockup with traffic light dots (marketing landing)
      if (file === "safari.jsx") continue;
      const src = fs.readFileSync(path.join(__dirname, file), "utf8");
      if (src.includes("forwardRef")) forwardRefOffenders.push(file);
      if (src.includes("rounded-full")) pillOffenders.push(file);
    }
    expect(forwardRefOffenders).toEqual([]);
    expect(pillOffenders).toEqual([]);
  });
});
