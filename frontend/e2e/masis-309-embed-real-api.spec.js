// @ts-check
import { expect, test } from "@playwright/test";
import { API_BASE, createWorkoutBridgeToken } from "./helpers/lifepilot-bridge-token.mjs";

async function meUserId(request, baseURL = "") {
  const me = await request.get(`${baseURL}/api/me`);
  if (!me.ok()) return null;
  const payload = await me.json();
  return payload?.user?.id ?? null;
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
  });
});