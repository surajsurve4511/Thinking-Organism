/**
 * Token Bucket Rate Limiter — Per-Channel Send Throttling
 * 
 * Prevents burst sending. Distributes messages throughout
 * the send window with human-like pacing.
 * 
 * Separate buckets for WhatsApp and Email.
 * Configurable via project config.
 */

import { createLogger } from '../shared/logger.js';

const log = createLogger('SC:RATE');

class TokenBucket {
  constructor(name, maxTokens, refillRate) {
    this.name = name;
    this.maxTokens = maxTokens;
    this.tokens = maxTokens;
    this.refillRate = refillRate; // tokens per second
    this.lastRefill = Date.now();
  }

  refill() {
    const now = Date.now();
    const elapsed = (now - this.lastRefill) / 1000;
    this.tokens = Math.min(this.maxTokens, this.tokens + elapsed * this.refillRate);
    this.lastRefill = now;
  }

  consume() {
    this.refill();
    if (this.tokens >= 1) {
      this.tokens -= 1;
      return true;
    }
    return false;
  }

  waitTime() {
    this.refill();
    if (this.tokens >= 1) return 0;
    return Math.ceil((1 - this.tokens) / this.refillRate * 1000);
  }

  status() {
    this.refill();
    return {
      name: this.name,
      tokens: Math.floor(this.tokens * 10) / 10,
      max: this.maxTokens,
      refillRate: this.refillRate,
    };
  }
}

// Global rate limiters — one per channel
const limiters = {};

/**
 * Get or create a rate limiter for a channel.
 * 
 * @param {string} channel - WHATSAPP or EMAIL
 * @param {Object} config - Project config
 * @returns {TokenBucket}
 */
export function getLimiter(channel, config) {
  if (!limiters[channel]) {
    const defaults = {
      WHATSAPP: { maxTokens: 3, refillRate: 1 / 120 },  // 1 msg per 2 min
      EMAIL: { maxTokens: 5, refillRate: 1 / 60 },      // 1 msg per min
    };

    const channelConfig = config?.state_controller?.rate_limits?.[channel] || defaults[channel] || defaults.WHATSAPP;

    limiters[channel] = new TokenBucket(
      channel,
      channelConfig.maxTokens || channelConfig.burst || 3,
      channelConfig.refillRate || channelConfig.per_second || 1 / 120
    );

    log.info(`Rate limiter initialized: ${channel}`, limiters[channel].status());
  }

  return limiters[channel];
}

/**
 * Attempt to consume a token. Returns true if send is allowed.
 */
export function canSend(channel, config) {
  const limiter = getLimiter(channel, config);
  return limiter.consume();
}

/**
 * Get wait time until next send is allowed (ms).
 */
export function getWaitTime(channel, config) {
  const limiter = getLimiter(channel, config);
  return limiter.waitTime();
}

/**
 * Wait until a send is allowed, then consume the token.
 */
export async function waitAndConsume(channel, config) {
  const limiter = getLimiter(channel, config);
  const wait = limiter.waitTime();

  if (wait > 0) {
    log.debug(`Rate limiting: waiting ${Math.round(wait / 1000)}s for ${channel}`);
    await new Promise(resolve => setTimeout(resolve, wait));
  }

  return limiter.consume();
}

/**
 * Get status of all rate limiters.
 */
export function getStatus() {
  return Object.values(limiters).map(l => l.status());
}

export default { getLimiter, canSend, getWaitTime, waitAndConsume, getStatus };
