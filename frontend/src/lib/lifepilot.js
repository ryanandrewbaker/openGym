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
const LP_PARENT_EMBED_AUTH_KEY = 'lp_parent_embed_auth'

/** @type {{ user: object; context: object } | null} */
let pendingParentEmbedAuth = null
let parentEmbedAuthListenerReady = false

import { isAllowedLifePilotParentOrigin } from './lifepilot-parent-origins.js'

export { isAllowedLifePilotParentOrigin } from './lifepilot-parent-origins.js'

function stashParentEmbedAuth(payload) {
  if (!payload?.user || !payload?.context) return false
  pendingParentEmbedAuth = { user: payload.user, context: payload.context }
  try {
    sessionStorage.setItem(LP_PARENT_EMBED_AUTH_KEY, JSON.stringify(pendingParentEmbedAuth))
  } catch {
    /* */
  }
  return true
}

function readStashedParentEmbedAuth() {
  if (pendingParentEmbedAuth) return pendingParentEmbedAuth
  try {
    const raw = sessionStorage.getItem(LP_PARENT_EMBED_AUTH_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw)
    if (parsed?.user && parsed?.context) {
      pendingParentEmbedAuth = parsed
      return parsed
    }
  } catch {
    /* */
  }
  return null
}

export function installLifePilotParentEmbedAuthListener() {
  if (parentEmbedAuthListenerReady || typeof window === 'undefined') return
  parentEmbedAuthListenerReady = true
  window.addEventListener('message', (event) => {
    if (event.data?.type !== 'lifepilot-embed-auth') return
    if (!isAllowedLifePilotParentOrigin(event.origin)) return
    stashParentEmbedAuth(event.data)
  })
}

export async function consumeLifePilotParentEmbedAuth(timeoutMs = 15000) {
  installLifePilotParentEmbedAuthListener()
  const stashed = readStashedParentEmbedAuth()
  if (stashed) {
    sessionStorage.removeItem(LP_PARENT_EMBED_AUTH_KEY)
    window.__LIFEPILOT_EMBED__ = stashed
    return applyNativeEmbedBridge()
  }
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      window.removeEventListener('message', onMessage)
      resolve(false)
    }, timeoutMs)
    function onMessage(event) {
      if (event.data?.type !== 'lifepilot-embed-auth') return
      if (!isAllowedLifePilotParentOrigin(event.origin)) return
      clearTimeout(timer)
      window.removeEventListener('message', onMessage)
      stashParentEmbedAuth(event.data)
      sessionStorage.removeItem(LP_PARENT_EMBED_AUTH_KEY)
      window.__LIFEPILOT_EMBED__ = pendingParentEmbedAuth
      resolve(applyNativeEmbedBridge())
    }
    window.addEventListener('message', onMessage)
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
      return consumeLifePilotParentEmbedAuth()
    }
    return false
  }

  const { user, context } = await api('/integrations/lifepilot/exchange-token', {
    method: 'POST',
    body: JSON.stringify({ token }),
  })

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
  return true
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
