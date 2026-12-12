import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const memory = new Map();
const boot = vi.fn();
const beginWorkout = vi.fn(() => true);
const emitBeginWorkoutBridge = vi.fn();
const toast = vi.fn();
const onEmbedAuthFailed = vi.fn();

vi.mock("./lifepilot-embed-workout.js", () => ({
  embeddedWorkoutStartAction: vi.fn(),
}));

const lifepilotMocks = vi.hoisted(() => ({
  clearStandaloneLifePilotArtifacts: vi.fn(),
  requiresLifePilotEmbedAuthentication: vi.fn(),
  exchangeLifePilotTokenIfPresent: vi.fn(async () => false),
  ensureLifePilotEmbedAuthenticated: vi.fn(async () => true),
  getLpContext: vi.fn(),
}));

vi.mock("./lifepilot.js", () => lifepilotMocks);

import { embeddedWorkoutStartAction } from "./lifepilot-embed-workout.js";
import { applyEmbeddedWorkoutStart, runLifePilotAppBoot } from "./lifepilot-app-boot.js";

describe("MASIS-309 LifePilot app boot", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    boot.mockResolvedValue(undefined);
    lifepilotMocks.requiresLifePilotEmbedAuthentication.mockReturnValue(false);
    lifepilotMocks.getLpContext.mockReturnValue({
      mode: "workout",
      routineId: "r1",
      externalSessionId: "stale",
    });
    embeddedWorkoutStartAction.mockReturnValue("begin");
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("clears stale embed artifacts and skips embedded workout start in standalone mode", async () => {
    const result = await runLifePilotAppBoot({
      boot,
      beginWorkout,
      emitBeginWorkoutBridge,
      getActive: () => null,
      todayISO: () => "2026-12-12",
      toast,
      t: (value) => value,
      onEmbedAuthFailed,
    });

    expect(lifepilotMocks.clearStandaloneLifePilotArtifacts).toHaveBeenCalledTimes(1);
    expect(result).toEqual({ status: "standalone_ready" });
    expect(beginWorkout).not.toHaveBeenCalled();
    expect(emitBeginWorkoutBridge).not.toHaveBeenCalled();
    expect(embeddedWorkoutStartAction).not.toHaveBeenCalled();
  });

  it("runs embedded workout start only when embed auth is required", async () => {
    lifepilotMocks.requiresLifePilotEmbedAuthentication.mockReturnValue(true);
    lifepilotMocks.getLpContext.mockReturnValue({
      mode: "workout",
      routineId: "r1",
      externalSessionId: "ext-1",
    });

    const result = await runLifePilotAppBoot({
      boot,
      beginWorkout,
      emitBeginWorkoutBridge,
      getActive: () => null,
      todayISO: () => "2026-12-12",
      toast,
      t: (value) => value,
      onEmbedAuthFailed,
    });

    expect(lifepilotMocks.clearStandaloneLifePilotArtifacts).not.toHaveBeenCalled();
    expect(lifepilotMocks.ensureLifePilotEmbedAuthenticated).toHaveBeenCalled();
    expect(result.status).toBe("embed_ready");
    expect(beginWorkout).toHaveBeenCalledWith("r1", null, {
      sessionId: "ext-1",
      prescription: undefined,
    });
  });

  it("applyEmbeddedWorkoutStart returns none without calling beginWorkout", async () => {
    embeddedWorkoutStartAction.mockReturnValue("none");
    const result = await applyEmbeddedWorkoutStart({
      beginWorkout,
      emitBeginWorkoutBridge,
      getActive: () => ({ id: "ext-1", start: Date.now() }),
      todayISO: () => "2026-12-12",
      toast,
      t: (value) => value,
    });
    expect(result).toEqual({ action: "none" });
    expect(beginWorkout).not.toHaveBeenCalled();
  });
});