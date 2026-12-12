import { embeddedWorkoutStartAction } from "./lifepilot-embed-workout.js";
import {
  clearStandaloneLifePilotArtifacts,
  ensureLifePilotEmbedAuthenticated,
  exchangeLifePilotTokenIfPresent,
  getLpContext,
  requiresLifePilotEmbedAuthentication,
} from "./lifepilot.js";

export async function applyEmbeddedWorkoutStart({
  beginWorkout,
  emitBeginWorkoutBridge,
  getActive,
  todayISO,
  toast,
  t,
}) {
  const ctx = getLpContext();
  const active = getActive();
  const action = embeddedWorkoutStartAction(ctx, active, todayISO());
  if (action === "begin") {
    if (!ctx?.routineId) {
      toast(t("Could not start workout — session is incomplete."));
      return { action: "begin_incomplete" };
    }
    const started = beginWorkout(ctx.routineId, ctx.bodyweightKg ?? null, {
      sessionId: ctx.externalSessionId,
      prescription: ctx.prescription,
    });
    if (started === false) {
      toast(t("Could not start workout — prescription is invalid."));
      return { action: "begin_invalid" };
    }
    return { action: "begin" };
  }
  if (action === "notify") {
    emitBeginWorkoutBridge(active);
    return { action: "notify" };
  }
  return { action: "none" };
}

export async function runLifePilotAppBoot({
  boot,
  beginWorkout,
  emitBeginWorkoutBridge,
  getActive,
  todayISO,
  toast,
  t,
  onEmbedAuthFailed,
}) {
  const embedAuthRequired = requiresLifePilotEmbedAuthentication();
  if (!embedAuthRequired) {
    clearStandaloneLifePilotArtifacts();
    await exchangeLifePilotTokenIfPresent();
  } else {
    const authed = await ensureLifePilotEmbedAuthenticated();
    if (!authed) {
      onEmbedAuthFailed();
      return { status: "embed_auth_failed" };
    }
  }

  await boot();

  if (embedAuthRequired && !getLpContext()) {
    onEmbedAuthFailed();
    return { status: "embed_context_missing" };
  }

  if (!embedAuthRequired) {
    return { status: "standalone_ready" };
  }

  const workout = await applyEmbeddedWorkoutStart({
    beginWorkout,
    emitBeginWorkoutBridge,
    getActive,
    todayISO,
    toast,
    t,
  });
  return { status: "embed_ready", workout };
}