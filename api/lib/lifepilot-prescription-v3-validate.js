/**
 * MASIS-308 frozen v3 prescription validator (typed warm-up + working slots).
 */
export const INVALID_V3_PRESCRIPTION = "invalid_v3_prescription";

const SLOT_FIELDS = new Set([
  "prescriptionPlannedSlotId",
  "type",
  "typeOrdinal",
  "executionOrder",
  "loadKg",
  "reps",
  "loadSemantics",
]);
const EXERCISE_FIELDS = new Set([
  "routineSlotId",
  "exerciseId",
  "sets",
  "repsMin",
  "repsMax",
  "loadKg",
  "prefillLoadsKg",
  "prefillReps",
  "plannedSlots",
]);
const TOP_FIELDS = new Set([
  "prescriptionContractVersion",
  "prescriptionCoverage",
  "exercises",
]);

const record = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const exactFields = (value, allowed) =>
  Object.keys(value).every((key) => allowed.has(key));
const positiveInt = (value, max) =>
  Number.isSafeInteger(value) && value > 0 && value <= max;
const validLoad = (value) =>
  value === null || (typeof value === "number" && Number.isFinite(value) && value >= 0);

export function validateFullV3SessionPrescription(value, routine) {
  if (
    !record(value) ||
    !exactFields(value, TOP_FIELDS) ||
    value.prescriptionContractVersion !== 3 ||
    value.prescriptionCoverage !== "full" ||
    !Array.isArray(value.exercises) ||
    !Array.isArray(routine?.ex) ||
    routine.ex.length === 0 ||
    value.exercises.length !== routine.ex.length
  ) {
    throw new Error(INVALID_V3_PRESCRIPTION);
  }

  const routineSlotIds = new Set();
  const globalPlannedSlotIds = new Set();

  const exercises = value.exercises.map((exercise, index) => {
    const expectedId = String(routine.ex[index]?.id ?? "");
    if (
      !record(exercise) ||
      !exactFields(exercise, EXERCISE_FIELDS) ||
      typeof exercise.routineSlotId !== "string" ||
      !exercise.routineSlotId.trim() ||
      typeof exercise.exerciseId !== "string" ||
      !exercise.exerciseId.trim() ||
      exercise.exerciseId !== expectedId ||
      !positiveInt(exercise.sets, 100) ||
      !positiveInt(exercise.repsMin, 1000) ||
      !positiveInt(exercise.repsMax, 1000) ||
      exercise.repsMax < exercise.repsMin ||
      !Array.isArray(exercise.plannedSlots) ||
      exercise.plannedSlots.length === 0
    ) {
      throw new Error(INVALID_V3_PRESCRIPTION);
    }

    const workingCount = exercise.plannedSlots.filter((slot) => slot.type === "working").length;
    if (workingCount !== exercise.sets) {
      throw new Error(INVALID_V3_PRESCRIPTION);
    }
    if (routineSlotIds.has(exercise.routineSlotId)) {
      throw new Error(INVALID_V3_PRESCRIPTION);
    }
    routineSlotIds.add(exercise.routineSlotId);

    const plannedSlots = exercise.plannedSlots.map((slot) => {
      if (
        !record(slot) ||
        !exactFields(slot, SLOT_FIELDS) ||
        typeof slot.prescriptionPlannedSlotId !== "string" ||
        !slot.prescriptionPlannedSlotId.trim() ||
        (slot.type !== "warmup" && slot.type !== "working") ||
        !positiveInt(slot.typeOrdinal, 100) ||
        !positiveInt(slot.executionOrder, 200) ||
        !validLoad(slot.loadKg) ||
        !positiveInt(slot.reps, 1000)
      ) {
        throw new Error(INVALID_V3_PRESCRIPTION);
      }
      return { ...slot };
    });

    const orders = new Set(plannedSlots.map((slot) => slot.executionOrder));
    if (orders.size !== plannedSlots.length) {
      throw new Error(INVALID_V3_PRESCRIPTION);
    }

    const assertConsecutiveOrdinals = (type) => {
      const ordinals = plannedSlots
        .filter((slot) => slot.type === type)
        .map((slot) => slot.typeOrdinal)
        .sort((a, b) => a - b);
      for (let idx = 0; idx < ordinals.length; idx += 1) {
        if (ordinals[idx] !== idx + 1) {
          throw new Error(INVALID_V3_PRESCRIPTION);
        }
      }
    };
    assertConsecutiveOrdinals("warmup");
    assertConsecutiveOrdinals("working");

    for (const slot of plannedSlots) {
      if (globalPlannedSlotIds.has(slot.prescriptionPlannedSlotId)) {
        throw new Error(INVALID_V3_PRESCRIPTION);
      }
      globalPlannedSlotIds.add(slot.prescriptionPlannedSlotId);
    }

    const warmupOrdinals = new Set(
      plannedSlots.filter((slot) => slot.type === "warmup").map((slot) => slot.typeOrdinal),
    );
    const workingOrdinals = new Set(
      plannedSlots.filter((slot) => slot.type === "working").map((slot) => slot.typeOrdinal),
    );
    if (warmupOrdinals.size + workingOrdinals.size !== plannedSlots.length) {
      throw new Error(INVALID_V3_PRESCRIPTION);
    }

    return {
      routineSlotId: exercise.routineSlotId,
      exerciseId: exercise.exerciseId,
      sets: exercise.sets,
      repsMin: exercise.repsMin,
      repsMax: exercise.repsMax,
      ...(Object.hasOwn(exercise, "loadKg") ? { loadKg: exercise.loadKg } : {}),
      ...(Object.hasOwn(exercise, "prefillLoadsKg") ? { prefillLoadsKg: [...exercise.prefillLoadsKg] } : {}),
      ...(Object.hasOwn(exercise, "prefillReps") ? { prefillReps: [...exercise.prefillReps] } : {}),
      plannedSlots,
    };
  });

  return {
    prescriptionContractVersion: 3,
    prescriptionCoverage: "full",
    exercises,
  };
}