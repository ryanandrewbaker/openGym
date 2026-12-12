// @ts-check
import { expect, test } from "@playwright/test";
import { API_BASE, createWorkoutBridgeToken } from "./helpers/lifepilot-bridge-token.mjs";

const COMPLETION_STUB_BASE = "http://127.0.0.1:3098";

async function meUserId(request, baseURL = "") {
  const me = await request.get(`${baseURL}/api/me`);
  if (!me.ok()) return null;
  const payload = await me.json();
  return payload?.user?.id ?? null;
}

async function fetchLastRelayCompletion(request) {
  const relay = await request.get(`${COMPLETION_STUB_BASE}/last-completion`);
  if (!relay.ok()) return null;
  return relay.json();
}

test.describe("MASIS-309 real API embed verification", () => {
  test("browser token exchange establishes LifePilot context", async ({ page }) => {
    const bridge = await createWorkoutBridgeToken();

    await page.goto(`/?embed=lifepilot&lp_mode=workout&lp_token=${encodeURIComponent(bridge.token)}#/workout`);

    await expect
      .poll(async () =>
        page.evaluate(() => JSON.parse(sessionStorage.getItem("lp_context") || "null")?.externalSessionId),
      )
      .toBe(bridge.externalSessionId);
  });

  test("authenticated API identity via shared browser cookie jar", async ({ page }) => {
    const bridge = await createWorkoutBridgeToken();
    const exchange = await page.request.post("/integrations/lifepilot/exchange-token", {
      data: { token: bridge.token },
    });
    expect(exchange.ok(), await exchange.text()).toBe(true);

    await expect.poll(async () => meUserId(page.request)).toBe(bridge.openGymUserId);
    const cookies = await page.context().cookies();
    expect(cookies.some((cookie) => cookie.name === "gymsid")).toBe(true);
  });

  test("overlapping embed boots in one surface keep the newest cookie identity", async ({ page }) => {
    const first = await createWorkoutBridgeToken({ profileId: "profile-concurrent-a" });
    const second = await createWorkoutBridgeToken({ profileId: "profile-concurrent-b" });

    let releaseFirstExchange;
    await page.route("**/integrations/lifepilot/exchange-token", async (route, request) => {
      const payload = request.postDataJSON();
      if (payload?.token === first.token) {
        await new Promise((resolve) => {
          releaseFirstExchange = resolve;
        });
      }
      await route.continue();
    });

    const firstBoot = page.goto(
      `/?embed=lifepilot&lp_mode=workout&lp_token=${encodeURIComponent(first.token)}#/workout`,
    );
    await expect.poll(() => typeof releaseFirstExchange === "function", {
      message: "first exchange HTTP should start before second boot",
    }).toBe(true);

    const secondBoot = page.goto(
      `/?embed=lifepilot&lp_mode=workout&lp_token=${encodeURIComponent(second.token)}#/workout`,
    );
    await secondBoot;
    releaseFirstExchange();
    await firstBoot;

    await expect.poll(async () => meUserId(page.request)).toBe(second.openGymUserId);
    await expect.poll(async () => meUserId(page.request)).not.toBe(first.openGymUserId);
    await page.unroute("**/integrations/lifepilot/exchange-token");
  });

  test("serial browser exchanges keep the newest cookie identity", async ({ page }) => {
    const first = await createWorkoutBridgeToken({ profileId: "profile-cookie-a" });
    const second = await createWorkoutBridgeToken({ profileId: "profile-cookie-b" });

    const firstExchange = await page.request.post("/integrations/lifepilot/exchange-token", {
      data: { token: first.token },
    });
    const secondExchange = await page.request.post("/integrations/lifepilot/exchange-token", {
      data: { token: second.token },
    });
    expect(firstExchange.ok(), await firstExchange.text()).toBe(true);
    expect(secondExchange.ok(), await secondExchange.text()).toBe(true);

    await expect.poll(async () => meUserId(page.request)).toBe(second.openGymUserId);
    await expect.poll(async () => meUserId(page.request)).not.toBe(first.openGymUserId);
  });

  test("direct API exchange cookie is honored by /api/me", async ({ request }) => {
    const bridge = await createWorkoutBridgeToken({ profileId: "profile-direct-api" });
    const exchange = await request.post(`${API_BASE}/integrations/lifepilot/exchange-token`, {
      data: { token: bridge.token },
    });
    expect(exchange.ok()).toBe(true);

    const me = await request.get(`${API_BASE}/api/me`);
    expect(me.ok()).toBe(true);
    const body = await me.json();
    expect(body.user.id).toBe(bridge.openGymUserId);
  });

  test("newest API request exchange overwrites cookie identity", async ({ request }) => {
    const first = await createWorkoutBridgeToken({ profileId: "profile-api-a" });
    const second = await createWorkoutBridgeToken({ profileId: "profile-api-b" });
    await request.post(`${API_BASE}/integrations/lifepilot/exchange-token`, { data: { token: first.token } });
    await request.post(`${API_BASE}/integrations/lifepilot/exchange-token`, { data: { token: second.token } });
    const me = await request.get(`${API_BASE}/api/me`);
    expect((await me.json()).user.id).toBe(second.openGymUserId);
  });

  test("authenticated workout completion calls LifePilot complete API", async ({ page }) => {
    const bridge = await createWorkoutBridgeToken();
    const completeResponse = page.waitForResponse(
      (response) =>
        response.url().includes("/integrations/lifepilot/complete") &&
        response.request().method() === "POST",
    );

    await page.goto(
      `/?embed=lifepilot&lp_mode=workout&lp_token=${encodeURIComponent(bridge.token)}#/workout`,
    );

    await expect.poll(async () => meUserId(page.request)).toBe(bridge.openGymUserId);

    await expect
      .poll(async () =>
        page.evaluate(() => JSON.parse(sessionStorage.getItem("lp_context") || "null")?.externalSessionId),
      )
      .toBe(bridge.externalSessionId);

    const firstExerciseId = "0025";
    const firstSetToggle = page.getByTestId(`workout-set-toggle-${firstExerciseId}-0`);
    await expect(firstSetToggle).toBeVisible({ timeout: 30_000 });
    await firstSetToggle.click();

    const modalBackdrop = page.locator(".mback");
    if (await modalBackdrop.count()) {
      await modalBackdrop.first().click();
    }

    const restSkip = page.getByRole("button", { name: "Skip" });
    if (await restSkip.isVisible()) {
      await restSkip.click();
    }

    await page.getByTestId("workout-finish-button").click();
    await page.getByRole("button", { name: "Finish workout", exact: true }).click();
    const complete = await completeResponse;
    expect(complete.ok(), await complete.text()).toBe(true);

    const relay = await fetchLastRelayCompletion(page.request);
    expect(relay?.payload?.externalSessionId).toBe(bridge.externalSessionId);
    const relayExercise = relay?.payload?.exercises?.find((row) => row.exerciseId === firstExerciseId);
    expect(relayExercise?.sets?.length).toBeGreaterThan(0);
    expect(relayExercise.sets[0]?.completed).toBe(true);
  });
});