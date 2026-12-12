// @ts-check
import { expect, test } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const handshakeParentHtml = fs.readFileSync(
  path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures", "handshake-parent.html"),
  "utf8",
);

const exchangeBody = (sessionId) => ({
  user: { id: "lp-user", name: "LifePilot User", admin: false },
  context: {
    mode: "workout",
    externalSessionId: sessionId,
    routineId: "routine-1",
    prescription: { prescriptionContractVersion: 3, prescriptionCoverage: "full", exercises: [] },
  },
});

function remoteGymState() {
  return {
    unit: "kg",
    routines: [{ id: "routine-1", name: "Test", ex: ["0334"] }],
    workouts: [],
    exWeights: {},
    active: null,
    _ts: Date.now(),
  };
}

async function mockCoreApi(page) {
  await page.route("**/api/config", async (route) => {
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ allow_guest: true }) });
  });
  await page.route("**/api/data", async (route) => {
    if (route.request().method() === "GET") {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ state: remoteGymState() }),
      });
      return;
    }
    await route.fulfill({ status: 200, contentType: "application/json", body: "{}" });
  });
}

async function mockLifePilotApi(page, sessionId = "session-clean") {
  await mockCoreApi(page);
  await page.route("**/integrations/lifepilot/exchange-token", async (route) => {
    const payload = exchangeBody(sessionId);
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      headers: { "Set-Cookie": "gymsid=test-session; Path=/; HttpOnly" },
      body: JSON.stringify(payload),
    });
  });
  await page.route("**/api/logout", async (route) => {
    await route.fulfill({ status: 200, contentType: "application/json", body: "{}" });
  });
  await page.route("**/api/me", async (route) => {
    await route.fulfill({ status: 401, contentType: "application/json", body: JSON.stringify({ error: "unauthorized" }) });
  });
  await page.route("**/integrations/lifepilot/complete", async (route) => {
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true }) });
  });
}

test.describe("MASIS-309 mocked frontend integration (Playwright)", () => {
  test("clean browser: token exchange establishes context and session cookie path", async ({ page, context }) => {
    await context.clearCookies();
    await mockLifePilotApi(page, "session-clean");
    await page.goto("/?embed=lifepilot&lp_mode=workout&lp_token=bridge-clean#/workout");
    await expect
      .poll(async () => page.evaluate(() => sessionStorage.getItem("lp_context")))
      .toContain("session-clean");
    await expect.poll(async () => page.evaluate(() => document.documentElement.dataset.embed)).toBe("lifepilot");
  });

  test("mismatched cookie: new exchange replaces stored LifePilot context", async ({ page, context }) => {
    await context.addCookies([{ name: "gymsid", value: "stale-cookie", url: "http://127.0.0.1:4173" }]);
    await page.addInitScript(() => {
      sessionStorage.setItem(
        "lp_context",
        JSON.stringify({ mode: "workout", externalSessionId: "stale-session", routineId: "old-routine" }),
      );
      sessionStorage.setItem("lp_embed_request", "1");
    });
    await mockLifePilotApi(page, "session-fresh");
    await page.goto("/?embed=lifepilot&lp_mode=workout&lp_token=bridge-fresh#/workout");
    await expect
      .poll(async () => page.evaluate(() => JSON.parse(sessionStorage.getItem("lp_context") || "{}").externalSessionId))
      .toBe("session-fresh");
  });

  test("standalone visit does not keep stale embedded workout routing artifacts", async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.clear();
      sessionStorage.clear();
      sessionStorage.setItem(
        "lp_context",
        JSON.stringify({ mode: "workout", externalSessionId: "stale-session", routineId: "routine-1" }),
      );
      sessionStorage.setItem("lp_embed_request", "1");
    });
    await mockCoreApi(page);
    await page.route("**/api/me", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ id: "standalone", name: "Standalone", admin: false }),
      });
    });
    await page.goto("/#/home");
    await expect.poll(async () => page.evaluate(() => sessionStorage.getItem("lp_context"))).toBeNull();
    await expect(page).toHaveURL(/#\/home/);
  });

  test("refresh keeps an authenticated embed session context", async ({ page }) => {
    await mockLifePilotApi(page, "session-refresh");
    await page.goto("/?embed=lifepilot&lp_token=bridge-refresh#/workout");
    await expect
      .poll(async () => page.evaluate(() => sessionStorage.getItem("lp_context")))
      .toContain("session-refresh");
    await page.reload();
    await expect
      .poll(async () => page.evaluate(() => sessionStorage.getItem("lp_context")))
      .toContain("session-refresh");
  });

  test("cross-device resume replaces prior external session id", async ({ page }) => {
    await mockLifePilotApi(page, "device-a");
    await page.goto("/?embed=lifepilot&lp_token=bridge-a#/workout");
    await expect
      .poll(async () => page.evaluate(() => JSON.parse(sessionStorage.getItem("lp_context") || "{}").externalSessionId))
      .toBe("device-a");

    await page.unroute("**/integrations/lifepilot/exchange-token");
    await mockLifePilotApi(page, "device-b");
    await page.goto("/?embed=lifepilot&externalSessionId=device-b&lp_token=bridge-b#/workout");
    await expect
      .poll(async () => page.evaluate(() => JSON.parse(sessionStorage.getItem("lp_context") || "{}").externalSessionId))
      .toBe("device-b");
  });

  test("delayed iframe parent credentials still authenticate", async ({ page }) => {
    const handshakeId = "hs-delayed";
    const parentOrigin = "http://127.0.0.1:4173";
    const childSearch =
      `?embed=lifepilot&lp_mode=workout&lp_handshake=${handshakeId}` +
      `&lp_parent=${encodeURIComponent(parentOrigin)}#/workout`;
    const childUrl = `${parentOrigin}/${childSearch}`;
    const parentUrl =
      `/playwright-handshake-parent?handshake=${handshakeId}&token=bridge-delayed&delay=500&child=${encodeURIComponent(childUrl)}`;

    await page.route("**/playwright-handshake-parent**", async (route) => {
      await route.fulfill({ contentType: "text/html", body: handshakeParentHtml });
    });
    await mockLifePilotApi(page, "session-delayed");
    await page.goto(parentUrl);
    await expect
      .poll(async () =>
        page.frameLocator("#child").locator("body").evaluate(() => sessionStorage.getItem("lp_context")),
      )
      .toContain("session-delayed");
  });

  test("native bridge bootstraps without network exchange", async ({ page }) => {
    await page.addInitScript(() => {
      window.__LIFEPILOT_EMBED__ = {
        user: { id: "native-user", name: "Native", admin: false },
        context: {
          mode: "workout",
          externalSessionId: "native-session",
          routineId: "routine-1",
        },
      };
    });
    await page.route("**/integrations/lifepilot/exchange-token", async (route) => {
      await route.fulfill({ status: 500, body: "should not be called" });
    });
    await page.goto("/?embed=lifepilot&lp_mode=workout#/workout");
    await expect
      .poll(async () => page.evaluate(() => JSON.parse(sessionStorage.getItem("lp_context") || "{}").externalSessionId))
      .toBe("native-session");
  });

  test("workout persistence: active workout binds to external session after embed boot", async ({ page }) => {
    await mockCoreApi(page);
    await page.route("**/api/me", async (route) => {
      await route.fulfill({ status: 401, contentType: "application/json", body: JSON.stringify({ error: "unauthorized" }) });
    });
    let completeCalls = 0;
    await page.route("**/api/activity", async (route) => {
      await route.fulfill({ status: 200, contentType: "application/json", body: "{}" });
    });
    await page.route("**/integrations/lifepilot/complete", async (route) => {
      completeCalls += 1;
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true }) });
    });
    await page.route("**/integrations/lifepilot/exchange-token", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          user: { id: "lp-user", name: "LifePilot User", admin: false },
          context: {
            mode: "workout",
            externalSessionId: "session-persist",
            routineId: "routine-1",
            prescription: {
              prescriptionContractVersion: 3,
              prescriptionCoverage: "full",
              exercises: [
                {
                  routineSlotId: "slot-0",
                  exerciseId: "0334",
                  sets: 1,
                  repsMin: 8,
                  repsMax: 8,
                  loadKg: 20,
                  plannedSlots: [
                    {
                      prescriptionPlannedSlotId: "work-0",
                      type: "working",
                      typeOrdinal: 1,
                      executionOrder: 1,
                      loadKg: 20,
                      reps: 8,
                      loadSemantics: null,
                    },
                  ],
                },
              ],
            },
          },
        }),
      });
    });
    await page.goto("/?embed=lifepilot&lp_token=bridge-persist#/workout");

    await expect
      .poll(async () =>
        page.evaluate(() => {
          const durable = localStorage.getItem("gym_active_session_v1");
          if (durable) {
            try {
              return JSON.parse(durable).id || null;
            } catch {
              return null;
            }
          }
          const raw = localStorage.getItem("gym_state_v1");
          if (!raw) return null;
          return JSON.parse(raw).active?.id || null;
        }),
      )
      .toBe("session-persist");

    const firstSetToggle = page.getByTestId("workout-set-toggle-0334-0");
    await expect(firstSetToggle).toBeVisible();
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
    const finishConfirm = page.getByRole("button", { name: "Finish workout", exact: true });
    if (await finishConfirm.isVisible()) {
      await finishConfirm.click();
    }
    await expect.poll(async () => completeCalls).toBeGreaterThan(0);
  });
});