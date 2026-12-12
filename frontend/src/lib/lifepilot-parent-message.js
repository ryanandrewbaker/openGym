import { isAllowedLifePilotParentOrigin } from './lifepilot-parent-origins.js'

export const LP_EMBED_READY = 'lifepilot-embed-ready'
export const LP_EMBED_CREDENTIALS = 'lifepilot-embed-credentials'

export function readEmbedHandshakeParams() {
  const params = new URLSearchParams(window.location.search)
  return {
    handshakeId: params.get('lp_handshake'),
    parentOrigin: params.get('lp_parent'),
    embedRequested: params.get('embed') === 'lifepilot',
  }
}

export function isValidParentReadyMessage(event, handshakeId) {
  if (!event?.data || event.data.type !== LP_EMBED_READY) return false
  if (event.data.handshakeId !== handshakeId) return false
  if (event.source !== window.parent) return false
  if (!isAllowedLifePilotParentOrigin(event.origin)) return false
  return true
}

export function isValidParentCredentialsMessage(event, handshakeId) {
  if (!event?.data || event.data.type !== LP_EMBED_CREDENTIALS) return false
  if (event.data.handshakeId !== handshakeId) return false
  if (event.source !== window.parent) return false
  if (!isAllowedLifePilotParentOrigin(event.origin)) return false
  const token = typeof event.data.embedToken === 'string' ? event.data.embedToken : ''
  const tokenExpiresAt = Number(event.data.tokenExpiresAt)
  if (!token || !Number.isFinite(tokenExpiresAt) || tokenExpiresAt <= Date.now()) return false
  return true
}