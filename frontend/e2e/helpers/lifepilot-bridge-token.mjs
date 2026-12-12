const API_BASE = process.env.OPENGYM_E2E_API_BASE || "http://127.0.0.1:3099";
const SERVICE_SECRET = "masis-309-e2e-secret";

function serviceHeaders() {
  return {
    "Content-Type": "application/json",
    Authorization: `Bearer ${SERVICE_SECRET}`,
  };
}

export async function createWorkoutBridgeToken({
  profileId = `profile-${crypto.randomUUID()}`,
  externalSessionId = `session-${crypto.randomUUID()}`,
} = {}) {
  const provisioned = await fetch(`${API_BASE}/integrations/lifepilot/provision`, {
    method: "POST",
    headers: serviceHeaders(),
    body: JSON.stringify({ profileId, displayName: "E2E User" }),
  }).then((r) => r.json());

  const routineId = provisioned.routines?.[0]?.openGymRoutineId;
  if (!routineId) throw new Error("provision did not return a routine");

  const session = await fetch(`${API_BASE}/integrations/lifepilot/session`, {
    method: "POST",
    headers: serviceHeaders(),
    body: JSON.stringify({
      profileId,
      openGymUserId: provisioned.openGymUserId,
      externalSessionId,
      routineId,
    }),
  }).then((r) => r.json());

  return {
    token: session.token,
    openGymUserId: provisioned.openGymUserId,
    profileId,
    externalSessionId,
    routineId,
  };
}

export { API_BASE };