const DEFAULT_ORIGINS = [
  'https://lifepilot.mrbakes.au',
  'http://localhost:3000',
  'http://127.0.0.1:3000',
]

function configuredOrigins() {
  const raw = import.meta.env.VITE_LIFEPILOT_ALLOWED_ORIGINS
  if (!raw || typeof raw !== 'string') {
    return DEFAULT_ORIGINS
  }
  return raw.split(',').map((entry) => entry.trim()).filter(Boolean)
}

export function allowedLifePilotParentOrigins() {
  return configuredOrigins()
}

export function isAllowedLifePilotParentOrigin(origin) {
  if (!origin || typeof origin !== 'string') return false
  try {
    const url = new URL(origin)
    const normalized = `${url.protocol}//${url.host}`
    return configuredOrigins().includes(normalized)
  } catch {
    return false
  }
}