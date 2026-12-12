/**
 * MASIS-157 authoritative v2 full snapshot validator (shared by API bridge and embed).
 *
 * Optional prefillReps (MASIS-148): when present, length must equal sets and supplies exact
 * per-set starting reps. When absent, repsMin is used for every working set.
 */
export const INVALID_V2_PRESCRIPTION = "invalid_v2_prescription";

const EXERCISE_FIELDS = new Set([
  "exerciseId", "sets", "repsMin", "repsMax", "loadKg", "prefillLoadsKg", "prefillReps",
]);
const TOP_FIELDS = new Set([
  "prescriptionContractVersion", "prescriptionCoverage", "exercises",
]);

const record = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const exactFields = (value, allowed) =>
  Object.keys(value).every((key) => allowed.has(key));
const positiveInt = (value, max) =>
  Number.isSafeInteger(value) && value > 0 && value <= max;
const validLoad = (value) =>
  typeof value === "number" && Number.isFinite(value) && value >= 0;

export function validateFullV2SessionPrescription(value, routine) {
  if (
    !record(value) ||
    !exactFields(value, TOP_FIELDS) ||
    value.prescriptionContractVersion !== 2 ||
    value.prescriptionCoverage !== "full" ||
    !Array.isArray(value.exercises) ||
    !Array.isArray(routine?.ex) ||
    routine.ex.length === 0 ||
    value.exercises.length !== routine.ex.length
  ) {
    throw new Error(INVALID_V2_PRESCRIPTION);
  }

  const exercises = value.exercises.map((exercise, index) => {
    const expectedId = String(routine.ex[index]?.id ?? "");
    if (
      !record(exercise) ||
      !exactFields(exercise, EXERCISE_FIELDS) ||
      typeof exercise.exerciseId !== "string" ||
      !exercise.exerciseId.trim() ||
      exercise.exerciseId !== expectedId ||
      !positiveInt(exercise.sets, 100) ||
      !positiveInt(exercise.repsMin, 1000) ||
      !positiveInt(exercise.repsMax, 1000) ||
      exercise.repsMax < exercise.repsMin
    ) {
      throw new Error(INVALID_V2_PRESCRIPTION);
    }

    const hasScalar = Object.hasOwn(exercise, "loadKg");
    const hasPerSet = Object.hasOwn(exercise, "prefillLoadsKg");
    if (hasScalar && !validLoad(exercise.loadKg)) {
      throw new Error(INVALID_V2_PRESCRIPTION);
    }
    if (hasPerSet) {
      if (
        !Array.isArray(exercise.prefillLoadsKg) ||
        exercise.prefillLoadsKg.length !== exercise.sets ||
        !exercise.prefillLoadsKg.every((load) => load === null || validLoad(load)) ||
        (hasScalar && !exercise.prefillLoadsKg.every((load) => load === exercise.loadKg))
      ) {
        throw new Error(INVALID_V2_PRESCRIPTION);
      }
    }
    const hasPerSetReps = Object.hasOwn(exercise, "prefillReps");
    if (hasPerSetReps) {
      if (
        !Array.isArray(exercise.prefillReps) ||
        exercise.prefillReps.length !== exercise.sets ||
        !exercise.prefillReps.every((rep) => positiveInt(rep, 1000))
      ) {
        throw new Error(INVALID_V2_PRESCRIPTION);
      }
    }

    return {
      exerciseId: exercise.exerciseId,
      sets: exercise.sets,
      repsMin: exercise.repsMin,
      repsMax: exercise.repsMax,
      ...(hasScalar ? { loadKg: exercise.loadKg } : {}),
      ...(hasPerSet ? { prefillLoadsKg: [...exercise.prefillLoadsKg] } : {}),
      ...(hasPerSetReps ? { prefillReps: [...exercise.prefillReps] } : {}),
    };
  });

  return {
    prescriptionContractVersion: 2,
    prescriptionCoverage: "full",
    exercises,
  };
}

function normalizeRoutineExerciseSlots(ex) {
  return (ex || []).map((slot) => (typeof slot === "string" ? { id: slot } : slot));
}

/** Match API session-token validation: frozen active entry order on same-session resume. */
export function routineShapeForV2Validation(state, routine, externalSessionId) {
  if (!routine) return routine;
  const active = state?.active;
  if (
    externalSessionId &&
    active?.id === externalSessionId &&
    String(active.routineId) === String(routine.id) &&
    Array.isArray(active.entries)
  ) {
    return { ex: active.entries.map((entry) => ({ id: entry.id })) };
  }
  return { ...routine, ex: normalizeRoutineExerciseSlots(routine.ex) };
}

/**
 * v2 bridge: use live template order, or when the template was deleted, only the
 * authenticated same-session frozen active workout's exercise order.
 */
export function resolveV2ValidationRoutine(state, routineId, externalSessionId) {
  const template = (state?.routines || []).find((item) => String(item.id) === routineId);
  if (template) {
    return routineShapeForV2Validation(state, template, externalSessionId);
  }
  const active = state?.active;
  if (
    externalSessionId &&
    active?.id === externalSessionId &&
    String(active.routineId) === routineId &&
    Array.isArray(active.entries) &&
    active.entries.length > 0
  ) {
    return { id: routineId, ex: active.entries.map((entry) => ({ id: entry.id })) };
  }
  return null;
}