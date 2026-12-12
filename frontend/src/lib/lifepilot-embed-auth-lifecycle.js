/**
 * Single coordinator for LifePilot embed authentication attempts.
 *
 * Invariants:
 * - Only the current epoch may commit user + lp_context.
 * - Superseded async work aborts or no-ops before mutating state.
 * - Failure cleanup runs only for the current epoch with no committed success.
 */

/** @type {{
 *   epoch: number,
 *   committedEpoch: number,
 *   attemptsInFlight: number,
 *   exchangeMutex: Promise<void>,
 *   exchangeAbort: AbortController | null,
 *   parentSession: { epoch: number, terminate: (ok: boolean) => void } | null,
 * }} */
const state = {
  epoch: 0,
  committedEpoch: 0,
  attemptsInFlight: 0,
  exchangeMutex: Promise.resolve(),
  exchangeAbort: null,
  parentSession: null,
}

export function resetEmbedAuthLifecycleForTests() {
  state.epoch = 0
  state.committedEpoch = 0
  state.attemptsInFlight = 0
  state.exchangeMutex = Promise.resolve()
  state.exchangeAbort?.abort()
  state.exchangeAbort = null
  state.parentSession?.terminate(false)
  state.parentSession = null
}

export function getEmbedAuthLifecycleSnapshotForTests() {
  return {
    epoch: state.epoch,
    committedEpoch: state.committedEpoch,
    attemptsInFlight: state.attemptsInFlight,
    hasParentSession: !!state.parentSession,
    hasExchangeAbort: !!state.exchangeAbort,
  }
}

/** Bump auth epoch and terminate parent waits. HTTP exchanges abort when the next exchange starts. */
export function supersedeEmbedAuthAttempts() {
  state.epoch += 1
  state.parentSession?.terminate(false)
  state.parentSession = null
  return state.epoch
}

export function isCurrentEmbedAuthEpoch(epoch) {
  return epoch === state.epoch
}

export function markEmbedAuthCommitted(epoch) {
  if (epoch === state.epoch) state.committedEpoch = epoch
}

export function shouldRevertSupersededExchangeCookie(exchangeEpoch) {
  return state.committedEpoch < exchangeEpoch
}

export function canResetEmbedSessionBeforeAttempt(epoch) {
  return isCurrentEmbedAuthEpoch(epoch) && state.committedEpoch < epoch
}

export function shouldApplyEmbedAuthFailureCleanup(epoch, authSatisfied) {
  return (
    isCurrentEmbedAuthEpoch(epoch)
    && state.committedEpoch < epoch
    && !authSatisfied
  )
}

export function beginEmbedAuthEnsureAttempt() {
  const epoch = supersedeEmbedAuthAttempts()
  state.attemptsInFlight += 1
  return epoch
}

export function endEmbedAuthEnsureAttempt() {
  state.attemptsInFlight -= 1
}

export function shouldExposeEmbedAuthFailureToUi(authSatisfied) {
  return state.attemptsInFlight === 0 && !authSatisfied
}

export function registerParentAuthSession(epoch, terminate) {
  state.parentSession?.terminate(false)
  state.parentSession = { epoch, terminate }
}

export function clearParentAuthSession(epoch) {
  if (state.parentSession?.epoch === epoch) state.parentSession = null
}

export async function withSerializedTokenExchange(run) {
  await state.exchangeMutex
  let release = () => {}
  state.exchangeMutex = new Promise((resolve) => {
    release = resolve
  })
  try {
    return await run()
  } finally {
    release()
  }
}

export function beginTokenExchangeRequest(exchangeEpoch) {
  if (!isCurrentEmbedAuthEpoch(exchangeEpoch)) return null
  state.exchangeAbort?.abort()
  const abort = new AbortController()
  state.exchangeAbort = abort
  return abort
}

export function clearTokenExchangeRequest(abort) {
  if (state.exchangeAbort === abort) state.exchangeAbort = null
}

/** @returns {number} epoch owning a direct (non-nested) token exchange */
export function beginDirectTokenExchangeAttempt() {
  return supersedeEmbedAuthAttempts()
}

export function cancelParentEmbedExchangeLifecycle() {
  supersedeEmbedAuthAttempts()
}

export function cancelBrowserTokenExchangeLifecycle() {
  state.exchangeAbort?.abort()
  state.exchangeAbort = null
  supersedeEmbedAuthAttempts()
}