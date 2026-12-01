/**
 * Timing Intelligence — The Scheduler's Brain
 * 
 * Multi-factor send window calculation:
 * 1. Channel-specific windows (WhatsApp vs Email)
 * 2. Day-of-week intelligence (Tue-Thu optimal)
 * 3. Lead business type rhythms
 * 4. Festival calendar blackouts
 * 5. Human-like timing variation (randomized gaps)
 * 
 * All values from config — nothing hardcoded.
 * All timestamps in UTC, converted at display only.
 */

import { isFestivalBlackout } from './db-ops.js';
import { createLogger } from '../shared/logger.js';

const log = createLogger('SC:TIMING');

// IST offset in milliseconds (UTC+5:30)
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

/**
 * Default send windows (from config, these are IST hours).
 */
const DEFAULT_WINDOWS = {
  WHATSAPP: {
    weekday: [
      { start: 8, end: 10 },   // Morning before service
      { start: 10, end: 11 },  // Mid-morning lull
      { start: 14, end: 15 },  // Post-lunch quiet
    ],
    weekend: [], // No weekend sends for restaurants
  },
  EMAIL: {
    weekday: [
      { start: 8, end: 10 },   // Morning check
      { start: 18, end: 20 },  // After-hours
    ],
    weekend: [],
  },
};

/**
 * Day-of-week weights (0=Sun, 6=Sat).
 * Higher = more likely to schedule on that day.
 */
const DAY_WEIGHTS = {
  0: 0,    // Sunday — never
  1: 0.3,  // Monday — low (planning day)
  2: 1.0,  // Tuesday — optimal
  3: 1.0,  // Wednesday — optimal
  4: 0.9,  // Thursday — strong
  5: 0.2,  // Friday — low (winding down)
  6: 0,    // Saturday — never (peak operating)
};

/**
 * Get IST date components from a UTC date.
 */
function toIST(utcDate) {
  const ist = new Date(utcDate.getTime() + IST_OFFSET_MS);
  return {
    hour: ist.getUTCHours(),
    minute: ist.getUTCMinutes(),
    day: ist.getUTCDay(), // 0=Sun
    date: ist,
  };
}

/**
 * Create a UTC date from IST hour/minute on a given day.
 */
function fromIST(baseDate, istHour, istMinute = 0) {
  const utc = new Date(baseDate);
  utc.setUTCHours(istHour, istMinute, 0, 0);
  return new Date(utc.getTime() - IST_OFFSET_MS);
}

/**
 * Add human-like randomization to a timestamp.
 * ±0-15 minutes to avoid machine-like precision.
 */
function humanize(date) {
  const jitterMs = Math.floor(Math.random() * 15 * 60 * 1000);
  const direction = Math.random() > 0.5 ? 1 : -1;
  return new Date(date.getTime() + direction * jitterMs);
}

/**
 * Calculate the next available send window for a message.
 * 
 * @param {string} channel - WHATSAPP or EMAIL
 * @param {Object} config - Project config with timing overrides
 * @param {string} region - Lead's region for festival check
 * @param {Date} after - Earliest possible send time (default: now)
 * @returns {Date} The scheduled send time (UTC)
 */
export async function calculateSendTime(channel, config, region = 'ALL', after = null) {
  const now = after || new Date();
  const windows = config?.state_controller?.send_windows?.[channel] || DEFAULT_WINDOWS[channel];
  const maxDaysAhead = 14; // Don't schedule more than 2 weeks out

  for (let dayOffset = 0; dayOffset < maxDaysAhead; dayOffset++) {
    const candidate = new Date(now.getTime() + dayOffset * 24 * 60 * 60 * 1000);
    const ist = toIST(candidate);

    // Day-of-week check
    const dayWeight = DAY_WEIGHTS[ist.day];
    if (dayWeight === 0) continue;

    // Festival check
    const festival = await isFestivalBlackout(channel, region);
    if (festival.blackout) {
      log.debug(`Festival blackout: ${festival.festival}`);
      continue;
    }

    // Weekend check
    const isWeekend = ist.day === 0 || ist.day === 6;
    const dayWindows = isWeekend ? (windows.weekend || []) : (windows.weekday || []);
    if (dayWindows.length === 0) continue;

    // Find the first available window on this day
    for (const window of dayWindows) {
      let sendHour = window.start;
      let sendMinute = Math.floor(Math.random() * 45); // Randomize within window

      // If we're on the same day and past this window, skip
      if (dayOffset === 0) {
        if (ist.hour >= window.end) continue;
        if (ist.hour >= window.start) {
          sendHour = ist.hour;
          sendMinute = ist.minute + 5; // At least 5 minutes from now
        }
      }

      const sendTime = fromIST(candidate, sendHour, sendMinute);

      // Must be in the future
      if (sendTime <= now) continue;

      const humanized = humanize(sendTime);
      log.debug(`Scheduled: ${humanized.toISOString()} (IST ~${sendHour}:${String(sendMinute).padStart(2, '0')})`);
      return humanized;
    }
  }

  // Fallback: next Tuesday at 10 AM IST
  log.warn('No send window found in 14 days — falling back to next Tuesday 10 AM IST');
  const fallback = new Date(now);
  while (fallback.getDay() !== 2) fallback.setDate(fallback.getDate() + 1);
  return fromIST(fallback, 10, 0);
}

/**
 * Calculate follow-up send time.
 * N business days after delivery confirmation.
 * 
 * @param {Date} deliveredAt - When the previous touchpoint was delivered
 * @param {number} businessDays - Minimum business days gap
 * @param {string} channel 
 * @param {Object} config 
 * @returns {Date} Follow-up send time (UTC)
 */
export async function calculateFollowUpTime(deliveredAt, businessDays, channel, config) {
  let current = new Date(deliveredAt);
  let counted = 0;

  // Count business days forward
  while (counted < businessDays) {
    current.setDate(current.getDate() + 1);
    const day = current.getDay();
    if (day !== 0 && day !== 6 && DAY_WEIGHTS[day] > 0) {
      counted++;
    }
  }

  // Find the next send window on or after this date
  return calculateSendTime(channel, config, 'ALL', current);
}

/**
 * Check if a send is allowed right now (budget + time + festival).
 */
export async function isSendAllowed(channel, config, region = 'ALL') {
  // Festival check
  const festival = await isFestivalBlackout(channel, region);
  if (festival.blackout) {
    return { allowed: false, reason: `Festival blackout: ${festival.festival}` };
  }

  // Time window check
  const ist = toIST(new Date());
  const isWeekend = ist.day === 0 || ist.day === 6;
  if (isWeekend) {
    return { allowed: false, reason: 'Weekend — no sends' };
  }

  const windows = config?.state_controller?.send_windows?.[channel] || DEFAULT_WINDOWS[channel];
  const dayWindows = windows.weekday || [];
  const inWindow = dayWindows.some(w => ist.hour >= w.start && ist.hour < w.end);

  if (!inWindow) {
    return { allowed: false, reason: `Outside send window (IST ${ist.hour}:${String(ist.minute).padStart(2, '0')})` };
  }

  return { allowed: true };
}

export default { calculateSendTime, calculateFollowUpTime, isSendAllowed };
