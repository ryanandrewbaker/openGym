import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  applyCanonicalExecutionSnapshot,
  bindLpCanonicalExecutionSession,
  emitBeginWorkoutBridge,
  emitFinishWorkoutBridge,
  isApplyingRemoteSnapshot,
  lpOccurrenceFromEntry,
  notifyLpExecutionReady,
  notifyLpSetChanged,
  notifyLpSelectionChanged,
  notifyLpWorkoutFinished,
  notifyLpWorkoutLeft,
  notifyLpWorkoutStarted,
  requestLifePilotExit,
  resetLpExecutionPaintState,
  workoutFinishedPayload,
  workoutStartedPayload,
} from "./lifepilot-workout-bridge.js";

const memory = new Map();
const sessionStorageStub = {
  getItem: (key) => (memory.has(key) ? memory.get(key) : null),
  setItem: (key, value) => memory.set(key, String(value)),
  removeItem: (key) => memory.delete(key),
  clear: () => memory.clear(),
};

function stubLpContext(context) {
  sessionStorageStub.setItem("lp_context", JSON.stringify(context));
}

describe("LifePilot workout lifecycle bridge", () => {
  beforeEach(() => {
    memory.clear();
    resetLpExecutionPaintState();
    vi.stubGlobal("sessionStorage", sessionStorageStub);
  });

  afterEach(() => {
    memory.clear();
    vi.unstubAllGlobals();
  });

  it("posts started, finished, left, and exit payloads to the native handler", () => {
    stubLpContext({ mode: "workout", routineId: "r1", externalSessionId: "session-1" });
    const posted = [];
    const win = {
      webkit: {
        messageHandlers: {
          lifepilot: { postMessage: (payload) => posted.push(payload) },
        },
      },
    };
    win.parent = win;
    vi.stubGlobal("window", win);

    const startedAt = Date.parse("2026-09-24T01:34:22.154Z");
    const endedAt = Date.parse("2026-09-24T02:01:32.313Z");
    notifyLpWorkoutStarted("session-1", startedAt);
    notifyLpWorkoutFinished("session-1", endedAt);
    notifyLpWorkoutLeft("session-1", true);
    requestLifePilotExit();

    expect(posted).toEqual([
      {
        type: "lifepilot-workout-started",
        sessionId: "session-1",
        startedAt: "2026-09-24T01:34:22.154Z",
      },
      {
        type: "lifepilot-workout-finished",
        sessionId: "session-1",
        endedAt: "2026-09-24T02:01:32.313Z",
      },
      {
        type: "lifepilot-workout-left",
        sessionId: "session-1",
        hasLoggedSets: true,
      },
      { type: "lifepilot-exit-workout" },
    ]);
  });

  it("maps beginWorkout and doFinishWorkout clocks onto the native payloads", () => {
    stubLpContext({ mode: "workout", routineId: "r1", externalSessionId: "session-1" });
    const posted = [];
    const win = {
      webkit: {
        messageHandlers: {
          lifepilot: { postMessage: (payload) => posted.push(payload) },
        },
      },
    };
    win.parent = win;
    vi.stubGlobal("window", win);

    const startedAt = Date.parse("2026-09-24T01:34:22.154Z");
    const endedAt = Date.parse("2026-09-24T02:01:32.313Z");
    emitBeginWorkoutBridge({ id: "session-1", start: startedAt });
    emitFinishWorkoutBridge({ id: "session-1", end: endedAt });

    expect(workoutStartedPayload("session-1", startedAt)).toEqual(posted[0]);
    expect(workoutFinishedPayload("session-1", endedAt)).toEqual(posted[1]);
  });

  it("does not emit workout lifecycle events in manage mode", () => {
    stubLpContext({ mode: "manage", routineId: "r1" });
    const posted = [];
    const win = {
      webkit: {
        messageHandlers: {
          lifepilot: { postMessage: (payload) => posted.push(payload) },
        },
      },
    };
    win.parent = win;
    vi.stubGlobal("window", win);

    notifyLpWorkoutStarted("session-1", Date.now());
    notifyLpWorkoutFinished("session-1", Date.now());
    expect(posted).toEqual([]);
  });

  it("posts a local set change and does not emit one when painting a remote snapshot", () => {
    stubLpContext({ mode: "workout", routineId: "r1", externalSessionId: "session-1" });
    const posted = [];
    const win = {
      webkit: {
        messageHandlers: {
          lifepilot: { postMessage: (payload) => posted.push(payload) },
        },
      },
    };
    win.parent = win;
    vi.stubGlobal("window", win);

    notifyLpSetChanged({
      exerciseId: "bench",
      setNumber: 1,
      loadKg: 34,
      reps: 8,
      completed: true,
    });
    expect(posted).toEqual([
      expect.objectContaining({
        type: "lifepilot-set-changed",
        exerciseId: "bench",
        setNumber: 1,
        completed: true,
      }),
    ]);
    posted.length = 0;

    const entry = { id: "bench", sets: [{ w: 32, r: 8, done: false }] };
    applyCanonicalExecutionSnapshot(
      {
        performed: [
          {
            exerciseId: "bench",
            sets: [{ setNumber: 1, weightKg: 34, reps: 8, completed: true }],
          },
        ],
        cursor: { phase: "rest", restEndsAt: "2026-10-03T10:02:30.000Z" },
      },
      {
        update: (mut) => mut({ active: { entries: [entry] } }),
        startRest: () => {},
        stopRest: () => {},
      },
    );
    expect(entry.sets[0].done).toBe(true);
    expect(entry.sets[0].w).toBe(34);
    expect(posted).toEqual([]);
    expect(isApplyingRemoteSnapshot()).toBe(false);
  });

  it("applies current selected load and reps without echoing a local change", () => {
    stubLpContext({ mode: "workout", routineId: "r1", externalSessionId: "session-1" });
    const posted = [];
    const win = {
      webkit: {
        messageHandlers: {
          lifepilot: { postMessage: (payload) => posted.push(payload) },
        },
      },
    };
    win.parent = win;
    vi.stubGlobal("window", win);

    const entry = { id: "bench", sets: [{ w: 34, r: 8, done: false }] };
    applyCanonicalExecutionSnapshot(
      {
        plan: [{ exerciseId: "bench" }],
        performed: [],
        cursor: {
          phase: "setReady",
          exerciseIndex: 0,
          setIndex: 0,
          selectedLoadKg: 36,
          selectedReps: 9,
        },
      },
      {
        update: (mut) => {
          mut({ active: { entries: [entry] } });
          notifyLpSelectionChanged({
            exerciseId: "bench",
            setNumber: 1,
            loadKg: 36,
            reps: 9,
          });
        },
        startRest: () => {},
        stopRest: () => {},
      },
    );
    expect(entry.sets[0].w).toBe(36);
    expect(entry.sets[0].r).toBe(9);
    expect(entry.sets[0].done).toBe(false);
    expect(posted).toEqual([]);

    applyingFlagCheck();
    notifyLpSelectionChanged({
      exerciseId: "bench",
      setNumber: 1,
      loadKg: 38,
      reps: 8,
    });
    expect(posted).toEqual([
      expect.objectContaining({
        type: "lifepilot-selection-changed",
        exerciseId: "bench",
        loadKg: 38,
        reps: 8,
      }),
    ]);
  });

  it("posts execution-ready and follows the watch exercise cursor", () => {
    stubLpContext({ mode: "workout", routineId: "r1", externalSessionId: "session-1" });
    const posted = [];
    const win = {
      webkit: {
        messageHandlers: {
          lifepilot: { postMessage: (payload) => posted.push(payload) },
        },
      },
    };
    win.parent = win;
    vi.stubGlobal("window", win);

    notifyLpExecutionReady();
    expect(posted).toEqual([{ type: "lifepilot-execution-ready" }]);

    const bench = { id: "bench", sets: [{ w: 34, r: 8, done: false }, { w: 34, r: 8, done: false }] };
    const closeGrip = { id: "close-grip", sets: [{ w: 22, r: 10, done: false }] };
    const state = { active: { entries: [bench, closeGrip], cur: 0 } };
    applyCanonicalExecutionSnapshot(
      {
        plan: [{ exerciseId: "bench" }, { exerciseId: "close-grip" }],
        performed: [
          {
            exerciseId: "bench",
            sets: [
              { setNumber: 1, weightKg: 34, reps: 8, completed: true },
              { setNumber: 2, weightKg: 34, reps: 8, completed: true },
            ],
          },
        ],
        cursor: {
          phase: "rest",
          exerciseIndex: 1,
          setIndex: 0,
          restEndsAt: "2026-10-03T10:03:00.000Z",
        },
      },
      {
        update: (mut) => mut(state),
        startRest: () => {},
        stopRest: () => {},
      },
    );
    expect(state.active.cur).toBe(1);
    expect(bench.sets[0].done).toBe(true);
    expect(bench.sets[1].done).toBe(true);
  });

  it("restarts the rest timer when a new restEndsAt arrives", () => {
    const startRest = vi.fn();
    const stopRest = vi.fn();
  const bench = { id: "bench", sets: [{ w: 34, r: 8, done: true }, { w: 34, r: 8, done: false }] };
    applyCanonicalExecutionSnapshot(
      {
        sessionId: "session-rest",
        cursor: { phase: "rest", restEndsAt: "2099-01-01T00:01:00.000Z" },
      },
      {
        update: (mut) => mut({ active: { entries: [bench] } }),
        startRest,
        stopRest,
      },
    );
    expect(startRest).toHaveBeenCalledTimes(1);
    startRest.mockClear();
    applyCanonicalExecutionSnapshot(
      {
        sessionId: "session-rest",
        cursor: { phase: "rest", restEndsAt: "2099-01-01T00:02:00.000Z" },
      },
      {
        update: (mut) => mut({ active: { entries: [bench] } }),
        startRest,
        stopRest,
      },
    );
    expect(startRest).toHaveBeenCalledTimes(1);
  });

  it("keeps the open exercise when a later set is logged and the canonical cursor is still on the first exercise", () => {
    const bench = { id: "bench", sets: [{ w: 34, r: 8, done: true }, { w: 34, r: 8, done: false }] };
    const row = { id: "row", sets: [{ w: 22, r: 10, done: true }, { w: 22, r: 10, done: false }] };
    const state = { active: { entries: [bench, row], cur: 0 } };
    bindLpCanonicalExecutionSession("session-rewind");
    const apply = (snapshot) => applyCanonicalExecutionSnapshot(snapshot, {
      update: (mut) => mut(state),
      startRest: () => {},
      stopRest: () => {},
    });
    apply({
      sessionId: "session-rewind",
      plan: [{ exerciseId: "bench" }, { exerciseId: "row" }],
      performed: [],
      cursor: { phase: "setReady", exerciseIndex: 0, setIndex: 0 },
    });
    expect(state.active.cur).toBe(0);
    state.active.cur = 1;
    apply({
      sessionId: "session-rewind",
      plan: [{ exerciseId: "bench" }, { exerciseId: "row" }],
      performed: [
        { exerciseId: "row", sets: [{ setNumber: 2, weightKg: 22, reps: 10, completed: true }] },
      ],
      cursor: { phase: "setReady", exerciseIndex: 0, setIndex: 1 },
    });
    expect(state.active.cur).toBe(1);
    expect(row.sets[1].done).toBe(true);
  });

  it("does not replace a locally initialised set with a one-rep snapshot", () => {
    const curl = { id: "curl", sets: [{ w: 12, r: 10, done: false }, { w: 12, r: 10, done: false }] };
    const state = { active: { entries: [curl], cur: 0 } };
    applyCanonicalExecutionSnapshot(
      {
        sessionId: "adhoc-one-rep",
        plan: [{ exerciseId: "curl", loadKg: null, repsMin: 1, repsMax: 1 }],
        performed: [
          { exerciseId: "curl", sets: [{ setNumber: 1, weightKg: null, reps: 1, completed: false }] },
        ],
        cursor: {
          phase: "setReady",
          exerciseIndex: 0,
          setIndex: 0,
          selectedLoadKg: null,
          selectedReps: 1,
        },
      },
      {
        update: (mut) => mut(state),
        startRest: () => {},
        stopRest: () => {},
      },
    );
    expect(curl.sets[0]).toMatchObject({ w: 12, r: 10, done: false });
    expect(curl.sets[1]).toMatchObject({ w: 12, r: 10, done: false });
  });

  it("keeps a completed set and an explicit selection when the snapshot reconnects", () => {
    const curl = {
      id: "curl",
      sets: [
        { w: 12, r: 10, done: true },
        { w: 14, r: 11, done: false },
      ],
    };
    const state = { active: { entries: [curl], cur: 0 } };
    applyCanonicalExecutionSnapshot(
      {
        sessionId: "adhoc-reconnect",
        plan: [{ exerciseId: "curl", loadKg: 12, repsMin: 8, repsMax: 12 }],
        performed: [
          { exerciseId: "curl", sets: [{ setNumber: 1, weightKg: 12, reps: 10, completed: true }] },
        ],
        cursor: {
          phase: "setReady",
          exerciseIndex: 0,
          setIndex: 1,
          selectedLoadKg: 14,
          selectedReps: 11,
        },
      },
      {
        update: (mut) => mut(state),
        startRest: () => {},
        stopRest: () => {},
      },
    );
    expect(curl.sets[0]).toMatchObject({ w: 12, r: 10, done: true });
    expect(curl.sets[1]).toMatchObject({ w: 14, r: 11, done: false });
  });

  it("paints and emits duplicate exercise occurrences independently by routine slot", () => {
    stubLpContext({ mode: "workout", routineId: "r1", externalSessionId: "session-dup" });
    resetLpExecutionPaintState();
    const posted = [];
    const win = {
      webkit: {
        messageHandlers: {
          lifepilot: { postMessage: (payload) => posted.push(payload) },
        },
      },
    };
    win.parent = win;
    vi.stubGlobal("window", win);

    const first = { id: "bench", sets: [{ w: 30, r: 8, done: false }] };
    const second = { id: "bench", sets: [{ w: 40, r: 5, done: false }] };
    const state = { active: { entries: [first, second], cur: 0 } };
    applyCanonicalExecutionSnapshot(
      {
        sessionId: "engine-dup",
        plan: [
          { exerciseId: "bench", routineSlotId: "slot-a" },
          { exerciseId: "bench", routineSlotId: "slot-b" },
        ],
        performed: [
          {
            exerciseId: "bench",
            routineSlotId: "slot-b",
            sets: [{ setNumber: 1, weightKg: 42, reps: 6, completed: true }],
          },
        ],
        cursor: {
          phase: "setReady",
          exerciseIndex: 1,
          setIndex: 0,
          selectedLoadKg: 42,
          selectedReps: 6,
        },
      },
      {
        update: (mut) => mut(state),
        startRest: () => {},
        stopRest: () => {},
      },
    );
    expect(first.sets[0].done).toBe(false);
    expect(second.sets[0]).toMatchObject({ w: 42, r: 6, done: true });
    expect(state.active.cur).toBe(1);

    const occurrence = lpOccurrenceFromEntry(state.active, 1);
    expect(occurrence).toMatchObject({
      exerciseId: "bench",
      entryIndex: 1,
      routineSlotId: "slot-b",
      routineSlotIndex: 1,
    });
    posted.length = 0;
    notifyLpSetChanged({
      ...occurrence,
      setNumber: 1,
      loadKg: 44,
      reps: 6,
      completed: false,
    });
    expect(posted).toEqual([
      expect.objectContaining({
        type: "lifepilot-set-changed",
        exerciseId: "bench",
        entryIndex: 1,
        routineSlotId: "slot-b",
        routineSlotIndex: 1,
      }),
    ]);
  });
});

function applyingFlagCheck() {
  expect(isApplyingRemoteSnapshot()).toBe(false);
}
