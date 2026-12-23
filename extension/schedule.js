// How often Garner looks for payments while its popup is closed. Garner for Android offers the
// same choices, apart from every 30 minutes, which is what this extension did before 0.3.0.

/** Minutes between looks, and what to call each. 0 is never. */
export const CHECKS = [
  [0, "Off"],
  [15, "Every 15 minutes"],
  [30, "Every 30 minutes"],
  [60, "Every hour"],
  [360, "Every 6 hours"],
  [1440, "Once a day"],
];

export const DEFAULT_CHECKS = 30;

/**
 * The choice in saved settings. Before 0.3.0 this was only on or off, as `notify`, and on meant
 * every 30 minutes.
 */
export function savedChecks({ every, notify } = {}) {
  if (CHECKS.some(([minutes]) => minutes === every)) return every;
  return notify === false ? 0 : DEFAULT_CHECKS;
}

/**
 * When to look next, in milliseconds since 1970. It counts from the last look rather than from
 * now: browsers can drop alarms when they close, and "once a day" would otherwise start over each
 * time and might never come. One that's overdue waits a minute, to let the browser start.
 */
export function nextCheck(every, looked, now) {
  // A last look in the future means the clock has changed.
  const last = looked > now ? now : looked;
  return Math.max(now + 60_000, last + every * 60_000);
}
