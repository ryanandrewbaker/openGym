import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { validateFullV3SessionPrescription } from "../lib/lifepilot-prescription-v3-validate.js";
import { registerLifePilotRoutes } from "./lifepilot.js";
import { routineMappingsFromState } from "./lifepilot-schedule.js";
import { LEGACY_ADJUSTABLE_DUMBBELL_LOADS } from "../lib/equipment-core.js";

const SERVICE_SECRET = "test-service-secret";

function makeHarness() {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "opengym-lp-"));
  const SECRET = "bridge-secret";
  const db = { users: [], creds: [], subs: [], invites: [] };
  const routes = {};
  let lastResponse = null;

  const json = (_res, status, body, headers = {}) => {
    lastResponse = { status, body, headers };
    return lastResponse;
  };

  registerLifePilotRoutes(routes, {
    db,
    saveDb: () => {},
    stateFile: (uid) => path.join(dataDir, `state-${uid}.json`),
    readState(uid) {
      try {
        return JSON.parse(fs.readFileSync(path.join(dataDir, `state-${uid}.json`), "utf8"));
      } catch {
        return null;
      }
    },
    atomicWrite(file, content) {
      fs.writeFileSync(file, content);
    },
    json,
    readBody: async (req) => req.body,
    makeSession: () => "session",
    sessionCookie: () => "session=1",
    SECRET,
    dataDir,
    readSession: () => null,
  });

  async function call(route, body, { auth = true } = {}) {
    const req = {
      headers: auth ? { authorization: `Bearer ${SERVICE_SECRET}` } : {},
      body,
    };
    await routes[route](req, json);
    return lastResponse;
  }

  return { db, call, dataDir, SECRET };
}

test("manage-session token exchanges without workout fields", async () => {
  const { call } = makeHarness();

  const provisioned = await call("POST /integrations/lifepilot/provision", {
    profileId: "profile-manage",
    displayName: "Ryan",
  });
  assert.equal(provisioned.status, 200);

  const manage = await call("POST /integrations/lifepilot/manage-session", {
    profileId: "profile-manage",
    openGymUserId: provisioned.body.openGymUserId,
  });
  assert.equal(manage.status, 200);
  assert.ok(manage.body.token);

  const exchanged = await call(
    "POST /integrations/lifepilot/exchange-token",
    { token: manage.body.token },
    { auth: false },
  );
  assert.equal(exchanged.status, 200);
  assert.equal(exchanged.body.context.mode, "manage");
  assert.equal(exchanged.body.context.profileId, "profile-manage");
  assert.equal(exchanged.body.context.externalSessionId, null);
  assert.equal(exchanged.body.context.routineId, null);
  assert.equal(exchanged.body.context.wellnessOccurrenceId, null);
});

test("PB reset is service authenticated, profile scoped, persisted and retry safe", async () => {
  const { call, dataDir } = makeHarness();
  const a = await call("POST /integrations/lifepilot/provision", { profileId: "profile-a", displayName: "A" });
  const b = await call("POST /integrations/lifepilot/provision", { profileId: "profile-b", displayName: "B" });
  const aFile = path.join(dataDir, `state-${a.body.openGymUserId}.json`);
  const bFile = path.join(dataDir, `state-${b.body.openGymUserId}.json`);
  const originalA = JSON.parse(fs.readFileSync(aFile, "utf8"));
  const originalB = fs.readFileSync(bFile, "utf8");
  const resetAt = new Date(Date.now() - 1000).toISOString();
  const identity = { profileId: "profile-a", openGymUserId: a.body.openGymUserId };
  const status = await call("POST /integrations/lifepilot/pb-reset/status", identity);
  assert.equal(status.body.pbResetAt, null);
  assert.equal((await call("POST /integrations/lifepilot/pb-reset", { ...identity, resetId: "op-1", resetAt, expectedStateTs: status.body.stateTs }, { auth: false })).status, 401);
  assert.equal((await call("POST /integrations/lifepilot/pb-reset", { profileId: "profile-b", openGymUserId: a.body.openGymUserId, resetId: "op-1", resetAt, expectedStateTs: status.body.stateTs })).status, 404);
  const applied = await call("POST /integrations/lifepilot/pb-reset", { ...identity, resetId: "op-1", resetAt, expectedStateTs: status.body.stateTs });
  assert.equal(applied.status, 200);
  assert.equal(applied.body.pbResetAt, resetAt);
  const retry = await call("POST /integrations/lifepilot/pb-reset", { ...identity, resetId: "op-1", resetAt, expectedStateTs: status.body.stateTs });
  assert.equal(retry.body.unchanged, true);
  const storedA = JSON.parse(fs.readFileSync(aFile, "utf8"));
  assert.deepEqual(storedA.workouts, originalA.workouts);
  assert.deepEqual(storedA.routines, originalA.routines);
  assert.equal(fs.readFileSync(bFile, "utf8"), originalB);
  const rolled = await call("POST /integrations/lifepilot/pb-reset/rollback", { ...identity, resetId: "op-1", expectedResetAt: resetAt });
  assert.equal(rolled.status, 200);
  assert.equal(rolled.body.pbResetAt, null);
  assert.deepEqual(rolled.body.lastRollback, { id: "op-1", at: resetAt, previousAt: null });
  const afterRollback = fs.readFileSync(aFile, "utf8");
  const rollbackRetry = await call("POST /integrations/lifepilot/pb-reset/rollback", { ...identity, resetId: "op-1", expectedResetAt: resetAt });
  assert.equal(rollbackRetry.status, 200);
  assert.equal(rollbackRetry.body.unchanged, true);
  assert.equal(fs.readFileSync(aFile, "utf8"), afterRollback);
});

test("workout session token includes mode workout and requires session context", async () => {
  const { call } = makeHarness();

  const provisioned = await call("POST /integrations/lifepilot/provision", {
    profileId: "profile-workout",
    displayName: "Ryan",
  });

  const session = await call("POST /integrations/lifepilot/session", {
    profileId: "profile-workout",
    openGymUserId: provisioned.body.openGymUserId,
    externalSessionId: "ext-1",
    routineId: provisioned.body.routines[0].openGymRoutineId,
    wellnessOccurrenceId: "occ-1",
  });
  assert.equal(session.status, 200);

  const exchanged = await call(
    "POST /integrations/lifepilot/exchange-token",
    { token: session.body.token },
    { auth: false },
  );
  assert.equal(exchanged.status, 200);
  assert.equal(exchanged.body.context.mode, "workout");
  assert.equal(exchanged.body.context.externalSessionId, "ext-1");
});

test("MASIS-309 bridge token survives server prefetch and iframe browser exchange", async () => {
  const { call } = makeHarness();

  const provisioned = await call("POST /integrations/lifepilot/provision", {
    profileId: "profile-prefetch-replay",
    displayName: "Ryan",
  });

  const session = await call("POST /integrations/lifepilot/session", {
    profileId: "profile-prefetch-replay",
    openGymUserId: provisioned.body.openGymUserId,
    externalSessionId: "ext-prefetch",
    routineId: provisioned.body.routines[0].openGymRoutineId,
  });
  assert.equal(session.status, 200);
  const token = session.body.token;

  const prefetch = await call("POST /integrations/lifepilot/exchange-token", { token }, { auth: false });
  assert.equal(prefetch.status, 200);

  const iframe = await call("POST /integrations/lifepilot/exchange-token", { token }, { auth: false });
  assert.equal(iframe.status, 200);
  assert.equal(iframe.body.context.externalSessionId, "ext-prefetch");
});

test("workout session token carries an optional LifePilot prescription", async () => {
  const { call } = makeHarness();

  const provisioned = await call("POST /integrations/lifepilot/provision", {
    profileId: "profile-prescription",
    displayName: "Ryan",
  });

  const session = await call("POST /integrations/lifepilot/session", {
    profileId: "profile-prescription",
    openGymUserId: provisioned.body.openGymUserId,
    externalSessionId: "ext-rx",
    routineId: provisioned.body.routines[0].openGymRoutineId,
    prescription: [
      { exerciseId: "0025", sets: 4, loadKg: 34, repsMin: 8, repsMax: 12 },
      { exerciseId: "0334", sets: 3, loadKg: null, repsMin: 8, repsMax: 12 },
    ],
  });
  assert.equal(session.status, 200);

  const exchanged = await call(
    "POST /integrations/lifepilot/exchange-token",
    { token: session.body.token },
    { auth: false },
  );
  assert.equal(exchanged.status, 200);
  assert.deepEqual(exchanged.body.context.prescription, [
    { exerciseId: "0025", sets: 4, loadKg: 34, repsMin: 8, repsMax: 12 },
    { exerciseId: "0334", sets: 3, loadKg: null, repsMin: 8, repsMax: 12 },
  ]);
});

test("routines endpoint reflects state.week including renamed and moved routines", async () => {
  const { call, dataDir } = makeHarness();

  const provisioned = await call("POST /integrations/lifepilot/provision", {
    profileId: "profile-routines",
    displayName: "Ryan",
  });
  const userId = provisioned.body.openGymUserId;

  const customState = {
    routines: [{ id: "r1", name: "Dumbbell Day 1", emoji: "barbell", ex: [] }],
    week: { 6: "r1" },
  };
  fs.writeFileSync(path.join(dataDir, `state-${userId}.json`), JSON.stringify(customState));

  const routines = await call("POST /integrations/lifepilot/routines", {
    profileId: "profile-routines",
    openGymUserId: userId,
  });
  assert.equal(routines.status, 200);
  assert.deepEqual(routines.body.routines, [
    { weekdayIndex: 6, openGymRoutineId: "r1", routineName: "Dumbbell Day 1" },
  ]);
});

test("routine endpoint returns planned exercises for a routine", async () => {
  const { call, dataDir } = makeHarness();

  const provisioned = await call("POST /integrations/lifepilot/provision", {
    profileId: "profile-routine-detail",
    displayName: "Ryan",
  });
  const userId = provisioned.body.openGymUserId;
  const routineId = provisioned.body.routines[0].openGymRoutineId;

  const routine = await call("POST /integrations/lifepilot/routine", {
    profileId: "profile-routine-detail",
    openGymUserId: userId,
    routineId,
  });

  assert.equal(routine.status, 200);
  assert.equal(routine.body.id, routineId);
  assert.ok(Array.isArray(routine.body.exercises));
  assert.ok(routine.body.exercises.length > 0);
  assert.ok(routine.body.exercises[0].exerciseId);
  assert.ok(routine.body.exercises[0].exerciseName);
  const lateral = routine.body.exercises.find((exercise) => exercise.exerciseId === "0334");
  assert.ok(lateral);
  assert.equal(lateral.equipmentId, "adjustable-dumbbells");
  assert.ok(Array.isArray(lateral.loadsKg));
  assert.deepEqual(lateral.loadsKg, [5, 7, 9, 11, 13, 15, 18, 20, 22, 25, 27, 29, 32, 34, 36, 38, 40]);
  assert.equal(lateral.loadsKg.includes(23), false);
});

test("routine endpoint exposes template vs progression loads and semantics for 0289", async () => {
  const { call, dataDir } = makeHarness();

  const provisioned = await call("POST /integrations/lifepilot/provision", {
    profileId: "profile-load-semantics",
    displayName: "Ryan",
  });
  const userId = provisioned.body.openGymUserId;
  const routineId = provisioned.body.routines[0].openGymRoutineId;
  const file = path.join(dataDir, `state-${userId}.json`);
  const state = JSON.parse(fs.readFileSync(file, "utf8"));
  const routine = state.routines.find((entry) => entry.id === routineId);
  routine.ex = [
    { id: "0289", sets: 4, reps: 10, weight: 18 },
    { id: "0334", sets: 3, reps: 12, weight: 9, repsMin: 8 },
    { id: "2188", sets: 3, reps: 10, weight: 13 },
    { id: "0025", sets: 4, reps: 8, weight: 60 },
  ];
  state.workouts = [
    {
      id: "w-0289",
      entries: [{ id: "0289", sets: [{ w: 36, r: 8, done: true }, { w: 36, r: 8, done: true }] }],
    },
  ];
  state.exWeights = { "0289": { w: 36, d: "2026-11-20" } };
  fs.writeFileSync(file, JSON.stringify(state));

  const detail = await call("POST /integrations/lifepilot/routine", {
    profileId: "profile-load-semantics",
    openGymUserId: userId,
    routineId,
  });

  const bench = detail.body.exercises.find((exercise) => exercise.exerciseId === "0289");
  assert.equal(bench.currentLoadKg, 18);
  assert.equal(bench.routineTemplateLoadKg, 18);
  assert.equal(bench.progressionWorkingLoadKg, 36);
  assert.equal(bench.progressionLoadSource, "ex_weights");
  assert.equal(bench.loadSemantics, "per_implement");
  assert.equal(bench.implementsPerSet, 2);

  const lateral = detail.body.exercises.find((exercise) => exercise.exerciseId === "0334");
  assert.equal(lateral.loadSemantics, "per_implement");
  assert.equal(lateral.implementsPerSet, 2);

  assert.equal(bench.templateNextAvailableLoadKg, 20);
  assert.equal(bench.progressionNextAvailableLoadKg, 38);
  assert.equal(bench.nextAvailableLoadKg, 20);
  assert.equal(bench.templateLadderReference, "routine_template");

  const triceps = detail.body.exercises.find((exercise) => exercise.exerciseId === "2188");
  assert.equal(triceps.loadSemantics, "per_implement");
  assert.equal(triceps.implementsPerSet, 1);

  const barbell = detail.body.exercises.find((exercise) => exercise.exerciseId === "0025");
  assert.equal(barbell.loadSemantics, "barbell_total");
});

test("routine endpoint uses the custom exercise name instead of its id", async () => {
  const { call, dataDir } = makeHarness();

  const provisioned = await call("POST /integrations/lifepilot/provision", {
    profileId: "profile-custom-name",
    displayName: "Ryan",
  });
  const userId = provisioned.body.openGymUserId;
  const customId = "cmusddpvgv7c8l";
  const state = {
    customEx: [
      { id: customId, n: "single arm lat pulldown", bp: "back", desc: "", tg: "", eq: "custom", custom: true },
    ],
    routines: [
      {
        id: "custom-day",
        name: "Sunday",
        ex: [
          { id: "0293", sets: 3, reps: 12 },
          { id: customId, sets: 3, reps: 8, repsMin: 6 },
        ],
      },
    ],
  };
  fs.writeFileSync(path.join(dataDir, `state-${userId}.json`), JSON.stringify(state));

  const routine = await call("POST /integrations/lifepilot/routine", {
    profileId: "profile-custom-name",
    openGymUserId: userId,
    routineId: "custom-day",
  });

  assert.equal(routine.status, 200);
  const catalogue = routine.body.exercises.find((exercise) => exercise.exerciseId === "0293");
  const custom = routine.body.exercises.find((exercise) => exercise.exerciseId === customId);
  assert.equal(catalogue.exerciseName, "dumbbell bent over row");
  assert.equal(custom.exerciseName, "single arm lat pulldown");
});

test("existing provisioned user keeps custom routines and schedule", async () => {
  const { call, db, dataDir } = makeHarness();

  const first = await call("POST /integrations/lifepilot/provision", {
    profileId: "profile-existing",
    displayName: "Ryan",
  });
  const userId = first.body.openGymUserId;

  const customState = {
    routines: [
      { id: "custom-1", name: "My Custom Routine", emoji: "barbell", ex: [] },
      { id: "custom-2", name: "Another", emoji: "pullup", ex: [] },
    ],
    week: { 2: "custom-1" },
  };
  fs.writeFileSync(path.join(dataDir, `state-${userId}.json`), JSON.stringify(customState));

  const second = await call("POST /integrations/lifepilot/provision", {
    profileId: "profile-existing",
    displayName: "Ryan",
  });
  assert.equal(second.status, 200);
  assert.deepEqual(second.body.routines, routineMappingsFromState(customState));
  assert.equal(db.users.filter((user) => user.lifepilotProfileId === "profile-existing").length, 1);
});

test("new provision seeds week mappings from generated routine IDs", async () => {
  const { call, dataDir } = makeHarness();

  const provisioned = await call("POST /integrations/lifepilot/provision", {
    profileId: "profile-seed",
    displayName: "Ryan",
  });
  assert.equal(provisioned.status, 200);
  assert.equal(provisioned.body.routines.length, 3);

  const state = JSON.parse(
    fs.readFileSync(path.join(dataDir, `state-${provisioned.body.openGymUserId}.json`), "utf8"),
  );
  for (const mapping of provisioned.body.routines) {
    assert.equal(state.week[String(mapping.weekdayIndex)], mapping.openGymRoutineId);
    assert.ok(state.routines.some((routine) => routine.id === mapping.openGymRoutineId));
  }
});

test("routine loads omit 23 kg when stored equipment still has the old default", async () => {
  const { call, dataDir } = makeHarness();
  const provisioned = await call("POST /integrations/lifepilot/provision", {
    profileId: "profile-legacy-ladder",
    displayName: "Ryan",
  });
  const userId = provisioned.body.openGymUserId;
  const file = path.join(dataDir, `state-${userId}.json`);
  const state = JSON.parse(fs.readFileSync(file, "utf8"));
  state.equipment = [{
    id: "adjustable-dumbbells",
    name: "Adjustable dumbbells",
    eq: "dumbbell",
    unit: "kg",
    loads: [...LEGACY_ADJUSTABLE_DUMBBELL_LOADS],
  }];
  state.workouts = [{
    id: "logged-23",
    entries: [{ id: "0334", sets: [{ w: 23, r: 12, done: true }] }],
  }];
  fs.writeFileSync(file, JSON.stringify(state));

  const routineId = provisioned.body.routines.find((routine) => routine.routineName === "Push Day").openGymRoutineId;
  const routine = await call("POST /integrations/lifepilot/routine", {
    profileId: "profile-legacy-ladder",
    openGymUserId: userId,
    routineId,
  });
  const lateral = routine.body.exercises.find((exercise) => exercise.exerciseId === "0334");
  assert.equal(lateral.loadsKg.includes(22), true);
  assert.equal(lateral.loadsKg.includes(23), false);

  const stored = JSON.parse(fs.readFileSync(file, "utf8"));
  assert.equal(stored.workouts[0].entries[0].sets[0].w, 23);
  assert.equal(stored.equipment[0].loads.includes(23), true);
});

test("import-routine appends an unscheduled copy including skipped planned lifts", async () => {
  const { call, dataDir } = makeHarness();
  const provisioned = await call("POST /integrations/lifepilot/provision", {
    profileId: "profile-import",
    displayName: "Ryan",
  });
  const userId = provisioned.body.openGymUserId;
  const file = path.join(dataDir, `state-${userId}.json`);
  const before = JSON.parse(fs.readFileSync(file, "utf8"));
  const weekBefore = JSON.parse(JSON.stringify(before.week));
  const routineCount = (before.routines || []).length;

  const imported = await call("POST /integrations/lifepilot/import-routine", {
    openGymUserId: userId,
    name: "Copied from James - Chest + Triceps Saturday",
    exercises: [
      { exerciseId: "0025", name: "Dumbbell Bench Press", sets: 3, reps: 8, weightKg: 34 },
      { exerciseId: "close-grip", name: "Close-Grip Dumbbell Press", sets: 3, reps: 10, weightKg: 22 },
    ],
  });

  assert.equal(imported.status, 200);
  assert.equal(imported.body.ok, true);
  assert.equal(imported.body.name, "Copied from James - Chest + Triceps Saturday");
  assert.ok(imported.body.routineId);

  const after = JSON.parse(fs.readFileSync(file, "utf8"));
  assert.deepEqual(after.week, weekBefore);
  assert.equal((after.routines || []).length, routineCount + 1);
  const routine = after.routines.find((entry) => entry.id === imported.body.routineId);
  assert.ok(routine);
  assert.equal(routine.name, "Copied from James - Chest + Triceps Saturday");
  assert.equal(routine.ex[0].id, "0025");
  assert.equal(routine.ex[0].sets, 3);
  assert.equal(routine.ex[0].reps, 8);
  assert.equal(routine.ex[0].weight, 34);
  assert.notEqual(routine.ex[1].id, "close-grip");
  assert.equal(routine.ex[1].sets, 3);
  assert.equal(routine.ex[1].reps, 10);
  assert.equal(routine.ex[1].weight, 22);
  const custom = (after.customEx || []).find((entry) => entry.id === routine.ex[1].id);
  assert.equal(custom.n, "Close-Grip Dumbbell Press");
  assert.equal(Object.prototype.hasOwnProperty.call(after, "rotation"), false);
});

test("schedule write stores a 14-day rotation and conflicts on a stale snapshot", async () => {
  const { call, dataDir } = makeHarness();
  const provisioned = await call("POST /integrations/lifepilot/provision", {
    profileId: "profile-schedule-write",
    displayName: "Ryan",
  });
  const userId = provisioned.body.openGymUserId;
  const routineId = provisioned.body.routines[0].openGymRoutineId;
  const file = path.join(dataDir, `state-${userId}.json`);
  const before = JSON.parse(fs.readFileSync(file, "utf8"));
  before._ts = 1_000;
  fs.writeFileSync(file, JSON.stringify(before));

  const conflict = await call("POST /integrations/lifepilot/schedule", {
    profileId: "profile-schedule-write",
    openGymUserId: userId,
    routines: provisioned.body.routines,
    rotation: {
      anchor: "2026-10-05",
      length: 14,
      slots: { 0: { openGymRoutineId: routineId } },
    },
    baseUpdatedAt: 500,
  });
  assert.equal(conflict.status, 409);
  assert.equal(conflict.body.error, "schedule_conflict");

  const written = await call("POST /integrations/lifepilot/schedule", {
    profileId: "profile-schedule-write",
    openGymUserId: userId,
    routines: provisioned.body.routines,
    rotation: {
      anchor: "2026-10-05",
      length: 14,
      slots: { 0: { openGymRoutineId: routineId } },
    },
    baseUpdatedAt: 1_000,
  });
  assert.equal(written.status, 200);
  assert.equal(written.body.rotation.anchor, "2026-10-05");
  assert.equal(written.body.rotation.slots["0"].openGymRoutineId, routineId);
});


test("MASIS-157 v2 full per-set loads survive session token exchange without flattening", async () => {
  const { call, dataDir } = makeHarness();
  const profileId = "profile-v2-full";
  const provisioned = await call("POST /integrations/lifepilot/provision", { profileId });
  const openGymUserId = provisioned.body.openGymUserId;
  const routineId = provisioned.body.routines[0].openGymRoutineId;
  const stateFile = path.join(dataDir, `state-${openGymUserId}.json`);
  const state = JSON.parse(fs.readFileSync(stateFile, "utf8"));
  const routine = state.routines.find((r) => r.id === routineId);
  const exercises = routine.ex.map((entry) => ({
    exerciseId: entry.id,
    sets: entry.sets,
    repsMin: entry.reps,
    repsMax: entry.reps,
  }));
  exercises[0] = { exerciseId: routine.ex[0].id, sets: 2, repsMin: 8, repsMax: 12, prefillLoadsKg: [10, 14] };
  exercises[1] = { exerciseId: routine.ex[1].id, sets: 3, repsMin: 10, repsMax: 10, loadKg: 36, prefillLoadsKg: [36, 36, 36] };
  exercises[2] = { exerciseId: routine.ex[2].id, sets: 3, repsMin: 10, repsMax: 12, prefillLoadsKg: [null, 15, null] };
  const frozen = { prescriptionContractVersion: 2, prescriptionCoverage: "full", exercises };
  const before = fs.readFileSync(stateFile, "utf8");
  const session = await call("POST /integrations/lifepilot/session", {
    profileId, openGymUserId, externalSessionId: "frozen-v2-session", routineId, prescription: frozen,
  });
  assert.equal(session.status, 200);
  const exchanged = await call("POST /integrations/lifepilot/exchange-token", { token: session.body.token }, { auth: false });
  assert.equal(exchanged.status, 200);
  assert.deepEqual(exchanged.body.context.prescription, frozen);
  assert.deepEqual(exchanged.body.context.prescription.exercises[0].prefillLoadsKg, [10, 14]);
  assert.deepEqual(exchanged.body.context.prescription.exercises[2].prefillLoadsKg, [null, 15, null]);
  assert.equal(fs.readFileSync(stateFile, "utf8"), before);
});

test("MASIS-157 malformed v2 full snapshots return 400 without any state writes or partial tokens", async () => {
  const { call, dataDir } = makeHarness();
  const profileId = "profile-v2-invalid";
  const provisioned = await call("POST /integrations/lifepilot/provision", { profileId });
  const openGymUserId = provisioned.body.openGymUserId;
  const routineId = provisioned.body.routines[0].openGymRoutineId;
  const file = path.join(dataDir, `state-${openGymUserId}.json`);
  const state = JSON.parse(fs.readFileSync(file, "utf8"));
  const routine = state.routines.find((r) => r.id === routineId);
  const base = () => ({
    prescriptionContractVersion: 2,
    prescriptionCoverage: "full",
    exercises: routine.ex.map((e) => ({ exerciseId: e.id, sets: e.sets, repsMin: e.reps, repsMax: e.reps })),
  });
  const invalid = [
    (x) => { x.prescriptionContractVersion = 17; },
    (x) => { x.prescriptionCoverage = "partial"; },
    (x) => { x.exercises.pop(); },
    (x) => { x.exercises.reverse(); },
    (x) => { x.exercises[1].exerciseId = x.exercises[0].exerciseId; },
    (x) => { x.exercises[0].exerciseId = "unknown"; },
    (x) => { x.exercises[0].sets = "3"; },
    (x) => { x.exercises[0].sets = 101; },
    (x) => { x.exercises[0].repsMax = 1001; },
    (x) => { x.exercises[0].sets = 0; },
    (x) => { x.exercises[0].repsMin = NaN; },
    (x) => { x.exercises[0].repsMax = 0; },
    (x) => { x.exercises[0].loadKg = -2; },
    (x) => { x.exercises[0].loadKg = "10"; },
    (x) => { x.exercises[0].loadKg = null; },
    (x) => { x.exercises[0].prefillLoadsKg = [10]; },
    (x) => { x.exercises[0].prefillLoadsKg = [10, Infinity, 10, 10]; },
    (x) => { x.exercises[0].prefillLoadsKg = [10, null, 10, 10]; x.exercises[0].loadKg = 10; },
    (x) => { x.exercises[0].prefillLoadsKg = Array(x.exercises[0].sets).fill(10); x.exercises[0].loadKg = 11; },
    (x) => { x.exercises[0].extra = true; },
  ];
  const before = fs.readFileSync(file, "utf8");
  for (const mutate of invalid) {
    const prescription = base();
    mutate(prescription);
    const result = await call("POST /integrations/lifepilot/session", {
      profileId, openGymUserId, externalSessionId: "malformed", routineId, prescription,
    });
    assert.equal(result.status, 400);
    assert.equal(result.body.error, "invalid_v2_prescription");
    assert.equal(result.body.token, undefined);
    assert.equal(fs.readFileSync(file, "utf8"), before);
  }
});


test("MASIS-157 same-session token replay validates the saved active order after routine edits", async () => {
  const { call, dataDir } = makeHarness();
  const profileId = "profile-v2-resume";
  const provisioned = await call("POST /integrations/lifepilot/provision", { profileId });
  const openGymUserId = provisioned.body.openGymUserId;
  const routineId = provisioned.body.routines[0].openGymRoutineId;
  const file = path.join(dataDir, `state-${openGymUserId}.json`);
  const state = JSON.parse(fs.readFileSync(file, "utf8"));
  const original = state.routines.find((r) => r.id === routineId).ex;
  const frozen = {
    prescriptionContractVersion: 2,
    prescriptionCoverage: "full",
    exercises: original.map((e) => ({
      exerciseId: e.id, sets: e.sets, repsMin: e.reps, repsMax: e.reps,
      prefillLoadsKg: Array(e.sets).fill(10),
    })),
  };
  frozen.exercises[0].prefillLoadsKg = Array(original[0].sets).fill(null);
  state.active = {
    id: "ext-frozen",
    routineId,
    d: "2026-11-22",
    start: Date.now() - 1000,
    entries: original.map((e) => ({ id: e.id, sets: [{ done: false }] })),
  };
  state.routines.find((r) => r.id === routineId).ex = original.slice(1).reverse();
  fs.writeFileSync(file, JSON.stringify(state));
  const before = fs.readFileSync(file, "utf8");
  const session = await call("POST /integrations/lifepilot/session", {
    profileId, openGymUserId, routineId, externalSessionId: "ext-frozen", prescription: frozen,
  });
  assert.equal(session.status, 200);
  const exchanged = await call("POST /integrations/lifepilot/exchange-token", { token: session.body.token }, { auth: false });
  assert.deepEqual(exchanged.body.context.prescription, frozen);
  assert.equal(fs.readFileSync(file, "utf8"), before);
  const different = await call("POST /integrations/lifepilot/session", {
    profileId, openGymUserId, routineId, externalSessionId: "new-unknown-session", prescription: frozen,
  });
  assert.equal(different.status, 400);
  assert.equal(different.body.error, "invalid_v2_prescription");
  assert.equal(fs.readFileSync(file, "utf8"), before);
});

test("MASIS-157 v2 session token succeeds after live routine deleted with matching frozen active", async () => {
  const { call, dataDir } = makeHarness();
  const profileId = "profile-v2-deleted-routine";
  const provisioned = await call("POST /integrations/lifepilot/provision", { profileId });
  const openGymUserId = provisioned.body.openGymUserId;
  const routineId = provisioned.body.routines[0].openGymRoutineId;
  const file = path.join(dataDir, `state-${openGymUserId}.json`);
  const state = JSON.parse(fs.readFileSync(file, "utf8"));
  const slotOrder = state.routines.find((r) => r.id === routineId).ex;
  const frozen = {
    prescriptionContractVersion: 2,
    prescriptionCoverage: "full",
    exercises: slotOrder.map((e) => ({
      exerciseId: e.id,
      sets: e.sets,
      repsMin: e.reps,
      repsMax: e.reps,
      prefillLoadsKg: Array(e.sets).fill(10),
    })),
  };
  frozen.exercises[0].prefillLoadsKg = Array(slotOrder[0].sets).fill(10);
  frozen.exercises[0].prefillLoadsKg[1] = 14;
  state.active = {
    id: "ext-still-active",
    routineId,
    d: "2026-11-22",
    start: Date.now() - 5000,
    entries: slotOrder.map((e, i) => ({
      id: e.id,
      sg: i === 0 ? "pair" : undefined,
      sets: i === 0 ? [{ w: 10, r: 8, done: true }, { w: 14, r: 8, done: false }] : [{ done: false }],
    })),
  };
  state.routines = state.routines.filter((r) => r.id !== routineId);
  fs.writeFileSync(file, JSON.stringify(state));
  const before = fs.readFileSync(file, "utf8");
  const session = await call("POST /integrations/lifepilot/session", {
    profileId,
    openGymUserId,
    routineId,
    externalSessionId: "ext-still-active",
    prescription: frozen,
  });
  assert.equal(session.status, 200);
  assert.ok(session.body.token);
  const exchanged = await call(
    "POST /integrations/lifepilot/exchange-token",
    { token: session.body.token },
    { auth: false },
  );
  assert.equal(exchanged.status, 200);
  assert.deepEqual(
    exchanged.body.context.prescription.exercises[0].prefillLoadsKg,
    frozen.exercises[0].prefillLoadsKg,
  );
  assert.equal(fs.readFileSync(file, "utf8"), before);
});

test("MASIS-157 rejects v2 session when routine is gone and active session does not match", async () => {
  const { call, dataDir } = makeHarness();
  const profileId = "profile-v2-no-active";
  const provisioned = await call("POST /integrations/lifepilot/provision", { profileId });
  const openGymUserId = provisioned.body.openGymUserId;
  const routineId = provisioned.body.routines[0].openGymRoutineId;
  const file = path.join(dataDir, `state-${openGymUserId}.json`);
  const state = JSON.parse(fs.readFileSync(file, "utf8"));
  const slotOrder = state.routines.find((r) => r.id === routineId).ex;
  const frozen = {
    prescriptionContractVersion: 2,
    prescriptionCoverage: "full",
    exercises: slotOrder.map((e) => ({
      exerciseId: e.id, sets: e.sets, repsMin: e.reps, repsMax: e.reps,
    })),
  };
  state.routines = state.routines.filter((r) => r.id !== routineId);
  state.active = {
    id: "other-session",
    routineId,
    entries: slotOrder.map((e) => ({ id: e.id, sets: [] })),
  };
  fs.writeFileSync(file, JSON.stringify(state));
  const before = fs.readFileSync(file, "utf8");
  const session = await call("POST /integrations/lifepilot/session", {
    profileId,
    openGymUserId,
    routineId,
    externalSessionId: "unknown-session",
    prescription: frozen,
  });
  assert.equal(session.status, 404);
  assert.equal(session.body.error, "routine_not_found");
  assert.equal(fs.readFileSync(file, "utf8"), before);
});

test("MASIS-157 v1 session token is unchanged when live routine was deleted", async () => {
  const { call, dataDir } = makeHarness();
  const profileId = "profile-v1-deleted";
  const provisioned = await call("POST /integrations/lifepilot/provision", { profileId });
  const openGymUserId = provisioned.body.openGymUserId;
  const routineId = provisioned.body.routines[0].openGymRoutineId;
  const file = path.join(dataDir, `state-${openGymUserId}.json`);
  const state = JSON.parse(fs.readFileSync(file, "utf8"));
  state.routines = state.routines.filter((r) => r.id !== routineId);
  fs.writeFileSync(file, JSON.stringify(state));
  const before = fs.readFileSync(file, "utf8");
  const prescription = [{ exerciseId: "0025", sets: 3, loadKg: 30, repsMin: 8, repsMax: 12 }];
  const session = await call("POST /integrations/lifepilot/session", {
    profileId,
    openGymUserId,
    routineId,
    externalSessionId: "ext-v1",
    prescription,
  });
  assert.equal(session.status, 200);
  const exchanged = await call(
    "POST /integrations/lifepilot/exchange-token",
    { token: session.body.token },
    { auth: false },
  );
  assert.deepEqual(exchanged.body.context.prescription, prescription);
  assert.equal(fs.readFileSync(file, "utf8"), before);
});

function samplePerformedManifest(exerciseId = "0025") {
  return {
    manifestVersion: 1,
    performedContractVersion: 1,
    routineSlots: [
      {
        routineSlotId: "routine-slot-1",
        routineSlotIndex: 0,
        exerciseId,
        plannedSlots: [
          {
            setId: "planned-set-1",
            prescriptionPlannedSlotId: "planned-set-1",
            type: "working",
            origin: "prescribed",
            typeOrdinal: 1,
          },
        ],
      },
    ],
  };
}

test("MASIS-307 R17 rejects incompatible performed contract at session start", async () => {
  const { call } = makeHarness();
  const provisioned = await call("POST /integrations/lifepilot/provision", {
    profileId: "profile-contract",
    displayName: "Ryan",
  });
  const routineId = provisioned.body.routines[0].openGymRoutineId;
  const base = {
    profileId: "profile-contract",
    openGymUserId: provisioned.body.openGymUserId,
    externalSessionId: "ext-contract-1",
    routineId,
    performedSlotManifest: samplePerformedManifest(),
    openGymIntegrationContractVersion: 1,
  };
  const badVersion = await call("POST /integrations/lifepilot/session", {
    ...base,
    performedContractVersion: 99,
  });
  assert.equal(badVersion.status, 400);
  assert.equal(badVersion.body.error, "incompatible_performed_contract");

  const ok = await call("POST /integrations/lifepilot/session", {
    ...base,
    performedContractVersion: 1,
  });
  assert.equal(ok.status, 200);
  const exchanged = await call(
    "POST /integrations/lifepilot/exchange-token",
    { token: ok.body.token },
    { auth: false },
  );
  assert.equal(exchanged.status, 200);
  assert.ok(exchanged.body.context.performedSlotManifest);

  const invalidManifest = await call("POST /integrations/lifepilot/session", {
    ...base,
    performedContractVersion: 1,
    performedSlotManifest: { manifestVersion: 1, bad: true },
  });
  assert.equal(invalidManifest.status, 400);
  assert.equal(invalidManifest.body.error, "invalid_performed_manifest");
});

test("MASIS-308 v3 prescription with warm-ups requires performed manifest on session", async () => {
  const { call, dataDir } = makeHarness();
  const profileId = "profile-v3-warmup-manifest";
  const provisioned = await call("POST /integrations/lifepilot/provision", {
    profileId,
    displayName: "Ryan",
  });
  const openGymUserId = provisioned.body.openGymUserId;
  const routineId = provisioned.body.routines[0].openGymRoutineId;
  const stateFile = path.join(dataDir, `state-${openGymUserId}.json`);
  const state = JSON.parse(fs.readFileSync(stateFile, "utf8"));
  const routine = state.routines.find((row) => row.id === routineId);
  const buildPlannedSlots = (entry, withWarmup) => {
    const workingCount = entry.sets;
    const plannedSlots = [];
    let executionOrder = 1;
    if (withWarmup) {
      plannedSlots.push({
        prescriptionPlannedSlotId: `b1111111-b222-c333-d444-e5555555${entry.id}`,
        type: "warmup",
        typeOrdinal: 1,
        executionOrder,
        loadKg: 15,
        reps: 8,
      });
      executionOrder += 1;
    }
    for (let index = 0; index < workingCount; index += 1) {
      plannedSlots.push({
        prescriptionPlannedSlotId: `c1111111-b222-c333-d444-e5555${entry.id}${String(index).padStart(2, "0")}`,
        type: "working",
        typeOrdinal: index + 1,
        executionOrder,
        loadKg: entry.weight ?? 10,
        reps: entry.reps ?? 9,
      });
      executionOrder += 1;
    }
    return plannedSlots;
  };

  const prescription = validateFullV3SessionPrescription(
    {
      prescriptionContractVersion: 3,
      prescriptionCoverage: "full",
      exercises: routine.ex.map((entry, index) => ({
        routineSlotId: `a1111111-b222-c333-d444-e5555555${entry.id}`,
        exerciseId: entry.id,
        sets: entry.sets,
        repsMin: entry.reps ?? 9,
        repsMax: entry.reps ?? 9,
        plannedSlots: buildPlannedSlots(entry, index === 0),
      })),
    },
    routine,
  );

  const rejected = await call("POST /integrations/lifepilot/session", {
    profileId,
    openGymUserId,
    externalSessionId: "v3-no-manifest",
    routineId,
    prescription,
  });
  assert.equal(rejected.status, 400);
  assert.equal(rejected.body.error, "incompatible_performed_contract");
});
