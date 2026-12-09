const MANIFEST_VERSION = 1;

export function parsePerformedSlotManifest(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }
  if (value.manifestVersion !== MANIFEST_VERSION) {
    return null;
  }
  if (!Array.isArray(value.routineSlots)) {
    return null;
  }
  for (const slot of value.routineSlots) {
    if (!slot || typeof slot !== "object") {
      return null;
    }
    if (
      typeof slot.routineSlotId !== "string" ||
      !Number.isInteger(slot.routineSlotIndex) ||
      typeof slot.exerciseId !== "string" ||
      !Array.isArray(slot.plannedSlots)
    ) {
      return null;
    }
    for (const planned of slot.plannedSlots) {
      if (!planned || typeof planned !== "object") {
        return null;
      }
      if (
        typeof planned.setId !== "string" ||
        typeof planned.prescriptionPlannedSlotId !== "string" ||
        (planned.type !== "warmup" && planned.type !== "working") ||
        planned.origin !== "prescribed" ||
        !Number.isInteger(planned.typeOrdinal)
      ) {
        return null;
      }
    }
  }
  return value;
}