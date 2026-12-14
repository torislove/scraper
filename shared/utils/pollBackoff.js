/**
 * shared/utils/pollBackoff.js
 * Exponential cooldown helper for background UI timers so transient 502s or
 * container restarts never turn timer intervals into retry storms.
 */

export function createPollBackoff({ baseMs = 15000, maxMs = 90000 } = {}) {
  let fails = 0;
  let until = 0;
  return {
    shouldSkip(fromTimer = false) {
      return Boolean(fromTimer && Date.now() < until);
    },
    reset() {
      fails = 0;
      until = 0;
    },
    recordFailure() {
      fails = Math.min(4, fails + 1);
      until = Date.now() + Math.min(maxMs, baseMs * (2 ** (fails - 1)));
    }
  };
}
