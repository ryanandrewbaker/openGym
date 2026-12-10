import { openGymExerciseName } from "./exercise-names.js";
import { completionTiming } from "./workout-duration.js";

export function normalizeWorkoutCompletion(workout, context) {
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
        ...(typeof set.setId === "string" && set.setId.trim() ? { setId: set.setId } : {}),
        ...(set.origin === "prescribed" || set.origin === "user_added" ? { origin: set.origin } : {}),
        ...(set.type === "warmup" || set.type === "working" ? { type: set.type } : {}),
        ...(Number.isFinite(Number(set.typeOrdinal)) ? { typeOrdinal: Number(set.typeOrdinal) } : {}),
      }));

    return {
      exerciseId: entry.id,
      exerciseName: entry.name || openGymExerciseName(entry.id),
      sets,
      sortOrder: index,
    };
  });

  const timing = completionTiming(workout);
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