import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isAllowedLifePilotParentOrigin } from "./lifepilot-parent-origins.js";
import { isValidParentCredentialsMessage, isValidParentReadyMessage } from "./lifepilot-parent-message.js";

describe("isAllowedLifePilotParentOrigin", () => {
  it("allows LifePilot production and local dev", () => {
    expect(isAllowedLifePilotParentOrigin("https://lifepilot.mrbakes.au")).toBe(true);
    expect(isAllowedLifePilotParentOrigin("http://localhost:3000")).toBe(true);
    expect(isAllowedLifePilotParentOrigin("https://evil.example")).toBe(false);
    expect(isAllowedLifePilotParentOrigin("")).toBe(false);
  });
});

describe("parent embed message validation", () => {
  const parent = { id: "parent" };
  let originalParent;

  beforeEach(() => {
    originalParent = globalThis.window?.parent;
    vi.stubGlobal("window", {
      ...globalThis.window,
      parent,
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    if (originalParent) {
      vi.stubGlobal("window", { ...globalThis.window, parent: originalParent });
    }
  });

  it("accepts ready/credentials only from parent with matching handshake", () => {
    const handshakeId = "hs-1";
    const frame = { id: "frame" };

    expect(
      isValidParentReadyMessage(
        {
          origin: "https://lifepilot.mrbakes.au",
          source: parent,
          data: { type: "lifepilot-embed-ready", handshakeId },
        },
        handshakeId,
      ),
    ).toBe(true);

    expect(
      isValidParentReadyMessage(
        {
          origin: "https://lifepilot.mrbakes.au",
          source: frame,
          data: { type: "lifepilot-embed-ready", handshakeId },
        },
        handshakeId,
      ),
    ).toBe(false);

    expect(
      isValidParentCredentialsMessage(
        {
          origin: "https://lifepilot.mrbakes.au",
          source: parent,
          data: {
            type: "lifepilot-embed-credentials",
            handshakeId,
            embedToken: "token",
            tokenExpiresAt: Date.now() + 5_000,
          },
        },
        handshakeId,
      ),
    ).toBe(true);
  });
});