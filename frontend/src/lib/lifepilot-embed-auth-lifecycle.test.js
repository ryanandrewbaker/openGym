import { describe, expect, it, beforeEach } from "vitest";
import {
  beginEmbedAuthEnsureAttempt,
  beginDirectTokenExchangeAttempt,
  endEmbedAuthEnsureAttempt,
  getEmbedAuthLifecycleSnapshotForTests,
  isCurrentEmbedAuthEpoch,
  markEmbedAuthCommitted,
  registerParentAuthSession,
  resetEmbedAuthLifecycleForTests,
  shouldApplyEmbedAuthFailureCleanup,
  shouldRevertSupersededExchangeCookie,
  supersedeEmbedAuthAttempts,
  withSerializedTokenExchange,
} from "./lifepilot-embed-auth-lifecycle.js";

async function drainUntil(predicate, label = "condition") {
  for (let step = 0; step < 80; step += 1) {
    if (predicate()) return;
    await Promise.resolve();
  }
  throw new Error(`timed out waiting for ${label}`);
}

describe("embed auth lifecycle coordinator", () => {
  beforeEach(() => {
    resetEmbedAuthLifecycleForTests();
  });

  it("I1: only the current epoch can commit", () => {
    const first = beginDirectTokenExchangeAttempt();
    const second = supersedeEmbedAuthAttempts();
    markEmbedAuthCommitted(first);
    expect(getEmbedAuthLifecycleSnapshotForTests().committedEpoch).toBe(0);
    markEmbedAuthCommitted(second);
    expect(getEmbedAuthLifecycleSnapshotForTests().committedEpoch).toBe(second);
  });

  it("I2: superseded epoch cannot pass commit or cleanup gates", () => {
    const stale = beginDirectTokenExchangeAttempt();
    supersedeEmbedAuthAttempts();
    expect(isCurrentEmbedAuthEpoch(stale)).toBe(false);
    expect(shouldApplyEmbedAuthFailureCleanup(stale, false)).toBe(false);
  });

  it("I3: cookie revert applies only when nothing newer committed", () => {
    const exchangeEpoch = beginDirectTokenExchangeAttempt();
    expect(shouldRevertSupersededExchangeCookie(exchangeEpoch)).toBe(true);
    markEmbedAuthCommitted(exchangeEpoch);
    expect(shouldRevertSupersededExchangeCookie(exchangeEpoch)).toBe(false);
    const supersededEpoch = exchangeEpoch;
    const newer = supersedeEmbedAuthAttempts();
    markEmbedAuthCommitted(newer);
    expect(shouldRevertSupersededExchangeCookie(supersededEpoch)).toBe(false);
    expect(shouldRevertSupersededExchangeCookie(newer)).toBe(false);
  });

  it("I4: parent session always terminates on supersede", () => {
    let settled = null;
    const epoch = beginDirectTokenExchangeAttempt();
    registerParentAuthSession(epoch, (ok) => {
      settled = ok;
    });
    supersedeEmbedAuthAttempts();
    expect(settled).toBe(false);
    expect(getEmbedAuthLifecycleSnapshotForTests().hasParentSession).toBe(false);
  });

  it("I5: ensure attempt increments in-flight and always ends", () => {
    const epoch = beginEmbedAuthEnsureAttempt();
    expect(getEmbedAuthLifecycleSnapshotForTests().attemptsInFlight).toBe(1);
    expect(isCurrentEmbedAuthEpoch(epoch)).toBe(true);
    endEmbedAuthEnsureAttempt();
    expect(getEmbedAuthLifecycleSnapshotForTests().attemptsInFlight).toBe(0);
  });

  it("exchange mutex FIFO: A holds; B and C queue; B exits; C holds; D blocked until C releases", async () => {
    let holder = null;
    /** @type {(() => void) | undefined} */
    let releaseA;
    /** @type {(() => void) | undefined} */
    let releaseC;
    let bRan = false;
    let dAcquired = false;

    const hold = (name) =>
      withSerializedTokenExchange(
        () =>
          new Promise((resolve) => {
            holder = name;
            if (name === "A") releaseA = () => resolve();
            if (name === "C") releaseC = () => resolve();
          }),
      );

    const a = hold("A");
    await drainUntil(() => holder === "A", "A holds mutex");

    const b = withSerializedTokenExchange(async () => {
      holder = "B";
      bRan = true;
    });
    const c = hold("C");
    const d = withSerializedTokenExchange(async () => {
      dAcquired = true;
      holder = "D";
    });

    expect(holder).toBe("A");
    expect(dAcquired).toBe(false);

    releaseA?.();
    await a;
    await b;
    expect(bRan).toBe(true);

    await drainUntil(() => holder === "C", "C holds after superseded B");
    expect(dAcquired).toBe(false);

    releaseC?.();
    await c;

    await drainUntil(() => dAcquired, "D enters only after C");
    await d;
    expect(holder).toBe("D");
  });
});