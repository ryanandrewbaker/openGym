import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LP_EMBED_CREDENTIALS } from "./lifepilot-parent-message.js";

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
  update() {},
};

vi.mock("./api.js", () => ({
  api: (...args) => apiMock(...args),
}));

vi.mock("../store/useStore.js", () => ({
  useStore: {
    getState: () => store,
    setState: vi.fn(),
  },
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
  const listeners = new Map();
  const window = {
    location: {
      search,
      href: `https://opengym.test/${search}`,
      origin: "https://opengym.test",
    },
    sessionStorage: storage,
    parent: parentWindow,
    addEventListener(type, handler) {
      listeners.set(type, handler);
    },
    removeEventListener(type) {
      listeners.delete(type);
    },
    postMessage: vi.fn(),
    history: { replaceState() {} },
    __on_message: null,
  };
  window.addEventListener = (type, handler) => {
    listeners.set(type, handler);
    window.__on_message = handler;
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

async function loadLifepilot() {
  vi.resetModules();
  lifepilot = await import("./lifepilot.js");
  lifepilot.resetLifePilotEmbedAuthControllersForTests();
}

describe("LifePilot embed authentication hardening", () => {
  beforeEach(() => {
    apiMock.mockReset();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    memory.clear();
  });

  it("does not logout standalone sessions when no LifePilot credentials are present", async () => {
    installBrowser("");
    sessionStorage.setItem(
      "lp_context",
      JSON.stringify({ mode: "workout", externalSessionId: "old-session" }),
    );
    await loadLifepilot();

    const ok = await lifepilot.ensureLifePilotEmbedAuthenticated();

    expect(ok).toBe(true);
    expect(apiMock).not.toHaveBeenCalledWith("/api/logout", expect.anything());
    expect(store.user).toEqual({ id: "standalone-user", name: "Standalone" });
  });

  it("does not logout when a stale exchange completes after a newer success", async () => {
    installBrowser("?embed=lifepilot");
    const exchanges = {};
    apiMock.mockImplementation((path, opts) => {
      if (path !== "/integrations/lifepilot/exchange-token") return Promise.resolve({});
      const token = JSON.parse(opts.body).token;
      return new Promise((resolve) => {
        exchanges[token] = () => resolve({
          user: { id: `user-${token}`, name: token },
          context: { mode: "workout", externalSessionId: token },
        });
      });
    });
    await loadLifepilot();

    const slower = lifepilot.exchangeLifePilotBridgeToken("older");
    const newer = lifepilot.exchangeLifePilotBridgeToken("newer");
    exchanges.newer();
    await newer;
    exchanges.older();
    await slower;

    expect(store.user.id).toBe("user-newer");
    expect(apiMock.mock.calls.filter(([path]) => path === "/api/logout")).toHaveLength(0);
  });

  it("may logout when a stale exchange completes before any newer success", async () => {
    installBrowser("?embed=lifepilot");
    const exchanges = {};
    apiMock.mockImplementation((path, opts) => {
      if (path === "/api/logout") return Promise.resolve({});
      if (path !== "/integrations/lifepilot/exchange-token") return Promise.resolve({});
      const token = JSON.parse(opts.body).token;
      return new Promise((resolve) => {
        exchanges[token] = () => resolve({
          user: { id: `user-${token}`, name: token },
          context: { mode: "workout", externalSessionId: token },
        });
      });
    });
    await loadLifepilot();

    const older = lifepilot.exchangeLifePilotBridgeToken("older");
    const newer = lifepilot.exchangeLifePilotBridgeToken("newer");
    exchanges.older();
    await older;
    exchanges.newer();
    await newer;

    expect(store.user.id).toBe("user-newer");
    expect(apiMock.mock.calls.some(([path]) => path === "/api/logout")).toBe(true);
  });

  it("discards a delayed token exchange after cancellation", async () => {
    installBrowser("?embed=lifepilot&lp_token=bridge-token");
    let resolveExchange;
    apiMock.mockImplementation((path) => {
      if (path === "/integrations/lifepilot/exchange-token") {
        return new Promise((resolve) => {
          resolveExchange = () => resolve({
            user: { id: "late-user", name: "Late" },
            context: { mode: "workout", externalSessionId: "late" },
          });
        });
      }
      if (path === "/api/logout") return Promise.resolve({});
      return Promise.resolve({});
    });
    await loadLifepilot();

    const inFlight = lifepilot.exchangeLifePilotTokenIfPresent();
    lifepilot.cancelBrowserTokenExchange();
    resolveExchange();
    const authed = await inFlight;

    expect(authed).toBe(false);
    expect(store.user).toEqual({ id: "standalone-user", name: "Standalone" });
    expect(apiMock).toHaveBeenCalledWith("/api/logout", expect.anything());
  });

  it("clears stale context when a new handshake delivers credentials", async () => {
    const parentOrigin = "https://lifepilot.mrbakes.au";
    installBrowser(
      `?embed=lifepilot&lp_mode=workout&lp_handshake=hs-1&lp_parent=${encodeURIComponent(parentOrigin)}`,
    );
    sessionStorage.setItem(
      "lp_context",
      JSON.stringify({ mode: "workout", externalSessionId: "stale-session", routineId: "r-old" }),
    );
    apiMock.mockImplementation((path) => {
      if (path === "/integrations/lifepilot/exchange-token") {
        return Promise.resolve({
          user: { id: "fresh-user", name: "Fresh" },
          context: { mode: "workout", externalSessionId: "fresh-session", routineId: "r-new" },
        });
      }
      if (path === "/api/logout") return Promise.resolve({});
      return Promise.resolve({});
    });
    await loadLifepilot();

    const exchangePromise = lifepilot.exchangeLifePilotTokenIfPresent();
    const onMessage = window.__on_message;
    expect(onMessage).toBeTypeOf("function");
    await onMessage({
      origin: parentOrigin,
      source: window.parent,
      data: {
        type: LP_EMBED_CREDENTIALS,
        handshakeId: "hs-1",
        embedToken: "fresh-token",
        tokenExpiresAt: Date.now() + 60_000,
      },
    });
    const authed = await exchangePromise;

    expect(authed).toBe(true);
    expect(JSON.parse(sessionStorage.getItem("lp_context")).externalSessionId).toBe("fresh-session");
    expect(store.user.id).toBe("fresh-user");
  });

  it("prefers native bridge payload over stale stored context", async () => {
    installBrowser("?embed=lifepilot");
    sessionStorage.setItem(
      "lp_context",
      JSON.stringify({ mode: "workout", externalSessionId: "stale-session" }),
    );
    window.__LIFEPILOT_EMBED__ = {
      user: { id: "native-user", name: "Native" },
      context: { mode: "workout", externalSessionId: "native-session", routineId: "r-native" },
    };
    await loadLifepilot();

    const authed = await lifepilot.ensureLifePilotEmbedAuthenticated();

    expect(authed).toBe(true);
    expect(apiMock).not.toHaveBeenCalledWith("/integrations/lifepilot/exchange-token", expect.anything());
    expect(JSON.parse(sessionStorage.getItem("lp_context")).externalSessionId).toBe("native-session");
    expect(store.user.id).toBe("native-user");
  });

  it("settles parent handshake on timeout and removes credential listeners", async () => {
    vi.useFakeTimers();
    const parentOrigin = "https://lifepilot.mrbakes.au";
    installBrowser(
      `?embed=lifepilot&lp_handshake=hs-timeout&lp_parent=${encodeURIComponent(parentOrigin)}`,
    );
    apiMock.mockResolvedValue({
      user: { id: "too-late", name: "Too Late" },
      context: { mode: "workout", externalSessionId: "too-late" },
    });
    await loadLifepilot();

    const exchangePromise = lifepilot.exchangeParentDeliveredEmbedToken(50);
    await vi.advanceTimersByTimeAsync(60);
    const timedOut = await exchangePromise;

    expect(timedOut).toBe(false);
    expect(window.__on_message).toBeNull();
    expect(store.user).toEqual({ id: "standalone-user", name: "Standalone" });
    expect(apiMock).not.toHaveBeenCalled();
    vi.useRealTimers();
  });

  it("clears stored context when URL externalSessionId does not match", async () => {
    installBrowser("?embed=lifepilot&externalSessionId=new-session");
    sessionStorage.setItem(
      "lp_context",
      JSON.stringify({ mode: "workout", externalSessionId: "old-session" }),
    );
    apiMock.mockResolvedValue({});
    await loadLifepilot();

    expect(lifepilot.storedLifePilotContextMismatch()).toBe(true);
    const ok = await lifepilot.ensureLifePilotEmbedAuthenticated();

    expect(ok).toBe(false);
    expect(sessionStorage.getItem("lp_context")).toBeNull();
  });
});