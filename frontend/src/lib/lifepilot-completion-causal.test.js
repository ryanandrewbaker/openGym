import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const memory = new Map();
const sessionStorageStub = {
  getItem: (key) => (memory.has(key) ? memory.get(key) : null),
  setItem: (key, value) => memory.set(key, String(value)),
  removeItem: (key) => memory.delete(key),
  clear: () => memory.clear(),
};

vi.mock("./api.js", () => ({
  api: vi.fn(async () => ({ ok: true })),
}));

vi.mock("../store/useStore.js", () => ({
  useStore: {
    getState: () => ({ active: null }),
  },
}));

vi.mock("../store/useUI.js", () => ({
  useUI: {
    getState: () => ({ toast: vi.fn() }),
  },
}));

vi.mock("./exercises.js", () => ({
  exOr: (id) => ({ n: `ex-${id}` }),
}));

import { api } from "./api.js";
import {
  applyCanonicalExecutionSnapshot,
  resetLpExecutionPaintState,
  resolveLpCompletionCausalRevision,
} from "./lifepilot-workout-bridge.js";
import { getLpContext, notifyLpCompletion } from "./lifepilot.js";

function stubLpContext(context) {
  sessionStorageStub.setItem("lp_context", JSON.stringify(context));
}

describe("completionCausalRevision producer", () => {
  beforeEach(() => {
    memory.clear();
    resetLpExecutionPaintState();
    vi.stubGlobal("sessionStorage", sessionStorageStub);
    vi.mocked(api).mockClear();
  });

  afterEach(() => {
    memory.clear();
    vi.unstubAllGlobals();
  });

  it("without painted revision or active session resolves null (safe degraded path)", () => {
    expect(
      resolveLpCompletionCausalRevision({
        active: null,
        sessionId: "session-1",
        contextCompletionCausalRevision: undefined,
      }),
    ).toBeNull();
  });

  it("resolves last painted revision after active is cleared (finish order)", () => {
    stubLpContext({ mode: "workout", profileId: "p1", externalSessionId: "ext-1" });
    const state = {
      active: {
        id: "ext-1",
        entries: [{ id: "0001", sets: [{ w: 10, r: 10, done: true }] }],
        cur: 0,
      },
    };
    applyCanonicalExecutionSnapshot(
      {
        sessionId: "engine-1",
        externalSessionId: "ext-1",
        plan: [{ exerciseId: "0001", routineSlotId: "slot-a" }],
        performed: [
          {
            exerciseId: "0001",
            routineSlotId: "slot-a",
            sets: [{ setNumber: 1, weightKg: 10, reps: 10, completed: true }],
          },
        ],
        cursor: { phase: "rest", exerciseIndex: 0, setIndex: 0, revision: 7 },
      },
      {
        update: (mut) => mut(state),
        startRest: () => {},
        stopRest: () => {},
      },
    );
    expect(state.active.lpCompletionCausalRevision).toBe(7);

    const capturedOnWorkout = resolveLpCompletionCausalRevision({
      active: state.active,
      sessionId: state.active.id,
      contextCompletionCausalRevision: getLpContext()?.completionCausalRevision,
    });
    expect(capturedOnWorkout).toBe(7);

    state.active = null;
    expect(
      resolveLpCompletionCausalRevision({
        active: state.active,
        sessionId: "ext-1",
        contextCompletionCausalRevision: getLpContext()?.completionCausalRevision,
        workoutCompletionCausalRevision: capturedOnWorkout,
      }),
    ).toBe(7);
  });

  it("notifyLpCompletion sends producer-derived revision without context injection", async () => {
    stubLpContext({ mode: "workout", profileId: "p1", externalSessionId: "ext-2" });
    resetLpExecutionPaintState();
    const state = {
      active: {
        id: "ext-2",
        entries: [
          {
            id: "0001",
            sets: [
              { w: 10, r: 10, done: true, warmup: true },
              { w: 10, r: 10, done: true },
            ],
          },
        ],
        cur: 0,
      },
    };
    applyCanonicalExecutionSnapshot(
      {
        sessionId: "engine-2",
        externalSessionId: "ext-2",
        plan: [{ exerciseId: "0001", routineSlotId: "slot-a" }],
        performed: [
          {
            exerciseId: "0001",
            routineSlotId: "slot-a",
            sets: [{ setNumber: 1, weightKg: 10, reps: 10, completed: true }],
          },
        ],
        cursor: { phase: "rest", exerciseIndex: 0, setIndex: 0, revision: 5 },
      },
      {
        update: (mut) => mut(state),
        startRest: () => {},
        stopRest: () => {},
      },
    );
    const causal = resolveLpCompletionCausalRevision({
      active: state.active,
      sessionId: state.active.id,
      contextCompletionCausalRevision: getLpContext()?.completionCausalRevision,
    });

    await notifyLpCompletion({
      id: "ext-2",
      name: "Test",
      routineId: "r1",
      start: Date.now() - 60_000,
      end: Date.now(),
      entries: [{ id: "0001", sets: [{ done: true, warmup: true, r: 10 }, { done: true, r: 10 }] }],
      lpCompletionCausalRevision: causal,
    });

    expect(api).toHaveBeenCalledTimes(1);
    const body = JSON.parse(vi.mocked(api).mock.calls[0][1].body);
    expect(body.context.completionCausalRevision).toBe(5);
    expect(getLpContext()?.completionCausalRevision).toBeUndefined();
  });
});