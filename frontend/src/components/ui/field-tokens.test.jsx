import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";

import { Checkbox } from "./checkbox";
import { Input } from "./input";
import { InputOTP, InputOTPGroup, InputOTPSlot } from "./input-otp";
import { Select, SelectTrigger } from "./select";
import { Textarea } from "./textarea";

// MYGIST-36: text fields consume the dedicated --field-* token layer, while
// legacy --input stays untouched on Checkbox/Switch (WCAG 1.4.11 >=3:1).
// jsdom computes no colours, so the token binding is asserted through the
// component classes that carry the --field-* styles.
describe("MYGIST-36 field token isolation", () => {
  it("wires Input and Textarea to .mygist-field/.mygist-textarea, never legacy border-input", () => {
    const { rerender } = render(<Input aria-label="Name" />);
    const input = screen.getByRole("textbox", { name: "Name" });
    expect(input.className).toContain("mygist-field");
    expect(input.className).not.toContain("border-input");

    rerender(<Textarea aria-label="Notes" />);
    const textarea = screen.getByRole("textbox", { name: "Notes" });
    expect(textarea.className).toContain("mygist-textarea");
    expect(textarea.className).not.toContain("border-input");
  });

  it("wires SelectTrigger and OTP slots to the --field-* styles", () => {
    render(
      <Select>
        <SelectTrigger aria-label="Mode">Read only</SelectTrigger>
      </Select>,
    );
    expect(screen.getByRole("combobox", { name: "Mode" }).className).toContain(
      "mygist-select-trigger",
    );

    render(
      <InputOTP maxLength={2} aria-label="Code">
        <InputOTPGroup>
          <InputOTPSlot index={0} />
        </InputOTPGroup>
      </InputOTP>,
    );
    expect(document.querySelector('[data-slot="input-otp-slot"]').className).toContain(
      "mygist-otp-slot",
    );
  });

  it("keeps Checkbox on legacy --input (the binary-control boundary token)", () => {
    render(<Checkbox aria-label="Agree" />);
    const checkbox = screen.getByRole("checkbox", { name: "Agree" });
    expect(checkbox.className).toContain("border-input");
    expect(checkbox.className).not.toContain("mygist-field");
  });
});
