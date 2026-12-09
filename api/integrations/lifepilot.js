import crypto from "node:crypto";
import { openGymExerciseName, openGymExerciseNames } from "../lib/exercise-names.js";
import { EXDB } from "../lib/exercises-data.js";
import {
  convertLoad,
  equipmentForCatalogue,
  getLoadJumpPercent,
  getNextAvailableLoad,
  getPreviousAvailableLoad,
  loadsInUnit,
  maxLoadJumpPercent,
} from "../lib/equipment-core.js";
import { createLifePilotCompletionRelay } from "./lifepilot-completion-relay.js";
import { completionTiming } from "../lib/workout-duration.js";
import { applyPbReset, pbResetStatus, rollbackPbReset } from "../lib/pb-reset.js";
import {
  applyLifePilotScheduleToState,
  applySeededRoutinesToState,
  catalogueFromState,
  rotationFromState,
  routineMappingsFromState,
  scheduleWriteConflicts,
} from "./lifepilot-schedule.js";
import { enrichExerciseLoadFields } from "../lib/routine-exercise-loads.js";
import {
  resolveV2ValidationRoutine,
  validateFullV2SessionPrescription,
} from "./lifepilot-prescription-v2.js";
import { parsePerformedSlotManifest } from "../lib/performed-slot-manifest-validate.js";

const LIFEPILOT_MODE = /^(1|true|yes|on)$/i.test(process.env.LIFEPILOT_MODE || "");
const PERFORMED_CONTRACT_VERSION = 1;
const OPENGYM_INTEGRATION_CONTRACT_VERSION = 1;
const SERVICE_SECRET = process.env.LIFEPILOT_OPENGYM_SERVICE_SECRET || process.env.OPENGYM_SERVICE_SECRET || "";
const COMPLETION_URL =
  process.env.LIFEPILOT_COMPLETION_URL || "http://host.docker.internal:3000/api/integrations/opengym/completions";

const STARTER_SPEC = [
  {
    weekdayIndex: 1,
    name: "Push Day",
    emoji: "barbell",
    exercises: [
      ["0025", 4, 8],
      ["0047", 3, 10],
      ["0426", 3, 10],
      ["0334", 3, 12],
      ["0241", 3, 12],
      ["0251", 3, 10],
    ],
  },
  {
    weekdayIndex: 3,
    name: "Pull Day",
    emoji: "pullup",
    exercises: [
      ["2330", 4, 10],
      ["0027", 4, 8],
      ["1323", 3, 10],
      ["0031", 3, 10],
      ["0313", 3, 12],
    ],
  },
  {
    weekdayIndex: 5,
    name: "Leg Day",
    emoji: "legs",
    exercises: [
      ["0043", 4, 8],
      ["0085", 3, 10],
      ["0739", 3, 12],
      ["0585", 3, 12],
      ["0586", 3, 12],
      ["0605", 4, 15],
    ],
  },
];

function uid() {
  return crypto.randomBytes(9).toString("base64url");
}

function isCatalogueExercise(exerciseId) {
  return Boolean(EXDB.find((entry) => entry.id === exerciseId));
}

function resolveImportedExerciseId(state, exerciseId, name) {
  if (exerciseId && isCatalogueExercise(exerciseId)) return exerciseId;
  const existingById = (state.customEx || []).find((entry) => String(entry.id) === String(exerciseId));
  if (existingById) return existingById.id;
  const displayName = String(name || exerciseId || "").trim();
  const existingByName = (state.customEx || []).find(
    (entry) => String(entry.n || "").trim().toLowerCase() === displayName.toLowerCase(),
  );
  if (existingByName) return existingByName.id;
  const nid = uid();
  state.customEx = [...(state.customEx || []), { id: nid, n: displayName || nid }];
  return nid;
}

function verifyServiceAuth(req) {
  const header = req.headers.authorization || "";
  if (!header.startsWith("Bearer ")) return false;
  const token = header.slice(7).trim();
  if (!SERVICE_SECRET || token.length !== SERVICE_SECRET.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(token), Buffer.from(SERVICE_SECRET));
  } catch {
    return false;
  }
}

function starterRoutines() {
  return STARTER_SPEC.map((spec) => ({
    weekdayIndex: spec.weekdayIndex,
    openGymRoutineId: uid(),
    routineName: spec.name,
    routine: {
      id: null,
      name: spec.name,
      emoji: spec.emoji,
      ex: spec.exercises.map(([id, sets, reps]) => ({ id, sets, reps, weight: 0 })),
    },
  }));
}

function buildInitialState(bodyweightKg, seeded = null) {
  const state = {
    unit: "kg",
    restSec: 90,
    sound: true,
    keepAwake: true,
    lang: "en",
    theme: "dark",
    accent: "lime",
    body: "male",
    targetW: null,
    bodyweight: bodyweightKg != null ? [{ d: new Date().toISOString().slice(0, 10), w: bodyweightKg }] : [],
    routines: [],
    week: {},
    dayPlan: {},
    exWeights: {},
    workouts: [],
    active: null,
    customEx: [],
    gifSize: "full",
    reminder: { on: false, time: "08:00", tz: null },
    effort: null,
    lifepilot: true,
    _ts: Date.now(),
  };

  if (seeded) {
    applySeededRoutinesToState(state, seeded);
  }

  return state;
}

function normalizeWorkoutCompletion(workout, context) {
  const exercises = (workout.entries || []).map((entry, index) => {
    const sets = (entry.sets || [])
      .filter((set) => set.done)
      .map((set, setIndex) => ({
        setNumber: setIndex + 1,
        weightKg: set.w != null ? Number(set.w) : null,
        reps: set.r != null ? Number(set.r) : null,
        seconds: set.sec != null ? Number(set.sec) : null,
        rir: set.rir != null ? Number(set.rir) : null,
        rpe: set.rpe != null ? Number(set.rpe) : null,
        completed: true,
        warmup: !!set.warmup,
      }));

    return {
      exerciseId: entry.id,
      exerciseName: entry.name || openGymExerciseName(entry.id),
      sets,
      sortOrder: index,
    };
  });

  const timing = completionTiming(workout);
  console.info("[workout-session] completion", {
    sessionId: workout.id,
    durationSeconds: timing.durationSeconds,
  });
  return {
    externalSessionId: workout.id,
    profileId: context.profileId,
    openGymUserId: context.openGymUserId,
    wellnessOccurrenceId: context.wellnessOccurrenceId || null,
    externalRoutineId: workout.routineId || context.routineId || null,
    routineName: workout.name || null,
    startedAt: timing.startedAt,
    completedAt: timing.completedAt,
    durationSeconds: timing.durationSeconds,
    exercises,
    completionCausalRevision:
      context.completionCausalRevision != null && Number.isFinite(Number(context.completionCausalRevision))
        ? Number(context.completionCausalRevision)
        : null,
    rawEnginePayload: workout,
  };
}

function catalogueEq(exerciseId) {
  return EXDB.find((entry) => entry.id === exerciseId)?.eq || "";
}

function exerciseDisplayName(state, exerciseId) {
  const id = String(exerciseId ?? "");
  const custom = (state?.customEx || []).find((entry) => String(entry.id) === id);
  const customName = typeof custom?.n === "string" ? custom.n.trim() : "";
  if (customName) return customName;
  return openGymExerciseName(exerciseId);
}

/** Ladder context is computed from the routine template weight (`routine.ex[].weight`).
 *  `currentLoadKg` remains that template alias for backward compatibility.
 *  Next-session prefill and `progressionWorkingLoadKg` come from `enrichExerciseLoadFields`. */
function exerciseProgression(state, entry) {
  const unit = state?.unit === "lb" ? "lb" : "kg";
  const kit = equipmentForCatalogue(state, entry, catalogueEq(entry.id));
  if (!kit) {
    return {
      currentLoadKg: convertLoad(entry.weight, unit, "kg"),
      nextAvailableLoadKg: null,
      previousAvailableLoadKg: null,
      loadJumpPercent: null,
      templateLadderReference: "routine_template",
      equipmentId: null,
      equipmentName: null,
    };
  }
  const loads = loadsInUnit(kit, unit);
  const current = entry.weight != null ? Number(entry.weight) : null;
  const next = current != null ? getNextAvailableLoad(current, loads) : null;
  const prev = current != null ? getPreviousAvailableLoad(current, loads) : null;
  return {
    currentLoadKg: convertLoad(current, unit, "kg"),
    nextAvailableLoadKg: convertLoad(next, unit, "kg"),
    previousAvailableLoadKg: convertLoad(prev, unit, "kg"),
    loadJumpPercent: next != null && current > 0 ? getLoadJumpPercent(current, next) : null,
    /** Legacy ladder fields are anchored to routine template weight, not progression prefill. */
    templateLadderReference: "routine_template",
    equipmentId: kit.id,
    equipmentName: kit.name,
    maxLoadJumpPercent: maxLoadJumpPercent(kit),
    loadsKg: loadsInUnit(kit, "kg"),
  };
}

function routineDetailFromState(state, routineId) {
  const routine = (state?.routines || []).find((entry) => String(entry.id) === String(routineId));
  if (!routine) {
    return null;
  }

  return {
    id: String(routine.id),
    name: routine.name,
    exercises: (routine.ex || []).map((entry) => {
      const exerciseName = exerciseDisplayName(state, entry.id);
      const loadFields = enrichExerciseLoadFields(state, entry);
      return {
        exerciseId: String(entry.id),
        exerciseName,
        sets: Number(entry.sets) || 0,
        reps: Number(entry.reps) || 0,
        repsMin: entry.repsMin != null ? Number(entry.repsMin) : null,
        ...exerciseProgression(state, entry),
        ...loadFields,
      };
    }),
  };
}

function schedulePendingFlush(completionRelay) {
  void completionRelay.flushPending().catch((error) => {
    console.error("lifepilot pending completion flush failed", error);
  });
}

export function registerLifePilotRoutes(routes, deps) {
  const {
    db,
    saveDb,
    stateFile,
    readState,
    atomicWrite,
    json,
    readBody,
    makeSession,
    sessionCookie,
    SECRET,
    dataDir,
  } = deps;

  const completionRelay = createLifePilotCompletionRelay({
    dataDir,
    serviceSecret: SERVICE_SECRET,
    completionUrl: COMPLETION_URL,
    atomicWrite,
  });

  function signBridgeToken(payload) {
    const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
    const sig = crypto.createHmac("sha256", SECRET).update(body).digest("base64url");
    return `${body}.${sig}`;
  }

  function verifyBridgeToken(token) {
    const i = token.lastIndexOf(".");
    if (i < 0) return null;
    const body = token.slice(0, i);
    const sig = token.slice(i + 1);
    const expected = crypto.createHmac("sha256", SECRET).update(body).digest("base64url");
    try {
      if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
    } catch {
      return null;
    }
    try {
      const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
      if (!payload.exp || payload.exp < Date.now()) return null;
      return payload;
    } catch {
      return null;
    }
  }

  function sanitizeSessionPrescription(value) {
    if (!Array.isArray(value) || value.length === 0) return undefined;
    const out = [];
    for (const entry of value) {
      if (!entry || typeof entry !== "object" || entry.exerciseId == null) continue;
      const loadKg = entry.loadKg == null ? null : Number(entry.loadKg);
      out.push({
        exerciseId: String(entry.exerciseId),
        sets: Math.max(1, Number(entry.sets) || 1),
        loadKg: loadKg != null && Number.isFinite(loadKg) ? loadKg : null,
        repsMin: Math.max(1, Number(entry.repsMin) || 1),
        repsMax: Math.max(1, Number(entry.repsMax) || Number(entry.repsMin) || 1),
      });
    }
    return out.length > 0 ? out : undefined;
  }

  function pbResetUser(body) {
    const profileId = String(body?.profileId || '').trim();
    const openGymUserId = String(body?.openGymUserId || '').trim();
    if (!profileId || !openGymUserId) return null;
    return db.users.find(user => user.id === openGymUserId && user.lifepilotProfileId === profileId) || null;
  }

  routes["POST /integrations/lifepilot/pb-reset/status"] = async (req, res) => {
    if (!verifyServiceAuth(req)) return json(res, 401, { error: "unauthorized" });
    const body = await readBody(req);
    const user = pbResetUser(body);
    if (!user) return json(res, 404, { error: "profile_not_found" });
    return json(res, 200, pbResetStatus(readState(user.id)));
  };

  routes["POST /integrations/lifepilot/pb-reset"] = async (req, res) => {
    if (!verifyServiceAuth(req)) return json(res, 401, { error: "unauthorized" });
    const body = await readBody(req);
    const user = pbResetUser(body);
    if (!user) return json(res, 404, { error: "profile_not_found" });
    const result = applyPbReset(readState(user.id), body);
    if (result.error) return json(res, result.status, { error: result.error });
    if (!result.unchanged) atomicWrite(stateFile(user.id), JSON.stringify(result.state));
    return json(res, 200, { ...pbResetStatus(result.state), unchanged: result.unchanged });
  };

  routes["POST /integrations/lifepilot/pb-reset/rollback"] = async (req, res) => {
    if (!verifyServiceAuth(req)) return json(res, 401, { error: "unauthorized" });
    const body = await readBody(req);
    const user = pbResetUser(body);
    if (!user) return json(res, 404, { error: "profile_not_found" });
    const result = rollbackPbReset(readState(user.id), body);
    if (result.error) return json(res, result.status, { error: result.error });
    if (!result.unchanged) atomicWrite(stateFile(user.id), JSON.stringify(result.state));
    return json(res, 200, { ...pbResetStatus(result.state), unchanged: result.unchanged });
  };

  routes["POST /integrations/lifepilot/provision"] = async (req, res) => {
    if (!verifyServiceAuth(req)) return json(res, 401, { error: "unauthorized" });
    schedulePendingFlush(completionRelay);
    const body = await readBody(req);
    const profileId = String(body.profileId || "").trim();
    const displayName = String(body.displayName || "Athlete").trim().slice(0, 40);
    const bodyweightKg = body.bodyweightKg != null ? Number(body.bodyweightKg) : null;
    if (!profileId) return json(res, 400, { error: "profileId required" });

    let user = db.users.find((u) => u.lifepilotProfileId === profileId);
    if (!user) {
      user = {
        id: uid(),
        name: displayName,
        created: new Date().toISOString(),
        lifepilot: true,
        lifepilotProfileId: profileId,
        sv: 0,
      };
      db.users.push(user);
      saveDb();

      const seeded = starterRoutines();
      const state = buildInitialState(bodyweightKg, seeded);
      atomicWrite(stateFile(user.id), JSON.stringify(state));

      json(res, 200, {
        openGymUserId: user.id,
        routines: routineMappingsFromState(state),
        rotation: rotationFromState(state),
      });
      return;
    }

    const state = readState(user.id) || buildInitialState(bodyweightKg);
    if (!state.routines?.length) {
      const seeded = starterRoutines();
      applySeededRoutinesToState(state, seeded);
      state._ts = Date.now();
      atomicWrite(stateFile(user.id), JSON.stringify(state));
      json(res, 200, {
        openGymUserId: user.id,
        routines: routineMappingsFromState(state),
        rotation: rotationFromState(state),
      });
      return;
    }

    json(res, 200, {
      openGymUserId: user.id,
      routines: routineMappingsFromState(state),
      rotation: rotationFromState(state),
    });
  };

  routes["POST /integrations/lifepilot/routines"] = async (req, res) => {
    if (!verifyServiceAuth(req)) return json(res, 401, { error: "unauthorized" });
    schedulePendingFlush(completionRelay);
    const body = await readBody(req);
    const openGymUserId = String(body.openGymUserId || "");
    const profileId = String(body.profileId || "");
    if (!openGymUserId || !profileId) {
      return json(res, 400, { error: "openGymUserId and profileId required" });
    }

    const user = db.users.find((u) => u.id === openGymUserId && u.lifepilotProfileId === profileId);
    if (!user) return json(res, 404, { error: "user not found" });

    const state = readState(user.id);
    if (!state) return json(res, 404, { error: "state not found" });

    json(res, 200, {
      routines: routineMappingsFromState(state),
      rotation: rotationFromState(state),
      catalogue: catalogueFromState(state),
      updatedAt: typeof state._ts === "number" ? state._ts : null,
    });
  };

  routes["POST /integrations/lifepilot/schedule"] = async (req, res) => {
    if (!verifyServiceAuth(req)) return json(res, 401, { error: "unauthorized" });
    const body = await readBody(req);
    const openGymUserId = String(body.openGymUserId || "");
    const profileId = String(body.profileId || "");
    if (!openGymUserId || !profileId) {
      return json(res, 400, { error: "openGymUserId and profileId required" });
    }

    const user = db.users.find((u) => u.id === openGymUserId && u.lifepilotProfileId === profileId);
    if (!user) return json(res, 404, { error: "user not found" });

    const state = readState(user.id);
    if (!state) return json(res, 404, { error: "state not found" });

    if (scheduleWriteConflicts(state, body.baseUpdatedAt, body.force === true)) {
      return json(res, 409, {
        error: "schedule_conflict",
        updatedAt: state._ts,
        routines: routineMappingsFromState(state),
        rotation: rotationFromState(state),
        catalogue: catalogueFromState(state),
      });
    }

    applyLifePilotScheduleToState(state, {
      routines: Array.isArray(body.routines) ? body.routines : [],
      rotation: body.rotation === undefined ? rotationFromState(state) : body.rotation,
    });
    atomicWrite(stateFile(user.id), JSON.stringify(state));

    json(res, 200, {
      ok: true,
      updatedAt: state._ts,
      routines: routineMappingsFromState(state),
      rotation: rotationFromState(state),
      catalogue: catalogueFromState(state),
    });
  };

  routes["POST /integrations/lifepilot/routine"] = async (req, res) => {
    if (!verifyServiceAuth(req)) return json(res, 401, { error: "unauthorized" });
    schedulePendingFlush(completionRelay);
    const body = await readBody(req);
    const openGymUserId = String(body.openGymUserId || "");
    const profileId = String(body.profileId || "");
    const routineId = String(body.routineId || "");
    if (!openGymUserId || !profileId || !routineId) {
      return json(res, 400, { error: "openGymUserId, profileId, and routineId required" });
    }

    const user = db.users.find((u) => u.id === openGymUserId && u.lifepilotProfileId === profileId);
    if (!user) return json(res, 404, { error: "user not found" });

    const state = readState(user.id);
    if (!state) return json(res, 404, { error: "state not found" });

    const routine = routineDetailFromState(state, routineId);
    if (!routine) return json(res, 404, { error: "routine not found" });

    json(res, 200, routine);
  };

  routes["POST /integrations/lifepilot/manage-session"] = async (req, res) => {
    if (!verifyServiceAuth(req)) return json(res, 401, { error: "unauthorized" });
    schedulePendingFlush(completionRelay);
    const body = await readBody(req);
    const openGymUserId = String(body.openGymUserId || "");
    const profileId = String(body.profileId || "");
    if (!openGymUserId || !profileId) {
      return json(res, 400, { error: "openGymUserId and profileId required" });
    }

    const user = db.users.find((u) => u.id === openGymUserId && u.lifepilotProfileId === profileId);
    if (!user) return json(res, 404, { error: "user not found" });

    const exp = Date.now() + 5 * 60 * 1000;
    const token = signBridgeToken({
      mode: "manage",
      openGymUserId,
      profileId,
      exp,
    });

    json(res, 200, { token, openGymUserId, expiresAt: exp });
  };

  routes["POST /integrations/lifepilot/session"] = async (req, res) => {
    if (!verifyServiceAuth(req)) return json(res, 401, { error: "unauthorized" });
    const body = await readBody(req);
    const openGymUserId = String(body.openGymUserId || "");
    const profileId = String(body.profileId || "");
    const externalSessionId = String(body.externalSessionId || "");
    const routineId = String(body.routineId || "");
    if (!openGymUserId || !profileId || !externalSessionId || !routineId) {
      return json(res, 400, { error: "missing required fields" });
    }

    const user = db.users.find((u) => u.id === openGymUserId && u.lifepilotProfileId === profileId);
    if (!user) return json(res, 404, { error: "user not found" });

    // v2 is a complete frozen snapshot. Validate the entire routine before
    // signing the token; never sanitize/coerce a malformed v2 into a partial v1.
    let prescription;
    if (body.prescription != null && !Array.isArray(body.prescription)) {
      const state = readState(user.id);
      const routine = resolveV2ValidationRoutine(state, routineId, externalSessionId);
      if (!routine) return json(res, 404, { error: "routine_not_found" });
      try {
        prescription = validateFullV2SessionPrescription(body.prescription, routine);
      } catch {
        return json(res, 400, { error: "invalid_v2_prescription" });
      }
    } else {
      prescription = sanitizeSessionPrescription(body.prescription);
    }

    if (body.performedSlotManifest != null) {
      if (Number(body.performedContractVersion) !== PERFORMED_CONTRACT_VERSION) {
        return json(res, 400, { error: "incompatible_performed_contract" });
      }
      if (Number(body.openGymIntegrationContractVersion) !== OPENGYM_INTEGRATION_CONTRACT_VERSION) {
        return json(res, 400, { error: "incompatible_performed_contract" });
      }
      if (!parsePerformedSlotManifest(body.performedSlotManifest)) {
        return json(res, 400, { error: "invalid_performed_manifest" });
      }
    }

    schedulePendingFlush(completionRelay);
    const exp = Date.now() + 5 * 60 * 1000;
    const token = signBridgeToken({
      mode: "workout",
      openGymUserId,
      profileId,
      externalSessionId,
      routineId,
      wellnessOccurrenceId: body.wellnessOccurrenceId || null,
      bodyweightKg: body.bodyweightKg != null ? Number(body.bodyweightKg) : null,
      prescription,
      performedContractVersion: body.performedContractVersion ?? null,
      openGymIntegrationContractVersion: body.openGymIntegrationContractVersion ?? null,
      performedSlotManifest: body.performedSlotManifest ?? null,
      exp,
    });

    json(res, 200, { token, openGymUserId, expiresAt: exp });
  };

  routes["POST /integrations/lifepilot/exchange-token"] = async (req, res) => {
    schedulePendingFlush(completionRelay);
    const body = await readBody(req);
    const payload = verifyBridgeToken(String(body.token || ""));
    if (!payload) return json(res, 401, { error: "invalid token" });

    const user = db.users.find((u) => u.id === payload.openGymUserId);
    if (!user) return json(res, 404, { error: "user not found" });
    if (user.lifepilotProfileId !== payload.profileId) {
      return json(res, 403, { error: "profile mismatch" });
    }

    const mode = payload.mode === "manage" ? "manage" : "workout";
    if (mode === "workout") {
      if (!payload.externalSessionId || !payload.routineId) {
        return json(res, 400, { error: "workout token missing session context" });
      }
      if (payload.bodyweightKg != null) {
        const state = readState(user.id) || buildInitialState(payload.bodyweightKg);
        const today = new Date().toISOString().slice(0, 10);
        const existing = (state.bodyweight || []).filter((entry) => entry.d !== today);
        state.bodyweight = [...existing, { d: today, w: payload.bodyweightKg }];
        atomicWrite(stateFile(user.id), JSON.stringify(state));
      }
    }

    json(
      res,
      200,
      {
        user: { id: user.id, name: user.name, admin: false },
        context: {
          mode,
          profileId: payload.profileId,
          openGymUserId: payload.openGymUserId,
          externalSessionId: payload.externalSessionId || null,
          routineId: payload.routineId || null,
          wellnessOccurrenceId: payload.wellnessOccurrenceId || null,
          bodyweightKg: payload.bodyweightKg ?? null,
          prescription: payload.prescription ?? null,
          performedContractVersion: payload.performedContractVersion ?? null,
          openGymIntegrationContractVersion: payload.openGymIntegrationContractVersion ?? null,
          performedSlotManifest: payload.performedSlotManifest ?? null,
        },
      },
      { "Set-Cookie": sessionCookie(user) },
    );
  };

  routes["POST /integrations/lifepilot/bodyweight"] = async (req, res) => {
    if (!verifyServiceAuth(req)) return json(res, 401, { error: "unauthorized" });
    schedulePendingFlush(completionRelay);
    const body = await readBody(req);
    const openGymUserId = String(body.openGymUserId || "");
    const bodyweightKg = Number(body.bodyweightKg);
    const recordedDate = String(body.recordedDate || new Date().toISOString().slice(0, 10));
    if (!openGymUserId || !Number.isFinite(bodyweightKg)) {
      return json(res, 400, { error: "invalid bodyweight payload" });
    }

    const state = readState(openGymUserId);
    if (!state) return json(res, 404, { error: "state not found" });
    const existing = (state.bodyweight || []).filter((entry) => entry.d !== recordedDate);
    state.bodyweight = [...existing, { d: recordedDate, w: bodyweightKg }];
    state._ts = Date.now();
    atomicWrite(stateFile(openGymUserId), JSON.stringify(state));
    json(res, 200, { ok: true });
  };

  routes["POST /integrations/lifepilot/import-routine"] = async (req, res) => {
    if (!verifyServiceAuth(req)) return json(res, 401, { error: "unauthorized" });
    schedulePendingFlush(completionRelay);
    const body = await readBody(req);
    const openGymUserId = String(body.openGymUserId || "");
    const name = String(body.name || "").trim();
    const incoming = Array.isArray(body.exercises) ? body.exercises : [];
    if (!openGymUserId || !name || incoming.length === 0) {
      return json(res, 400, { error: "invalid import-routine payload" });
    }

    const state = readState(openGymUserId);
    if (!state) return json(res, 404, { error: "state not found" });

    const unit = state.unit === "lb" ? "lb" : "kg";
    const mapped = [];
    for (const entry of incoming) {
      if (!entry || typeof entry !== "object") continue;
      const exerciseId = String(entry.exerciseId || "").trim();
      const exerciseName = String(entry.name || "").trim();
      if (!exerciseId && !exerciseName) continue;
      const resolvedId = resolveImportedExerciseId(state, exerciseId, exerciseName || exerciseId);
      const sets = Number(entry.sets);
      const mappedEntry = {
        id: resolvedId,
        sets: Number.isFinite(sets) && sets > 0 ? Math.trunc(sets) : 1,
      };
      const reps = entry.reps == null || entry.reps === "" ? null : Number(entry.reps);
      if (reps != null && Number.isFinite(reps)) mappedEntry.reps = Math.trunc(reps);
      const weightKg = entry.weightKg == null || entry.weightKg === "" ? null : Number(entry.weightKg);
      const converted = convertLoad(weightKg, "kg", unit);
      if (converted != null) mappedEntry.weight = converted;
      mapped.push(mappedEntry);
    }
    if (mapped.length === 0) {
      return json(res, 400, { error: "no importable exercises" });
    }

    const routineId = uid();
    state.routines = [...(state.routines || []), { id: routineId, name, emoji: "clipboard", ex: mapped }];
    state._ts = Date.now();
    atomicWrite(stateFile(openGymUserId), JSON.stringify(state));
    json(res, 200, { ok: true, routineId, name });
  };

  routes["POST /integrations/lifepilot/exercise-names"] = async (req, res) => {
    if (!verifyServiceAuth(req)) return json(res, 401, { error: "unauthorized" });
    schedulePendingFlush(completionRelay);
    const body = await readBody(req);
    const ids = Array.isArray(body.ids) ? body.ids.map(String) : [];
    json(res, 200, { names: openGymExerciseNames(ids) });
  };

  routes["POST /integrations/lifepilot/complete"] = async (req, res) => {
    schedulePendingFlush(completionRelay);
    const user = deps.readSession(req);
    if (!user || !user.lifepilot) return json(res, 401, { error: "not signed in" });
    const body = await readBody(req);
    const workout = body.workout;
    const context = body.context;
    if (!workout || !context) return json(res, 400, { error: "workout and context required" });

    try {
      const payload = normalizeWorkoutCompletion(workout, {
        ...context,
        openGymUserId: user.id,
        profileId: user.lifepilotProfileId,
      });
      const result = await completionRelay.relayPayload(payload);
      json(res, 200, { ok: true, lifepilot: result });
    } catch (error) {
      console.error("lifepilot completion relay failed", error);
      json(res, 502, { error: "completion relay failed", queued: true });
    }
  };

  return { LIFEPILOT_MODE, completionRelay };
}
