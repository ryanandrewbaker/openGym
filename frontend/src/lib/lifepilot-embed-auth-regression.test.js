import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetEmbedAuthLifecycleForTests } from "./lifepilot-embed-auth-lifecycle.js";
import { LP_EMBED_AUTHENTICATED, LP_EMBED_CREDENTIALS } from "./lifepilot-parent-message.js";

const memory = new Map();
const apiMock = vi.fn();

function memoryStorage() {
  return {
    getItem: (key) => (memory.has(key) ? memory.get(key) : null),
    setItem: (key, value) => memory.set(key, String(value)),
    removeItem: (key) => memory.delete(key),
    clear: () => memory.clear(),
  };
}

const store = {
  user: null,
  setUser(user) {
    this.user = user;
  },
  update(fn) {
    fn({ gifSize: "medium" });
  },
};

vi.mock("./api.js", () => ({
  api: (...args) => apiMock(...args),
}));

vi.mock("../store/useStore.js", () => ({
  useStore: { getState: () => store, setState: vi.fn() },
}));

vi.mock("../store/useUI.js", () => ({
  useUI: { getState: () => ({ closeAll() {}, toast() {} }) },
}));

let lifepilot;

function installBrowser(search = "") {
  memory.clear();
  store.user = { id: "standalone-user", name: "Standalone" };
  const storage = memoryStorage();
  const parentWindow = { postMessage: vi.fn() };
  const window = {
    location: {
      search,
      href: `https://opengym.test/${search}`,
      origin: "https://opengym.test",
    },
    sessionStorage: storage,
    parent: parentWindow,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    history: { replaceState() {} },
    __on_message: null,
  };
  const listeners = new Map();
  window.addEventListener = (type, handler) => {
    listeners.set(type, handler);
    if (type === "message") window.__on_message = handler;
  };
  window.removeEventListener = (type) => {
    listeners.delete(type);
    if (type === "message") window.__on_message = null;
  };
  const document = {
    documentElement: { dataset: {}, classList: { add() {}, remove() {} } },
    body: { classList: { add() {}, remove() {} } },
    querySelector: () => null,
  };
  delete window.__LIFEPILOT_EMBED__;
  vi.stubGlobal("window", window);
  vi.stubGlobal("document", document);
  vi.stubGlobal("sessionStorage", storage);
}

async function drainUntil(predicate, label = "condition") {
  for (let step = 0; step < 80; step += 1) {
    if (predicate()) return;
    await Promise.resolve();
  }
  throw new Error(`timed out waiting for ${label}`);
}

async function loadLifepilot() {
  vi.resetModules();
  lifepilot = await import("./lifepilot.js");
  lifepilot.resetLifePilotEmbedAuthControllersForTests();
}

describe("MASIS-309 embed auth production regressions", () => {
  beforeEach(() => {
    apiMock.mockReset();
  });

  afterEach(() => {
    resetEmbedAuthLifecycleForTests();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    memory.clear();
  });

  it("parent timeout while exchange HTTP is held cannot authenticate or ack", async () => {
    const parentOrigin = "https://lifepilot.mrbakes.au";
    installBrowser(
      `?embed=lifepilot&lp_handshake=hs-timeout-late&lp_parent=${encodeURIComponent(parentOrigin)}`,
    );

    let releaseExchange;
    apiMock.mockImplementation((path) => {
      if (path === "/integrations/lifepilot/exchange-token") {
        return new Promise((resolve) => {
          releaseExchange = () =>
            resolve({
              user: { id: "late-user", name: "Late" },
              context: { mode: "workout", externalSessionId: "late-session" },
            });
        });
      }
      return Promise.resolve({});
    });

    await loadLifepilot();
    const handshake = lifepilot.exchangeParentDeliveredEmbedToken(50);

    await drainUntil(() => typeof window.__on_message === "function", "parent listener");
    void window.__on_message({
      origin: parentOrigin,
      source: window.parent,
      data: {
        type: LP_EMBED_CREDENTIALS,
        handshakeId: "hs-timeout-late",
        embedToken: "token-late",
        tokenExpiresAt: Date.now() + 60_000,
      },
    });

    await drainUntil(() => typeof releaseExchange === "function", "exchange HTTP started");
    await new Promise((resolve) => {
      setTimeout(resolve, 60);
    });
    releaseExchange();
    const result = await handshake;

    expect(result).toBe(false);
    expect(store.user).toEqual({ id: "standalone-user", name: "Standalone" });
    expect(sessionStorage.getItem("lp_context")).toBeNull();
    const acks = window.parent.postMessage.mock.calls.filter(
      ([payload]) => payload?.type === LP_EMBED_AUTHENTICATED,
    );
    expect(acks).toHaveLength(0);
  });

  it("late failure logout cannot clear newer authentication or API cookie identity", async () => {
    installBrowser("?embed=lifepilot");
    sessionStorage.setItem("lp_token_stash", "older-token");

    let releaseLogout;
    let cookieUserId = "standalone-user";

    apiMock.mockImplementation((path, opts) => {
      if (path === "/integrations/lifepilot/exchange-token") {
        const token = JSON.parse(opts.body).token;
        if (token === "older-token") {
          return Promise.resolve({ error: "invalid" }).then(() => {
            throw Object.assign(new Error("invalid"), { status: 401 });
          });
        }
        cookieUserId = "user-newer";
        return Promise.resolve({
          user: { id: "user-newer", name: "Newer" },
          context: { mode: "workout", externalSessionId: "newer-session" },
        });
      }
      if (path === "/api/logout") {
        return new Promise((resolve) => {
          releaseLogout = () => {
            if (opts?.signal?.aborted) {
              resolve({ ok: true });
              return;
            }
            cookieUserId = null;
            resolve({ ok: true });
          };
        });
      }
      if (path === "/api/me") {
        if (!cookieUserId) return Promise.resolve({ error: "unauthorized" }).then(() => {
          throw Object.assign(new Error("unauthorized"), { status: 401 });
        });
        return Promise.resolve({ user: { id: cookieUserId, name: cookieUserId } });
      }
      return Promise.resolve({});
    });

    await loadLifepilot();

    const olderAttempt = lifepilot.ensureLifePilotEmbedAuthenticated();
    await drainUntil(() => typeof releaseLogout === "function", "failure logout started");

    sessionStorage.setItem("lp_token_stash", "newer-token");
    const newerAttempt = lifepilot.ensureLifePilotEmbedAuthenticated();
    await newerAttempt;

    releaseLogout();
    await olderAttempt;

    expect(store.user.id).toBe("user-newer");
    expect(JSON.parse(sessionStorage.getItem("lp_context")).externalSessionId).toBe("newer-session");
    expect(cookieUserId).toBe("user-newer");
    const identity = await apiMock.getMockImplementation()("/api/me");
    expect(identity.user.id).toBe("user-newer");
  });

  it("only one cookie-setting exchange HTTP operation runs at a time", async () => {
    installBrowser("?embed=lifepilot");
    let releaseFirst;
    let inFlight = 0;
    let maxInFlight = 0;

    apiMock.mockImplementation((path, opts) => {
      if (path !== "/integrations/lifepilot/exchange-token") return Promise.resolve({});
      const token = JSON.parse(opts.body).token;
      return new Promise((resolve) => {
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        const finish = (body) => {
          inFlight -= 1;
          resolve(body);
        };
        if (token === "first") {
          releaseFirst = () =>
            finish({
              user: { id: "user-first", name: "first" },
              context: { mode: "workout", externalSessionId: "first" },
            });
          return;
        }
        finish({
          user: { id: "user-second", name: "second" },
          context: { mode: "workout", externalSessionId: "second" },
        });
      });
    });

    await loadLifepilot();

    const first = lifepilot.exchangeLifePilotBridgeToken("first");
    await drainUntil(() => inFlight === 1, "first exchange HTTP in flight");
    const exchangeCalls = () =>
      apiMock.mock.calls.filter(([path]) => path === "/integrations/lifepilot/exchange-token").length;

    const second = lifepilot.exchangeLifePilotBridgeToken("second");
    await drainUntil(() => typeof releaseFirst === "function", "first exchange gate");
    await Promise.resolve();
    await Promise.resolve();
    expect(inFlight).toBe(1);
    expect(maxInFlight).toBe(1);
    expect(exchangeCalls()).toBe(1);

    releaseFirst();
    await first;
    await drainUntil(() => exchangeCalls() >= 2, "second HTTP after first completes");
    await second;

    expect(store.user.id).toBe("user-second");
    expect(maxInFlight).toBe(1);
  });

  it("failure logout in flight cannot undo a completing exchange cookie commit", async () => {
    installBrowser("?embed=lifepilot");
    sessionStorage.setItem("lp_token_stash", "older-token");

    let releaseLogout;
    let releaseExchange;
    let cookieUserId = "standalone-user";

    apiMock.mockImplementation((path, opts) => {
      if (path === "/integrations/lifepilot/exchange-token") {
        const token = JSON.parse(opts.body).token;
        if (token === "older-token") {
          return Promise.reject(Object.assign(new Error("invalid"), { status: 401 }));
        }
        return new Promise((resolve) => {
          releaseExchange = () => {
            cookieUserId = "user-newer";
            resolve({
              user: { id: "user-newer", name: "Newer" },
              context: { mode: "workout", externalSessionId: "newer-session" },
            });
          };
        });
      }
      if (path === "/api/logout") {
        return new Promise((resolve) => {
          releaseLogout = () => {
            if (opts?.signal?.aborted) {
              resolve({ ok: true });
              return;
            }
            cookieUserId = null;
            resolve({ ok: true });
          };
        });
      }
      if (path === "/api/me") {
        if (!cookieUserId) {
          return Promise.reject(Object.assign(new Error("unauthorized"), { status: 401 }));
        }
        return Promise.resolve({ user: { id: cookieUserId, name: cookieUserId } });
      }
      return Promise.resolve({});
    });

    await loadLifepilot();

    const olderAttempt = lifepilot.ensureLifePilotEmbedAuthenticated();
    await drainUntil(() => typeof releaseLogout === "function", "failure logout started");

    sessionStorage.setItem("lp_token_stash", "newer-token");
    const newerAttempt = lifepilot.exchangeLifePilotBridgeToken("newer-token");
    await drainUntil(() => typeof releaseExchange === "function", "exchange HTTP started");

    releaseExchange();
    await newerAttempt;

    releaseLogout();
    await olderAttempt;

    expect(store.user.id).toBe("user-newer");
    expect(JSON.parse(sessionStorage.getItem("lp_context")).externalSessionId).toBe("newer-session");
    expect(cookieUserId).toBe("user-newer");
  });
});