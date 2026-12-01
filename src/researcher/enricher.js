/**
 * Lead Enricher — External Intelligence Gathering
 * 
 * Goes one level deeper than the Oracle for leads that need
 * more context before a confident qualification decision.
 * 
 * Three enrichment vectors:
 * 1. Online Presence Check — is the website alive and maintained?
 * 2. Social Media Footprint — Instagram/Facebook signals
 * 3. Competitor Detection — evidence of existing solutions
 * 
 * All enrichment has strict time budgets. If it doesn't complete
 * in time, the Researcher decides based on what it has.
 */

import axios from 'axios';
import { createLogger } from '../shared/logger.js';

const log = createLogger('RESEARCHER:ENRICHER');

// Maximum time to spend enriching a single lead (ms)
const DEFAULT_ENRICHMENT_TIMEOUT = 10000;

/**
 * Check if a website is alive and extract basic intelligence from it.
 * 
 * @param {string} url - Website URL
 * @param {number} timeout - Max time in ms
 * @returns {Object} { alive, hasMenu, hasOnlineOrdering, hasPOS, lastModified, tech_signals }
 */
async function checkWebsite(url, timeout = 5000) {
  if (!url) return { alive: false, reason: 'no_url' };

  try {
    // Normalize URL
    if (!url.startsWith('http')) url = `https://${url}`;

    const response = await axios.get(url, {
      timeout,
      maxRedirects: 3,
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; business-research-bot)',
        'Accept': 'text/html',
      },
      // Only get first 50KB — we just need to scan for keywords
      maxContentLength: 50000,
      validateStatus: (status) => status < 500,
    });

    const html = (response.data || '').toString().toLowerCase();
    const result = {
      alive: response.status >= 200 && response.status < 400,
      status_code: response.status,
      lastModified: response.headers['last-modified'] || null,
      // Look for digitization signals
      hasMenu: /menu|food\s*menu|our\s*dishes/i.test(html),
      hasOnlineOrdering: /order\s*online|order\s*now|add\s*to\s*cart|swiggy|zomato/i.test(html),
      hasReservation: /reserv|book\s*a\s*table|table\s*booking/i.test(html),
      // Competitor detection — existing POS/billing solutions
      hasPOS: false,
      posEvidence: null,
    };

    // Scan for known POS/billing competitors
    const posKeywords = [
      'petpooja', 'posist', 'gofrugal', 'torqus', 'billberry',
      'restroworks', 'limetray', 'dotpe', 'thrive', 'eazydiner',
      'hashtagloyalty', 'bingage', 'restajet', 'urbanpiper',
    ];

    for (const keyword of posKeywords) {
      if (html.includes(keyword)) {
        result.hasPOS = true;
        result.posEvidence = keyword;
        log.debug(`Competitor detected: ${keyword} on ${url}`);
        break;
      }
    }

    return result;
  } catch (err) {
    if (err.code === 'ECONNREFUSED' || err.code === 'ENOTFOUND') {
      return { alive: false, reason: 'unreachable' };
    }
    if (err.code === 'ETIMEDOUT' || err.message?.includes('timeout')) {
      return { alive: false, reason: 'timeout' };
    }
    return { alive: false, reason: err.message };
  }
}

/**
 * Check for social media presence indicators.
 * Uses data already in the lead's raw profile + simple URL pattern checks.
 * 
 * @param {Object} lead - Lead data with raw_profile
 * @returns {Object} Social media assessment
 */
function assessSocialPresence(lead) {
  const raw = lead.raw_profile || {};
  const website = (lead.website_url || '').toLowerCase();

  const assessment = {
    hasInstagram: false,
    hasFacebook: false,
    hasGoogleBusiness: true, // They're on Google Maps if the Oracle found them
    socialScore: 0, // 0 to 1
    brandAwareness: 'low', // low, medium, high
  };

  // Check website for social links (if we have the data)
  if (website) {
    if (website.includes('instagram') || website.includes('facebook')) {
      assessment.hasInstagram = website.includes('instagram');
      assessment.hasFacebook = website.includes('facebook');
    }
  }

  // Infer from Google review count — high reviews = visible brand
  const reviewCount = lead.google_review_count || 0;
  if (reviewCount > 200) {
    assessment.brandAwareness = 'high';
    assessment.socialScore = 0.8;
  } else if (reviewCount > 50) {
    assessment.brandAwareness = 'medium';
    assessment.socialScore = 0.5;
  } else {
    assessment.brandAwareness = 'low';
    assessment.socialScore = 0.2;
  }

  return assessment;
}

/**
 * Main enrichment function.
 * Runs all enrichment checks within the time budget.
 * 
 * @param {Object} lead - Lead data from the batch
 * @param {Object} config - Active project config
 * @returns {Object} Enrichment results
 */
export async function enrichLead(lead, config) {
  const timeout = config.researcher?.enrichment_timeout_ms || DEFAULT_ENRICHMENT_TIMEOUT;
  const startTime = Date.now();

  log.debug(`Enriching ${lead.business_name}`);

  const results = {
    website: null,
    social: null,
    competitor_detected: false,
    competitor_name: null,
    enrichment_completed: true,
    enrichment_duration_ms: 0,
  };

  try {
    // Check 1: Website presence and intelligence
    if (lead.website_url) {
      const timeRemaining = timeout - (Date.now() - startTime);
      if (timeRemaining > 0) {
        results.website = await checkWebsite(lead.website_url, Math.min(timeRemaining, 5000));

        if (results.website.hasPOS) {
          results.competitor_detected = true;
          results.competitor_name = results.website.posEvidence;
        }
      }
    } else {
      results.website = { alive: false, reason: 'no_url' };
    }

    // Check 2: Social media assessment (deterministic, no network calls)
    results.social = assessSocialPresence(lead);

  } catch (err) {
    log.warn(`Enrichment error for ${lead.business_name}`, err.message);
    results.enrichment_completed = false;
  }

  results.enrichment_duration_ms = Date.now() - startTime;
  return results;
}

export default { enrichLead };
