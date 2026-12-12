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
  const parentOrigin = "https://lifepilot.mrbakes.au";
  let originalParent;
  let originalLocation;

  beforeEach(() => {
    originalParent = globalThis.window?.parent;
    originalLocation = globalThis.window?.location;
    vi.stubGlobal("window", {
      ...globalThis.window,
      parent,
      location: { search: `?embed=lifepilot&lp_parent=${encodeURIComponent(parentOrigin)}` },
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    if (originalParent || originalLocation) {
      vi.stubGlobal("window", {
        ...globalThis.window,
        parent: originalParent,
        location: originalLocation,
      });
    }
  });

  it("rejects hostname-only matches on the wrong origin port", () => {
    expect(isAllowedLifePilotParentOrigin("https://lifepilot.mrbakes.au:4443")).toBe(false);
  });

  it("accepts ready/credentials only from parent with matching handshake", () => {
    const handshakeId = "hs-1";
    const frame = { id: "frame" };

    expect(
      isValidParentReadyMessage(
        {
          origin: parentOrigin,
          source: parent,
          data: { type: "lifepilot-embed-ready", handshakeId },
        },
        handshakeId,
      ),
    ).toBe(true);

    expect(
      isValidParentReadyMessage(
        {
          origin: parentOrigin,
          source: frame,
          data: { type: "lifepilot-embed-ready", handshakeId },
        },
        handshakeId,
      ),
    ).toBe(false);

    expect(
      isValidParentCredentialsMessage(
        {
          origin: parentOrigin,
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