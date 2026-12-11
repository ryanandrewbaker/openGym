import { reconcileRestFromSnapshot } from './lifepilot-provisional-rest.js'

const LP_CTX_KEY = 'lp_context'

function isLpWorkoutMode() {
  try {
    const context = JSON.parse(sessionStorage.getItem(LP_CTX_KEY) || 'null')
    return !!context && context.mode !== 'manage'
  } catch {
    return false
  }
}

export function workoutStartedPayload(sessionId, startedAt) {
  return {
    type: 'lifepilot-workout-started',
    sessionId,
    startedAt: toIso(startedAt),
  }
}

export function workoutFinishedPayload(sessionId, endedAt) {
  return {
    type: 'lifepilot-workout-finished',
    sessionId,
    endedAt: toIso(endedAt),
  }
}

export function workoutLeftPayload(sessionId, hasLoggedSets) {
  return {
    type: 'lifepilot-workout-left',
    sessionId,
    hasLoggedSets: !!hasLoggedSets,
  }
}

export function notifyLpWorkoutStarted(sessionId, startedAt) {
  if (!isLpWorkoutMode() || !sessionId) return
  postLifePilotMessage(workoutStartedPayload(sessionId, startedAt))
}

export function notifyLpWorkoutFinished(sessionId, endedAt) {
  if (!isLpWorkoutMode() || !sessionId) return
  postLifePilotMessage(workoutFinishedPayload(sessionId, endedAt))
}

export function notifyLpWorkoutLeft(sessionId, hasLoggedSets) {
  if (!isLpWorkoutMode() || !sessionId) return
  postLifePilotMessage(workoutLeftPayload(sessionId, hasLoggedSets))
}

export function workoutDiscardedPayload(sessionId) {
  return {
    type: 'lifepilot-workout-discarded',
    sessionId,
  }
}

export function notifyLpWorkoutDiscarded(sessionId) {
  if (!isLpWorkoutMode() || !sessionId) return
  postLifePilotMessage(workoutDiscardedPayload(sessionId))
}

export function notifyLpSetChanged(change) {
  if (!isLpWorkoutMode()) return
  const payload = buildLpOutgoingOccurrence(change)
  if (!payload?.exerciseId) return
  postLifePilotMessage({
    type: 'lifepilot-set-changed',
    ...payload,
  })
}

let applyingRemoteSnapshot = false

export function notifyLpSelectionChanged(change) {
  if (!isLpWorkoutMode() || applyingRemoteSnapshot) return
  const payload = buildLpOutgoingOccurrence(change)
  if (!payload?.exerciseId) return
  postLifePilotMessage({
    type: 'lifepilot-selection-changed',
    ...payload,
  })
}

export function notifyLpExecutionReady() {
  if (!isLpWorkoutMode()) return
  postLifePilotMessage({ type: 'lifepilot-execution-ready' })
}

export function notifyLpWebOverlay(open) {
  if (!isLpWorkoutMode()) return
  postLifePilotMessage({ type: open ? 'lifepilot-web-overlay-opened' : 'lifepilot-web-overlay-closed' })
}

export function notifyLpExerciseSelected(selection) {
  if (!isLpWorkoutMode()) return
  const payload = buildLpOutgoingOccurrence(selection)
  if (!payload?.exerciseId) return
  postLifePilotMessage({
    type: 'lifepilot-exercise-selected',
    ...payload,
  })
}

let lastCanonicalPlan = null
let lastPaintedCursor = null
let lastPaintedRevision = -1
let lastPaintedSessionId = null
let attachedEngineSessionId = null
let attachedExternalSessionId = null

function executionBindingIdentity() {
  return attachedEngineSessionId || attachedExternalSessionId || null
}

function snapshotMatchesAttached(snapshot) {
  if (!executionBindingIdentity()) return true
  const engine = snapshot.sessionId != null ? String(snapshot.sessionId) : null
  const external = snapshot.externalSessionId != null ? String(snapshot.externalSessionId) : null
  if (attachedEngineSessionId && (engine === attachedEngineSessionId || external === attachedEngineSessionId)) {
    return true
  }
  if (attachedExternalSessionId && (external === attachedExternalSessionId || engine === attachedExternalSessionId)) {
    return true
  }
  return false
}

function clearLpExecutionPaintRevisionState() {
  lastPaintedCursor = null
  lastPaintedRevision = -1
  lastPaintedSessionId = null
}

/** Bind canonical paints to one execution session (engine and/or OpenGym external id). */
export function bindLpCanonicalExecutionSession(snapshotOrExternalId) {
  if (!snapshotOrExternalId) return
  if (typeof snapshotOrExternalId === 'string') {
    const hadEngine = attachedEngineSessionId != null
    const switchingExternal = attachedExternalSessionId !== snapshotOrExternalId
    attachedExternalSessionId = snapshotOrExternalId
    attachedEngineSessionId = null
    if (switchingExternal || hadEngine) {
      clearLpExecutionPaintRevisionState()
    }
    return
  }
  if (snapshotOrExternalId.externalSessionId) {
    const external = String(snapshotOrExternalId.externalSessionId)
    if (attachedExternalSessionId && attachedExternalSessionId !== external) {
      attachedEngineSessionId = null
      clearLpExecutionPaintRevisionState()
    }
    attachedExternalSessionId = external
  }
  if (snapshotOrExternalId.sessionId) {
    attachedEngineSessionId = String(snapshotOrExternalId.sessionId)
  }
}

export function resetLpExecutionPaintState() {
  clearLpExecutionPaintRevisionState()
  attachedEngineSessionId = null
  attachedExternalSessionId = null
  lastCanonicalPlan = null
}

/** Plan row aligned with LifePilot execution snapshot (set when painting canonical state). */
export function currentLpCanonicalPlan() {
  return lastCanonicalPlan
}

/**
 * Occurrence identity for outgoing bridge messages.
 * @param {string|number|{ exerciseId?: string, entryIndex?: number, routineSlotId?: string }} selection
 */
export function buildLpOutgoingOccurrence(selection) {
  if (selection == null) return null
  if (typeof selection === 'string' || typeof selection === 'number') {
    return { exerciseId: String(selection) }
  }
  const payload = { ...selection }
  if (payload.exerciseId != null) payload.exerciseId = String(payload.exerciseId)
  if (payload.routineSlotId != null) payload.routineSlotId = String(payload.routineSlotId)
  if (Number.isInteger(payload.entryIndex) && payload.routineSlotId && !Number.isInteger(payload.routineSlotIndex)) {
    payload.routineSlotIndex = payload.entryIndex
  }
  return payload
}

/** Resolve bridge occurrence fields for an OpenGym entry index (hosted workouts). */
export function lpOccurrenceFromEntry(active, entryIndex, plan = lastCanonicalPlan) {
  const entry = active?.entries?.[entryIndex]
  if (!entry) return null
  const out = {
    exerciseId: String(entry.id),
    entryIndex,
  }
  if (!Array.isArray(plan) || !plan.length) return out
  const aligned = resolveEntryIndexForPlan(active.entries, plan, entryIndex)
  if (aligned < 0) return out
  const planRow = plan[aligned]
  if (planRow?.routineSlotId) {
    out.routineSlotId = String(planRow.routineSlotId)
    out.routineSlotIndex = aligned
  }
  return out
}

function resolveEntryIndexForPlan(entries, plan, exerciseIndex) {
  if (!Array.isArray(entries)) return -1
  if (!Number.isInteger(exerciseIndex) || exerciseIndex < 0) return -1
  if (!Array.isArray(plan) || plan.length === 0) {
    return exerciseIndex < entries.length ? exerciseIndex : -1
  }
  if (exerciseIndex >= plan.length || exerciseIndex >= entries.length) return -1
  const planRow = plan[exerciseIndex]
  const entry = entries[exerciseIndex]
  if (!planRow || !entry) return -1
  if (String(entry.id) !== String(planRow.exerciseId)) return -1
  return exerciseIndex
}

function resolveEntryIndexForPerformed(entries, plan, performed) {
  if (!Array.isArray(entries) || !performed) return -1
  if (!Array.isArray(plan) || plan.length === 0) {
    const exerciseId = performed.exerciseId != null ? String(performed.exerciseId) : null
    if (!exerciseId) return -1
    const entryMatches = entries
      .map((entry, index) => ({ entry, index }))
      .filter(({ entry }) => String(entry.id) === exerciseId)
    if (entryMatches.length === 1) return entryMatches[0].index
    return -1
  }
  const slotId = performed.routineSlotId != null ? String(performed.routineSlotId) : null
  if (slotId) {
    const planIndex = plan.findIndex((row) => row.routineSlotId != null && String(row.routineSlotId) === slotId)
    if (planIndex >= 0) return resolveEntryIndexForPlan(entries, plan, planIndex)
    return -1
  }
  const exerciseId = performed.exerciseId != null ? String(performed.exerciseId) : null
  if (!exerciseId) return -1
  const planMatches = plan
    .map((row, index) => ({ row, index }))
    .filter(({ row }) => String(row.exerciseId) === exerciseId)
  if (planMatches.length === 1) {
    return resolveEntryIndexForPlan(entries, plan, planMatches[0].index)
  }
  return -1
}

export function isApplyingRemoteSnapshot() {
  return applyingRemoteSnapshot
}

export function peekLpCompletionCausalRevision(sessionId) {
  const id = sessionId != null ? String(sessionId) : null
  if (id && lastPaintedSessionId && id !== lastPaintedSessionId) return null
  return Number.isInteger(lastPaintedRevision) && lastPaintedRevision >= 0 ? lastPaintedRevision : null
}

/** Accept only genuine nonnegative integer revisions (no boolean/string coercion). */
export function parseLpCompletionCausalRevision(value) {
  if (value == null) return null
  if (typeof value !== 'number') return null
  if (!Number.isInteger(value) || value < 0) return null
  return value
}

/** Finish-time capture from the active workout about to be cleared. */
export function captureLpCompletionCausalRevisionAtFinish({ active, sessionId }) {
  if (!active || sessionId == null) return null
  if (String(active.id) !== String(sessionId)) return null
  return parseLpCompletionCausalRevision(active.lpCompletionCausalRevision)
}

/** Notify/retry: use immutable captured value on the finished workout only (null preserved). */
export function completionCausalRevisionForNotify(workout) {
  if (!workout || !Object.prototype.hasOwnProperty.call(workout, 'lpCompletionCausalRevision')) {
    return null
  }
  return parseLpCompletionCausalRevision(workout.lpCompletionCausalRevision)
}

export function resolveLpCompletionCausalRevision({
  active,
  sessionId,
  contextCompletionCausalRevision: _contextCompletionCausalRevision,
  workoutCompletionCausalRevision,
}) {
  if (workoutCompletionCausalRevision !== undefined) {
    return completionCausalRevisionForNotify({ lpCompletionCausalRevision: workoutCompletionCausalRevision })
  }
  return captureLpCompletionCausalRevisionAtFinish({ active, sessionId })
}

export function applyCanonicalExecutionSnapshot(snapshot, { update, startRest, stopRest }) {
  if (!snapshot || typeof update !== 'function') return
  if (!snapshotMatchesAttached(snapshot)) return
  bindLpCanonicalExecutionSession(snapshot)
  lastCanonicalPlan = Array.isArray(snapshot.plan) ? snapshot.plan : null
  const paintSessionKey = String(snapshot.sessionId ?? snapshot.externalSessionId ?? '')
  const revision = snapshot.cursor?.revision
  if (Number.isInteger(revision) && revision < lastPaintedRevision) {
    return
  }
  applyingRemoteSnapshot = true
  try {
    update((state) => {
      const active = state.active
      if (!active?.entries) return
      const plan = snapshot.plan || []
      for (const performed of snapshot.performed || []) {
        const entryIndex = resolveEntryIndexForPerformed(active.entries, plan, performed)
        if (entryIndex < 0) continue
        const entry = active.entries[entryIndex]
        if (!entry) continue
        for (const set of performed.sets || []) {
          if (set.warmup) continue
          const row = workSetAt(entry, set.setNumber)
          if (!row) continue
          if (
            !set.completed
            && isFabricatedOneRepTarget(set.reps, set.weightKg)
            && rowHasOrdinaryTarget(row)
          ) {
            continue
          }
          row.done = !!set.completed
          if (set.weightKg != null) row.w = set.weightKg
          if (set.reps != null) row.r = set.reps
        }
      }
      const exerciseIndex = snapshot.cursor?.exerciseIndex
      const setIndex = snapshot.cursor?.setIndex
      if (Number.isInteger(exerciseIndex) && Number.isInteger(setIndex)) {
        const planExercise = plan[exerciseIndex]
        const entryIndex = resolveEntryIndexForPlan(active.entries, plan, exerciseIndex)
        const sessionId = paintSessionKey
        const cursorMoved = !lastPaintedCursor
          || lastPaintedCursor.sessionId !== sessionId
          || lastPaintedCursor.exerciseIndex !== exerciseIndex
        if (entryIndex >= 0 && cursorMoved) active.cur = entryIndex
        lastPaintedCursor = { sessionId, exerciseIndex }
        const entry = entryIndex >= 0 ? active.entries[entryIndex] : null
        const row = entry ? workSetAt(entry, setIndex + 1) : null
        if (row && !row.done) {
          applyCursorSelection(row, snapshot.cursor, planExercise)
        }
      }
    }, false)
    reconcileRestFromSnapshot(snapshot, { startRest, stopRest })
    if (paintSessionKey) lastPaintedSessionId = paintSessionKey
    if (Number.isInteger(revision)) {
      lastPaintedRevision = Math.max(lastPaintedRevision, revision)
      update((state) => {
        if (state.active) {
          state.active.lpCompletionCausalRevision = revision
        }
      }, false)
    }
  } finally {
    applyingRemoteSnapshot = false
  }
}

export function workSetNumber(entry, index) {
  let number = 0
  for (let i = 0; i <= index; i += 1) {
    if (!entry.sets[i]?.warmup) number += 1
  }
  return number
}

function isFabricatedOneRepTarget(reps, loadKg) {
  return Number(reps) === 1 && (loadKg == null || loadKg === '')
}

function rowHasOrdinaryTarget(row) {
  const reps = Number(row?.r)
  const weight = Number(row?.w)
  return (Number.isFinite(reps) && reps > 1) || (Number.isFinite(weight) && weight > 0)
}

function planExerciseIsFabricated(exercise) {
  if (!exercise) return true
  return Number(exercise.repsMin) === 1
    && Number(exercise.repsMax) === 1
    && (exercise.loadKg == null || exercise.loadKg === '')
}

function applyCursorSelection(row, cursor, planExercise) {
  const fabricated = isFabricatedOneRepTarget(cursor?.selectedReps, cursor?.selectedLoadKg)
  if (fabricated && rowHasOrdinaryTarget(row)) return
  if (fabricated && planExercise && !planExerciseIsFabricated(planExercise)) {
    if (planExercise.loadKg != null) row.w = planExercise.loadKg
    if (planExercise.repsMin != null) row.r = planExercise.repsMin
    return
  }
  if (cursor?.selectedLoadKg != null) row.w = cursor.selectedLoadKg
  if (cursor?.selectedReps != null) row.r = cursor.selectedReps
}

function workSetAt(entry, setNumber) {
  let number = 0
  for (const set of entry.sets || []) {
    if (set.warmup) continue
    number += 1
    if (number === setNumber) return set
  }
  return null
}

export function requestLifePilotExit() {
  postLifePilotMessage({ type: 'lifepilot-exit-workout' })
}

export function emitBeginWorkoutBridge(active) {
  if (!active) return
  notifyLpWorkoutStarted(active.id, active.start)
}

export function emitFinishWorkoutBridge(workout) {
  if (!workout) return
  notifyLpWorkoutFinished(workout.id, workout.end)
}

function postLifePilotMessage(payload) {
  if (typeof window === 'undefined') return
  if (window.parent !== window) {
    window.parent.postMessage(payload, '*')
  }
  if (window.webkit?.messageHandlers?.lifepilot) {
    window.webkit.messageHandlers.lifepilot.postMessage(payload)
  }
}

function toIso(value) {
  const date = value instanceof Date ? value : new Date(value)
  return date.toISOString()
}
