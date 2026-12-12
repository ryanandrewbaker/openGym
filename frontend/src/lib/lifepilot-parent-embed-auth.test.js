import { describe, expect, it } from "vitest";
import { isAllowedLifePilotParentOrigin } from "./lifepilot-parent-origins.js";

describe("isAllowedLifePilotParentOrigin", () => {
  it("allows LifePilot production and local dev", () => {
    expect(isAllowedLifePilotParentOrigin("https://lifepilot.mrbakes.au")).toBe(true);
    expect(isAllowedLifePilotParentOrigin("http://localhost:3000")).toBe(true);
    expect(isAllowedLifePilotParentOrigin("https://evil.example")).toBe(false);
    expect(isAllowedLifePilotParentOrigin("")).toBe(false);
  });
});