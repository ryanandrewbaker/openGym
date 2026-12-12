import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LP_EMBED_CREDENTIALS } from "./lifepilot-parent-message.js";
import { resetEmbedAuthLifecycleForTests } from "./lifepilot-embed-auth-lifecycle.js";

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

function abortableExchangePromise(opts, settle) {
  if (opts?.signal?.aborted) {
    return Promise.reject(new DOMException("Aborted", "AbortError"));
  }
  return new Promise((resolve, reject) => {
    opts?.signal?.addEventListener(
      "abort",
      () => reject(new DOMException("Aborted", "AbortError")),
      { once: true },
    );
    settle(resolve);
  });
}

async function loadLifepilot() {
  vi.resetModules();
  lifepilot = await import("./lifepilot.js");
  lifepilot.resetLifePilotEmbedAuthControllersForTests();
}

async function drainUntil(predicate, label = "condition") {
  for (let step = 0; step < 50; step += 1) {
    if (predicate()) return;
    await Promise.resolve();
  }
  throw new Error(`timed out waiting for ${label}`);
}

describe("LifePilot embed authentication hardening", () => {
  beforeEach(() => {
    resetEmbedAuthLifecycleForTests();
    apiMock.mockReset();
  });

  afterEach(() => {
    resetEmbedAuthLifecycleForTests();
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
    apiMock.mockImplementation((path, opts) => {
      if (path !== "/integrations/lifepilot/exchange-token") return Promise.resolve({});
      const token = JSON.parse(opts.body).token;
      if (token === "newer") {
        return Promise.resolve({
          user: { id: "user-newer", name: "newer" },
          context: { mode: "workout", externalSessionId: "newer" },
        });
      }
      return abortableExchangePromise(opts, () => {});
    });
    await loadLifepilot();

    const slower = lifepilot.exchangeLifePilotBridgeToken("older");
    await Promise.resolve();
    const newer = lifepilot.exchangeLifePilotBridgeToken("newer");
    const slowerResult = await slower;
    await newer;

    expect(slowerResult).toBe(false);
    expect(store.user.id).toBe("user-newer");
    expect(apiMock.mock.calls.filter(([path]) => path === "/api/logout")).toHaveLength(0);
  });

  it("serial successful exchanges finish with the newest user without logout", async () => {
    installBrowser("?embed=lifepilot");
    const exchanges = {};
    apiMock.mockImplementation((path, opts) => {
      if (path !== "/integrations/lifepilot/exchange-token") return Promise.resolve({});
      const token = JSON.parse(opts.body).token;
      return abortableExchangePromise(opts, (resolve) => {
        exchanges[token] = () => resolve({
          user: { id: `user-${token}`, name: token },
          context: { mode: "workout", externalSessionId: token },
        });
      });
    });
    await loadLifepilot();

    const older = lifepilot.exchangeLifePilotBridgeToken("older");
    await drainUntil(() => typeof exchanges.older === "function", "older exchange gate");
    exchanges.older();
    await older;
    const newer = lifepilot.exchangeLifePilotBridgeToken("newer");
    await drainUntil(() => typeof exchanges.newer === "function", "newer exchange gate");
    exchanges.newer();
    await newer;

    expect(store.user.id).toBe("user-newer");
    expect(apiMock.mock.calls.filter(([path]) => path === "/api/logout")).toHaveLength(0);
  });

  it("aborts the in-flight exchange request when a newer exchange starts", async () => {
    installBrowser("?embed=lifepilot");
    const signals = [];
    let calls = 0;
    apiMock.mockImplementation((path, opts) => {
      if (path === "/integrations/lifepilot/exchange-token") {
        signals.push(opts.signal);
        calls += 1;
        if (calls === 1) return abortableExchangePromise(opts, () => {});
        return Promise.resolve({
          user: { id: "newer-user", name: "newer" },
          context: { mode: "workout", externalSessionId: "newer" },
        });
      }
      return Promise.resolve({});
    });
    await loadLifepilot();

    void lifepilot.exchangeLifePilotBridgeToken("older");
    await drainUntil(() => signals.length === 1, "older exchange abort signal");
    await lifepilot.exchangeLifePilotBridgeToken("newer");

    expect(signals).toHaveLength(2);
    expect(signals[0].aborted).toBe(true);
    expect(signals[1].aborted).toBe(false);
  });

  it("discards a delayed token exchange after cancellation", async () => {
    installBrowser("?embed=lifepilot");
    let resolveExchange;
    apiMock.mockImplementation((path, opts) => {
      if (path === "/integrations/lifepilot/exchange-token") {
        return abortableExchangePromise(opts, (resolve) => {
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

    const inFlight = lifepilot.exchangeLifePilotBridgeToken("delayed-token");
    await drainUntil(() => typeof resolveExchange === "function", "delayed exchange gate");
    lifepilot.cancelBrowserTokenExchange();
    resolveExchange();
    const authed = await inFlight;

    expect(authed).toBe(false);
    expect(store.user).toEqual({ id: "standalone-user", name: "Standalone" });
    expect(apiMock).not.toHaveBeenCalledWith("/api/logout", expect.anything());
  });

  it("late HTTP body from superseded exchange reverts cookie without committing user", async () => {
    installBrowser("?embed=lifepilot");
    const gates = {};
    apiMock.mockImplementation((path, opts) => {
      if (path !== "/integrations/lifepilot/exchange-token") return Promise.resolve({});
      const token = JSON.parse(opts.body).token;
      return new Promise((resolve) => {
        gates[token] = () =>
          resolve({
            user: { id: `user-${token}`, name: token },
            context: { mode: "workout", externalSessionId: token },
          });
      });
    });
    await loadLifepilot();

    const slower = lifepilot.exchangeLifePilotBridgeToken("late");
    await drainUntil(() => typeof gates.late === "function", "late exchange gate");
    const fasterPromise = lifepilot.exchangeLifePilotBridgeToken("winner");
    gates.late();
    const slowerResult = await slower;
    await drainUntil(() => typeof gates.winner === "function", "winner exchange gate");
    gates.winner();
    await fasterPromise;

    expect(slowerResult).toBe(false);
    expect(store.user.id).toBe("user-winner");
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

  it("supersedes an in-flight parent handshake and settles the old promise", async () => {
    const parentOrigin = "https://lifepilot.mrbakes.au";
    installBrowser(
      `?embed=lifepilot&lp_handshake=hs-supersede&lp_parent=${encodeURIComponent(parentOrigin)}`,
    );
    apiMock.mockResolvedValue({});
    await loadLifepilot();

    const first = lifepilot.exchangeParentDeliveredEmbedToken(30_000);
    await Promise.resolve();
    lifepilot.cancelParentEmbedExchange();
    const firstResult = await first;

    expect(firstResult).toBe(false);
    expect(window.__on_message).toBeNull();

    const second = lifepilot.exchangeParentDeliveredEmbedToken(30_000);
    await Promise.resolve();
    expect(window.__on_message).toBeTypeOf("function");
    lifepilot.cancelParentEmbedExchange();
    await expect(second).resolves.toBe(false);
    expect(window.__on_message).toBeNull();
  });

  it("older ensureLifePilotEmbedAuthenticated failure does not clear newer pending auth", async () => {
    installBrowser("?embed=lifepilot");
    sessionStorage.setItem("lp_token_stash", "older-token");
    apiMock.mockImplementation((path, opts) => {
      if (path === "/integrations/lifepilot/exchange-token") {
        const token = JSON.parse(opts.body).token;
        if (token === "older-token") {
          return abortableExchangePromise(opts, () => {});
        }
        return Promise.resolve({
          user: { id: "user-newer", name: "Newer" },
          context: { mode: "workout", externalSessionId: "newer-session" },
        });
      }
      if (path === "/api/logout") return Promise.resolve({});
      return Promise.resolve({});
    });
    await loadLifepilot();

    const olderAttempt = lifepilot.ensureLifePilotEmbedAuthenticated();
    await Promise.resolve();
    sessionStorage.setItem("lp_token_stash", "newer-token");
    const newerAttempt = lifepilot.ensureLifePilotEmbedAuthenticated();
    await newerAttempt;
    await olderAttempt;

    expect(store.user.id).toBe("user-newer");
    expect(JSON.parse(sessionStorage.getItem("lp_context")).externalSessionId).toBe("newer-session");
    expect(apiMock.mock.calls.filter(([path]) => path === "/api/logout")).toHaveLength(0);
  });

  it("older ensureLifePilotEmbedAuthenticated failure does not clear newer success", async () => {
    installBrowser("?embed=lifepilot");
    sessionStorage.setItem("lp_token_stash", "older-token");
    let releaseOlder;
    apiMock.mockImplementation((path, opts) => {
      if (path === "/integrations/lifepilot/exchange-token") {
        const token = JSON.parse(opts.body).token;
        if (token === "older-token") {
          return abortableExchangePromise(opts, (resolve) => {
            releaseOlder = () => resolve({
              user: { id: "user-stale", name: "Stale" },
              context: { mode: "workout", externalSessionId: "stale-session" },
            });
          });
        }
        return Promise.resolve({
          user: { id: "user-newer", name: "Newer" },
          context: { mode: "workout", externalSessionId: "newer-session" },
        });
      }
      if (path === "/api/logout") return Promise.resolve({});
      return Promise.resolve({});
    });
    await loadLifepilot();

    const olderAttempt = lifepilot.ensureLifePilotEmbedAuthenticated();
    await drainUntil(() => typeof releaseOlder === "function", "older ensure exchange gate");
    sessionStorage.setItem("lp_token_stash", "newer-token");
    const newerAttempt = lifepilot.ensureLifePilotEmbedAuthenticated();
    await newerAttempt;
    releaseOlder();
    await olderAttempt;

    expect(store.user.id).toBe("user-newer");
    expect(JSON.parse(sessionStorage.getItem("lp_context")).externalSessionId).toBe("newer-session");
    expect(apiMock.mock.calls.filter(([path]) => path === "/api/logout")).toHaveLength(0);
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