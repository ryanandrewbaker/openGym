import { api } from './api.js'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { exOr } from './exercises.js'
import {
  emitBeginWorkoutBridge,
  emitFinishWorkoutBridge,
  notifyLpWorkoutDiscarded,
  notifyLpWorkoutFinished,
  notifyLpWorkoutLeft,
  notifyLpWorkoutStarted,
  notifyLpSetChanged,
  notifyLpSelectionChanged,
  applyCanonicalExecutionSnapshot,
  bindLpCanonicalExecutionSession,
  isApplyingRemoteSnapshot,
  workSetNumber,
  requestLifePilotExit,
  notifyLpExecutionReady,
  notifyLpExerciseSelected,
  notifyLpWebOverlay,
  lpOccurrenceFromEntry,
  buildLpOutgoingOccurrence,
  captureLpCompletionCausalRevisionAtFinish,
  completionCausalRevisionForNotify,
  resolveLpCompletionCausalRevision,
} from './lifepilot-workout-bridge.js'

export {
  resetLpProvisionalRestState,
} from './lifepilot-provisional-rest.js'

export {
  emitBeginWorkoutBridge,
  emitFinishWorkoutBridge,
  notifyLpWorkoutDiscarded,
  notifyLpWorkoutFinished,
  notifyLpWorkoutLeft,
  notifyLpWorkoutStarted,
  notifyLpSetChanged,
  notifyLpSelectionChanged,
  applyCanonicalExecutionSnapshot,
  bindLpCanonicalExecutionSession,
  isApplyingRemoteSnapshot,
  workSetNumber,
  requestLifePilotExit,
  notifyLpExecutionReady,
  notifyLpExerciseSelected,
  notifyLpWebOverlay,
  lpOccurrenceFromEntry,
  buildLpOutgoingOccurrence,
  captureLpCompletionCausalRevisionAtFinish,
  completionCausalRevisionForNotify,
  resolveLpCompletionCausalRevision,
}

const LP_CTX_KEY = 'lp_context'
const LP_EMBED_FLAG_KEY = 'lp_embed_request'
const LP_TOKEN_STASH_KEY = 'lp_token_stash'
import { isAllowedLifePilotParentOrigin } from './lifepilot-parent-origins.js'
import {
  LP_EMBED_AUTHENTICATED,
  LP_EMBED_READY,
  isValidParentCredentialsMessage,
  readEmbedHandshakeParams,
} from './lifepilot-parent-message.js'

export { isAllowedLifePilotParentOrigin, allowedLifePilotParentOrigins } from './lifepilot-parent-origins.js'
export { LP_EMBED_READY, LP_EMBED_CREDENTIALS, LP_EMBED_AUTHENTICATED } from './lifepilot-parent-message.js'

let parentEmbedExchangeGeneration = 0
let browserTokenExchangeGeneration = 0
let lastSuccessfulBrowserTokenExchangeGeneration = 0
let embedAuthAttemptGeneration = 0
let lastSuccessfulEmbedAuthAttemptGeneration = 0
let embedAuthAttemptInFlight = 0
let browserTokenExchangeMutex = Promise.resolve()
let browserTokenExchangeInFlightAbort = null
/** @type {{ generation: number, abort: () => void } | null} */
let activeParentEmbedExchange = null

export function cancelParentEmbedExchange() {
  parentEmbedExchangeGeneration += 1
  const active = activeParentEmbedExchange
  activeParentEmbedExchange = null
  active?.abort()
}

function beginEmbedAuthAttempt() {
  embedAuthAttemptGeneration += 1
  return embedAuthAttemptGeneration
}

function isCurrentEmbedAuthAttempt(attemptGeneration) {
  return attemptGeneration === embedAuthAttemptGeneration
}

function shouldApplyEmbedAuthFailureCleanup(attemptGeneration) {
  return (
    isCurrentEmbedAuthAttempt(attemptGeneration)
    && lastSuccessfulEmbedAuthAttemptGeneration < attemptGeneration
    && !lifePilotEmbedAuthSatisfied()
  )
}

function markEmbedAuthAttemptSuccess(attemptGeneration) {
  if (!isCurrentEmbedAuthAttempt(attemptGeneration)) return
  lastSuccessfulEmbedAuthAttemptGeneration = attemptGeneration
}

export function shouldExposeEmbedAuthFailureToUi() {
  return embedAuthAttemptInFlight === 0 && !lifePilotEmbedAuthSatisfied()
}

export function cancelBrowserTokenExchange() {
  browserTokenExchangeGeneration += 1
}

export function beginBrowserTokenExchange() {
  cancelBrowserTokenExchange()
  return browserTokenExchangeGeneration
}

export function resetLifePilotEmbedAuthControllersForTests() {
  parentEmbedExchangeGeneration = 0
  browserTokenExchangeGeneration = 0
  lastSuccessfulBrowserTokenExchangeGeneration = 0
  embedAuthAttemptGeneration = 0
  lastSuccessfulEmbedAuthAttemptGeneration = 0
  embedAuthAttemptInFlight = 0
  browserTokenExchangeMutex = Promise.resolve()
  browserTokenExchangeInFlightAbort?.abort()
  browserTokenExchangeInFlightAbort = null
  activeParentEmbedExchange?.abort()
  activeParentEmbedExchange = null
}

export function lifePilotEmbedAuthSatisfied() {
  return !!getLpContext() && !!useStore.getState().user
}

export function requiresLifePilotEmbedAuthentication() {
  if (typeof window === 'undefined') return false
  if (window.__LIFEPILOT_EMBED__?.user && window.__LIFEPILOT_EMBED__?.context) return true
  const params = new URLSearchParams(window.location.search)
  if (params.get('embed') === 'lifepilot') return true
  if (params.get('lp_handshake')) return true
  if (params.get('lp_token')) return true
  if (sessionStorage.getItem(LP_TOKEN_STASH_KEY)) return true
  return false
}

export function hasExplicitLifePilotCredentialDelivery() {
  if (typeof window === 'undefined') return false
  if (window.__LIFEPILOT_EMBED__?.user && window.__LIFEPILOT_EMBED__?.context) return true
  const params = new URLSearchParams(window.location.search)
  const { handshakeId, embedRequested } = readEmbedHandshakeParams()
  if (embedRequested && handshakeId) return true
  if (params.get('lp_token')) return true
  if (sessionStorage.getItem(LP_TOKEN_STASH_KEY)) return true
  return false
}

function incomingExternalSessionId() {
  return new URLSearchParams(window.location.search).get('externalSessionId')
}

export function storedLifePilotContextMismatch() {
  const incoming = incomingExternalSessionId()
  if (!incoming) return false
  const context = getLpContext()
  if (!context?.externalSessionId) return false
  return context.externalSessionId !== incoming
}

function clearStaleLifePilotEmbedSession() {
  sessionStorage.removeItem(LP_CTX_KEY)
  useStore.getState().setUser(null)
}

export function clearStandaloneLifePilotArtifacts() {
  sessionStorage.removeItem(LP_CTX_KEY)
  sessionStorage.removeItem(LP_EMBED_FLAG_KEY)
  sessionStorage.removeItem(LP_TOKEN_STASH_KEY)
  syncHostedChrome(null)
}

function shouldRevertSupersededBrowserExchangeCookie(generation) {
  return lastSuccessfulBrowserTokenExchangeGeneration < generation
}

async function revertSupersededBrowserExchangeCookie() {
  try {
    await api('/api/logout', { method: 'POST', body: '{}' })
  } catch {
    /* server may have set gymsid for a response we are discarding */
  }
}

async function discardSupersededBrowserExchangeResponse(generation) {
  if (!shouldRevertSupersededBrowserExchangeCookie(generation)) return
  await revertSupersededBrowserExchangeCookie()
}

function beginBrowserTokenExchangeRequest(generation) {
  browserTokenExchangeInFlightAbort?.abort()
  const abortController = new AbortController()
  browserTokenExchangeInFlightAbort = abortController
  return abortController
}

function applyBrowserTokenExchangeResult(user, context) {
  useStore.getState().setUser(user)
  setLpContext(context)
  sessionStorage.setItem(LP_EMBED_FLAG_KEY, '1')
  sessionStorage.removeItem(LP_TOKEN_STASH_KEY)
  applyLifePilotEmbedChrome()
  if (context.mode === 'manage') {
    syncHostedChrome('manage')
  } else {
    prepareHostedWorkoutLayout()
  }
  cleanEmbedUrlParams()
}

async function completeBrowserTokenExchange(token) {
  const generation = beginBrowserTokenExchange()
  const abortController = beginBrowserTokenExchangeRequest(generation)

  await browserTokenExchangeMutex

  let releaseMutex = () => {}
  browserTokenExchangeMutex = new Promise((resolve) => {
    releaseMutex = resolve
  })

  try {
    if (generation !== browserTokenExchangeGeneration) return false
    const { user, context } = await api('/integrations/lifepilot/exchange-token', {
      method: 'POST',
      body: JSON.stringify({ token }),
      signal: abortController.signal,
    })
    if (
      generation !== browserTokenExchangeGeneration
      || abortController.signal.aborted
      || browserTokenExchangeInFlightAbort !== abortController
    ) {
      await discardSupersededBrowserExchangeResponse(generation)
      return false
    }

    lastSuccessfulBrowserTokenExchangeGeneration = generation
    applyBrowserTokenExchangeResult(user, context)
    return true
  } catch (error) {
    if (abortController.signal.aborted || error?.name === 'AbortError') return false
    if (generation === browserTokenExchangeGeneration) throw error
    await discardSupersededBrowserExchangeResponse(generation)
    return false
  } finally {
    releaseMutex()
    if (browserTokenExchangeInFlightAbort === abortController) {
      browserTokenExchangeInFlightAbort = null
    }
  }
}

export async function exchangeLifePilotBridgeToken(token) {
  return completeBrowserTokenExchange(token)
}

export async function exchangeParentDeliveredEmbedToken(timeoutMs = 15000) {
  const { handshakeId, parentOrigin, embedRequested } = readEmbedHandshakeParams()
  if (!embedRequested || !handshakeId || !parentOrigin) return false
  if (!isAllowedLifePilotParentOrigin(parentOrigin)) return false

  cancelParentEmbedExchange()
  const generation = parentEmbedExchangeGeneration
  stashLifePilotEmbedParams()

  return new Promise((resolve) => {
    let settled = false
    let timer = null

    function teardown() {
      if (timer) clearTimeout(timer)
      timer = null
      window.removeEventListener('message', onMessage)
      if (activeParentEmbedExchange === exchangeHandle) {
        activeParentEmbedExchange = null
      }
    }

    function finish(ok) {
      if (settled) return
      settled = true
      teardown()
      resolve(ok)
    }

    function abort() {
      finish(false)
    }

    const exchangeHandle = { generation, abort }
    activeParentEmbedExchange = exchangeHandle

    async function onMessage(event) {
      if (settled) return
      if (!isValidParentCredentialsMessage(event, handshakeId)) return
      if (generation !== parentEmbedExchangeGeneration) return
      try {
        const exchanged = await completeBrowserTokenExchange(event.data.embedToken)
        if (generation !== parentEmbedExchangeGeneration) return
        if (!exchanged) {
          finish(false)
          return
        }
        window.parent.postMessage(
          { type: LP_EMBED_AUTHENTICATED, handshakeId },
          parentOrigin,
        )
        finish(true)
      } catch (error) {
        console.error('LifePilot parent embed token exchange failed', error)
        finish(false)
      }
    }

    timer = setTimeout(() => finish(false), timeoutMs)
    window.addEventListener('message', onMessage)
    window.parent.postMessage({ type: LP_EMBED_READY, handshakeId }, parentOrigin)
  })
}

export function isLpMode() {
  return !!sessionStorage.getItem(LP_CTX_KEY)
}

export function isLpEmbedRequest() {
  if (isLpMode()) return true
  if (sessionStorage.getItem(LP_EMBED_FLAG_KEY) === '1') return true
  return new URLSearchParams(window.location.search).get('embed') === 'lifepilot'
}

export function getLpContext() {
  try {
    return JSON.parse(sessionStorage.getItem(LP_CTX_KEY) || 'null')
  } catch {
    return null
  }
}

export function getLpMode() {
  const context = getLpContext()
  if (!context) return null
  return context.mode === 'manage' ? 'manage' : 'workout'
}

export function isLpWorkoutMode() {
  return isLpMode() && getLpMode() === 'workout'
}

export function isLpManageMode() {
  return isLpMode() && getLpMode() === 'manage'
}

export function installLifePilotEmbedHooks() {
  if (typeof window === 'undefined') return
  window.__lpCloseWorkoutSheets = () => {
    try {
      useUI.getState().closeAll()
    } catch {
      /* */
    }
  }
}

function setLpContext(context) {
  sessionStorage.setItem(LP_CTX_KEY, JSON.stringify(context))
}

function cleanEmbedUrlParams() {
  const url = new URL(window.location.href)
  url.searchParams.delete('lp_token')
  url.searchParams.delete('routineId')
  url.searchParams.delete('externalSessionId')
  url.searchParams.delete('lp_mode')
  url.searchParams.delete('lp_handshake')
  url.searchParams.delete('lp_parent')
  window.history.replaceState({}, '', url.toString())
}

/** Sync document chrome for hosted LifePilot modes (iframe today, WebView later). */
export function syncHostedChrome(mode) {
  const root = document.documentElement
  if (mode === 'workout') {
    root.dataset.lpMode = 'workout'
    document.body.classList.add('lp-hosted-workout')
  } else if (mode === 'manage') {
    root.dataset.lpMode = 'manage'
    document.body.classList.remove('lp-hosted-workout')
  } else {
    delete root.dataset.lpMode
    document.body.classList.remove('lp-hosted-workout')
  }
}

export function restoreHostedChromeFromContext() {
  const mode = getLpMode()
  if (mode === 'manage') syncHostedChrome('manage')
  else if (mode) syncHostedChrome('workout')
}

export function prepareHostedWorkoutLayout() {
  syncHostedChrome('workout')
  useStore.getState().update((state) => {
    state.gifSize = 'mini'
  })
}

export function detectLifePilotEmbedParams() {
  return stashLifePilotEmbedParams()
}

export function stashLifePilotEmbedParams() {
  const params = new URLSearchParams(window.location.search)
  if (params.get('embed') !== 'lifepilot') return false
  sessionStorage.setItem(LP_EMBED_FLAG_KEY, '1')
  const token = params.get('lp_token')
  if (token) sessionStorage.setItem(LP_TOKEN_STASH_KEY, token)
  applyLifePilotEmbedChrome()
  const hintedMode = params.get('lp_mode')
  if (hintedMode === 'workout' || hintedMode === 'manage') {
    syncHostedChrome(hintedMode)
  }
  return true
}

export function applyLifePilotEmbedChrome() {
  const root = document.documentElement
  root.dataset.embed = 'lifepilot'
  delete root.dataset.theme
  delete root.dataset.accent
  document.body.classList.add('lp-embed')
  const meta = document.querySelector('meta[name="theme-color"]')
  if (meta) meta.content = '#000000'
  installLifePilotEmbedHooks()
}

export function applyNativeEmbedBridge() {
  const bridge = window.__LIFEPILOT_EMBED__
  if (!bridge?.user || !bridge?.context) return false

  useStore.getState().setUser(bridge.user)
  setLpContext(bridge.context)
  sessionStorage.setItem(LP_EMBED_FLAG_KEY, '1')
  sessionStorage.removeItem(LP_TOKEN_STASH_KEY)
  applyLifePilotEmbedChrome()
  if (bridge.context.mode === 'manage') {
    syncHostedChrome('manage')
  } else {
    prepareHostedWorkoutLayout()
  }
  cleanEmbedUrlParams()
  return true
}

export async function exchangeLifePilotTokenIfPresent() {
  if (applyNativeEmbedBridge()) return true

  const params = new URLSearchParams(window.location.search)
  const token = params.get('lp_token') || sessionStorage.getItem(LP_TOKEN_STASH_KEY)
  if (!token) {
    if (params.get('embed') === 'lifepilot') {
      return exchangeParentDeliveredEmbedToken()
    }
    return false
  }

  try {
    return await completeBrowserTokenExchange(token)
  } catch (error) {
    console.error('LifePilot token exchange failed', error)
    return false
  }
}

async function applyEmbedAuthFailureCleanup(attemptGeneration) {
  if (!shouldApplyEmbedAuthFailureCleanup(attemptGeneration)) return
  try {
    await api('/api/logout', { method: 'POST', body: '{}' })
  } catch {
    /* clear mismatched browser session before surfacing failure */
  }
  sessionStorage.removeItem(LP_CTX_KEY)
  useStore.getState().setUser(null)
}

export async function ensureLifePilotEmbedAuthenticated() {
  if (!requiresLifePilotEmbedAuthentication()) {
    if (hasExplicitLifePilotCredentialDelivery()) {
      await exchangeLifePilotTokenIfPresent()
    }
    return true
  }

  const attemptGeneration = beginEmbedAuthAttempt()
  embedAuthAttemptInFlight += 1
  try {
    if (
      (hasExplicitLifePilotCredentialDelivery() || storedLifePilotContextMismatch())
      && isCurrentEmbedAuthAttempt(attemptGeneration)
      && lastSuccessfulEmbedAuthAttemptGeneration < attemptGeneration
    ) {
      clearStaleLifePilotEmbedSession()
    }
    if (lifePilotEmbedAuthSatisfied() && !storedLifePilotContextMismatch()) {
      markEmbedAuthAttemptSuccess(attemptGeneration)
      return true
    }

    const authed = await exchangeLifePilotTokenIfPresent()
    if (authed && lifePilotEmbedAuthSatisfied()) {
      markEmbedAuthAttemptSuccess(attemptGeneration)
      return true
    }
    if (lifePilotEmbedAuthSatisfied()) return true

    await applyEmbedAuthFailureCleanup(attemptGeneration)
    return false
  } finally {
    embedAuthAttemptInFlight -= 1
  }
}

export async function notifyLpCompletion(workout) {
  const context = getLpContext()
  if (!context || context.mode === 'manage') return

  const enrichedWorkout = {
    ...workout,
    entries: (workout.entries || []).map((entry) => ({
      ...entry,
      name: exOr(entry.id)?.n || entry.name || entry.id,
    })),
  }

  try {
    const completionCausalRevision = completionCausalRevisionForNotify(workout)
    await api('/integrations/lifepilot/complete', {
      method: 'POST',
      body: JSON.stringify({
        workout: enrichedWorkout,
        context: { ...context, completionCausalRevision },
      }),
    })
  } catch {
    useUI.getState().toast('Workout saved locally; LifePilot sync failed')
  }
}
