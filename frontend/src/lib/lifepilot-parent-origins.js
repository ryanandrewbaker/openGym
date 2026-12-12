export function isAllowedLifePilotParentOrigin(origin) {
  if (!origin || typeof origin !== 'string') return false
  try {
    const host = new URL(origin).hostname
    if (host === 'localhost' || host === '127.0.0.1') return true
    return host === 'lifepilot.mrbakes.au' || host.endsWith('.lifepilot.mrbakes.au')
  } catch {
    return false
  }
}