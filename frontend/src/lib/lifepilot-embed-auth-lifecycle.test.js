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
} from "./lifepilot-embed-auth-lifecycle.js";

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
});