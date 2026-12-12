import { describe, expect, it } from "vitest";
import { validateFullV3SessionPrescription as validateApi } from "../../../api/lib/lifepilot-prescription-v3-validate.js";
import {
  INVALID_V3_PRESCRIPTION,
  validateFullV3SessionPrescription as validateFrontend,
} from "./lifepilot-prescription-v3-validate.js";

const routine = {
  id: "r1",
  ex: [{ id: "0334" }, { id: "0289" }],
};

function validPrescription() {
  return {
    prescriptionContractVersion: 3,
    prescriptionCoverage: "full",
    exercises: ["0334", "0289"].map((exerciseId, index) => ({
      routineSlotId: `slot-${index}`,
      exerciseId,
      sets: 1,
      repsMin: 8,
      repsMax: 10,
      loadKg: 20,
      plannedSlots: [
        {
          prescriptionPlannedSlotId: `work-${index}`,
          type: "working",
          typeOrdinal: 1,
          executionOrder: 1,
          loadKg: 20,
          reps: 8,
          loadSemantics: null,
        },
      ],
    })),
  };
}

function runBoth(prescription, routineValue = routine) {
  const apiResult = { ok: true, error: null };
  const feResult = { ok: true, error: null };
  try {
    validateApi(prescription, routineValue);
  } catch (error) {
    apiResult.ok = false;
    apiResult.error = error;
  }
  try {
    validateFrontend(prescription, routineValue);
  } catch (error) {
    feResult.ok = false;
    feResult.error = error;
  }
  return { apiResult, feResult };
}

describe("MASIS-309 API/frontend v3 validator parity", () => {
  it("accepts the same valid prescription", () => {
    const prescription = validPrescription();
    const { apiResult, feResult } = runBoth(prescription);
    expect(apiResult.ok).toBe(true);
    expect(feResult.ok).toBe(true);
  });

  it("rejects the same malformed prescription", () => {
    const prescription = validPrescription();
    prescription.exercises[0].sets = 0;
    const { apiResult, feResult } = runBoth(prescription);
    expect(apiResult.ok).toBe(false);
    expect(feResult.ok).toBe(false);
    expect(apiResult.error?.message).toBe(INVALID_V3_PRESCRIPTION);
    expect(feResult.error?.message).toBe(INVALID_V3_PRESCRIPTION);
  });

  it("rejects routine length mismatch consistently", () => {
    const prescription = validPrescription();
    const shortRoutine = { id: "r1", ex: [{ id: "0334" }] };
    const { apiResult, feResult } = runBoth(prescription, shortRoutine);
    expect(apiResult.ok).toBe(false);
    expect(feResult.ok).toBe(false);
  });
});