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
  captureLpCompletionCausalRevisionAtFinish,
  completionCausalRevisionForNotify,
  parseLpCompletionCausalRevision,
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

  it("parseLpCompletionCausalRevision rejects non-integer and coercible junk", () => {
    expect(parseLpCompletionCausalRevision(null)).toBeNull();
    expect(parseLpCompletionCausalRevision(undefined)).toBeNull();
    expect(parseLpCompletionCausalRevision(true)).toBeNull();
    expect(parseLpCompletionCausalRevision("")).toBeNull();
    expect(parseLpCompletionCausalRevision("7")).toBeNull();
    expect(parseLpCompletionCausalRevision(7.5)).toBeNull();
    expect(parseLpCompletionCausalRevision(-1)).toBeNull();
    expect(parseLpCompletionCausalRevision(0)).toBe(0);
    expect(parseLpCompletionCausalRevision(7)).toBe(7);
  });

  it("capture at finish requires matching active session id", () => {
    expect(
      captureLpCompletionCausalRevisionAtFinish({
        active: { id: "ext-a", lpCompletionCausalRevision: 9 },
        sessionId: "ext-b",
      }),
    ).toBeNull();
    expect(
      captureLpCompletionCausalRevisionAtFinish({
        active: { id: "ext-a", lpCompletionCausalRevision: 9 },
        sessionId: "ext-a",
      }),
    ).toBe(9);
  });

  it("capture does not borrow painted revision from another session key domain", () => {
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
        performed: [],
        cursor: { phase: "rest", exerciseIndex: 0, setIndex: 0, revision: 7 },
      },
      {
        update: (mut) => mut(state),
        startRest: () => {},
        stopRest: () => {},
      },
    );
    expect(state.active.lpCompletionCausalRevision).toBe(7);
    const mismatched = captureLpCompletionCausalRevisionAtFinish({
      active: state.active,
      sessionId: "engine-1",
    });
    expect(mismatched).toBeNull();
  });

  it("finishes with painted revision on matching active, preserved through notify", () => {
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

    const capturedOnWorkout = captureLpCompletionCausalRevisionAtFinish({
      active: state.active,
      sessionId: state.active.id,
    });
    expect(capturedOnWorkout).toBe(7);

    state.active = null;
    expect(
      completionCausalRevisionForNotify({ lpCompletionCausalRevision: capturedOnWorkout }),
    ).toBe(7);
    expect(
      resolveLpCompletionCausalRevision({
        active: null,
        sessionId: "ext-1",
        contextCompletionCausalRevision: 99,
        workoutCompletionCausalRevision: capturedOnWorkout,
      }),
    ).toBe(7);
  });

  it("notify preserves captured null on retry despite stale context", async () => {
    stubLpContext({
      mode: "workout",
      profileId: "p1",
      externalSessionId: "ext-null",
      completionCausalRevision: 42,
    });
    await notifyLpCompletion({
      id: "ext-null",
      name: "Test",
      routineId: "r1",
      start: Date.now() - 60_000,
      end: Date.now(),
      entries: [],
      lpCompletionCausalRevision: null,
    });
    const body = JSON.parse(vi.mocked(api).mock.calls[0][1].body);
    expect(body.context.completionCausalRevision).toBeNull();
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
    const causal = captureLpCompletionCausalRevisionAtFinish({
      active: state.active,
      sessionId: state.active.id,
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

  it("retry keeps earlier captured revision when context would promote a different value", async () => {
    stubLpContext({
      mode: "workout",
      profileId: "p1",
      externalSessionId: "ext-retry",
      completionCausalRevision: 1,
    });
    const workout = {
      id: "ext-retry",
      name: "Test",
      routineId: "r1",
      start: Date.now() - 60_000,
      end: Date.now(),
      entries: [],
      lpCompletionCausalRevision: 7,
    };
    await notifyLpCompletion(workout);
    await notifyLpCompletion(workout);
    expect(api).toHaveBeenCalledTimes(2);
    for (const call of vi.mocked(api).mock.calls) {
      const body = JSON.parse(call[1].body);
      expect(body.context.completionCausalRevision).toBe(7);
    }
  });
});