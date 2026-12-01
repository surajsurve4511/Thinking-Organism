/**
 * Lead Identity Normalizer — Stage 4
 * 
 * Takes raw business data from any source adapter and normalizes it
 * into the schema expected by safe_insert_lead().
 * 
 * Strips platform-specific suffixes, validates geographic coordinates,
 * maps Google types to business categories, and computes a completeness
 * score to filter out half-baked records before they pollute the database.
 */

import { createLogger } from '../shared/logger.js';

const log = createLogger('ORACLE:NORMALIZER');

/**
 * Maps Google Places types to our business type taxonomy.
 * The config defines target business types — this maps Google's vocabulary to ours.
 */
const GOOGLE_TYPE_MAP = {
  restaurant: 'restaurant',
  food: 'restaurant',
  meal_delivery: 'cloud_kitchen',
  meal_takeaway: 'restaurant',
  cafe: 'cafe',
  bakery: 'bakery',
  bar: 'bar',
  lodging: 'hotel',
  night_club: 'bar',
};

/**
 * Platform-specific suffixes to strip from business names.
 * These are added by listing platforms and are not part of the real name.
 */
const NAME_SUFFIXES_TO_STRIP = [
  / \| zomato$/i,
  / - zomato$/i,
  / \| swiggy$/i,
  / - justdial$/i,
  / \| justdial$/i,
  / - order online$/i,
  / \| order food online$/i,
  /\s*\(closed\)\s*$/i,
  /\s*\(temporarily closed\)\s*$/i,
];

/**
 * Normalizes a business name — strips platform suffixes, trims whitespace.
 */
function normalizeBusinessName(name) {
  if (!name) return null;
  let cleaned = name.trim();
  for (const pattern of NAME_SUFFIXES_TO_STRIP) {
    cleaned = cleaned.replace(pattern, '');
  }
  return cleaned.trim();
}

/**
 * Maps Google Places types array to a single business type.
 * Uses priority: first match in our type map wins.
 */
function mapBusinessType(googleTypes, targetTypes) {
  if (!googleTypes || googleTypes.length === 0) return null;

  for (const gType of googleTypes) {
    const mapped = GOOGLE_TYPE_MAP[gType];
    if (mapped && targetTypes.includes(mapped)) return mapped;
  }

  // If no exact match, check if any Google type maps to anything
  for (const gType of googleTypes) {
    if (GOOGLE_TYPE_MAP[gType]) return GOOGLE_TYPE_MAP[gType];
  }

  return null;
}

/**
 * Validates geographic coordinates.
 * Indian businesses should have:
 * - Latitude: 6° to 38° (India's range)
 * - Longitude: 68° to 98°
 */
function validateCoordinates(lat, lng) {
  if (lat == null || lng == null) return false;
  if (typeof lat !== 'number' || typeof lng !== 'number') return false;
  if (isNaN(lat) || isNaN(lng)) return false;

  // Indian bounds (loose)
  return lat >= 5 && lat <= 39 && lng >= 67 && lng <= 99;
}

/**
 * Calculates a pre-insert completeness score.
 * This mirrors the database trigger but allows the Oracle to
 * discard incomplete records BEFORE wasting a DB call.
 * 
 * @param {Object} normalized - Normalized lead data
 * @returns {number} Score between 0 and 1
 */
function calculateCompleteness(normalized) {
  let score = 0;
  const checks = [
    [normalized.phone_raw, 1.0],       // Phone is most important
    [normalized.business_name, 1.0],    // Name is essential
    [normalized.city, 1.0],            // City for targeting
    [normalized.latitude, 0.5],        // Geo for dedup
    [normalized.longitude, 0.5],       // Geo for dedup
  ];

  let maxWeight = 0;
  for (const [value, weight] of checks) {
    maxWeight += weight;
    if (value != null && value !== '') {
      score += weight;
    }
  }

  return Math.round((score / maxWeight) * 100) / 100;
}

/**
 * Main normalization function.
 * Takes raw business data from any source and produces a clean,
 * consistent record ready for safe_insert_lead().
 * 
 * @param {Object} rawBusiness - Raw business data from a source adapter
 * @param {Object} config - Active project config
 * @returns {Object|null} Normalized lead data, or null if below threshold
 */
export function normalizeLead(rawBusiness, config) {
  const targetTypes = config.target_audience?.business_types || [];
  const threshold = config.oracle?.completeness_threshold ?? 0.4;

  // Normalize identity fields
  const normalized = {
    phone_raw: rawBusiness.phoneRaw || null,
    business_name: normalizeBusinessName(rawBusiness.businessName),
    business_type: mapBusinessType(rawBusiness.types, targetTypes) ||
                   rawBusiness._intentMeta?.businessType || null,
    owner_name: rawBusiness.ownerName || null,
    email: rawBusiness.email || null,
    platform: rawBusiness._source || 'GOOGLE_MAPS',
    platform_url: rawBusiness.googleMapsUrl || rawBusiness.platformUrl || null,
    city: rawBusiness.city || rawBusiness._intentMeta?.region?.split(',')[0]?.trim() || null,
    state_region: rawBusiness.stateRegion || null,
    latitude: rawBusiness.latitude || null,
    longitude: rawBusiness.longitude || null,
    project_slug: config._meta?.projectSlug || 'messmaster',
    raw_profile: {
      google_place_id: rawBusiness.googlePlaceId,
      google_rating: rawBusiness.rating,
      google_review_count: rawBusiness.reviewCount,
      website: rawBusiness.website,
      business_status: rawBusiness.businessStatus,
      price_level: rawBusiness.priceLevel,
      opening_hours: rawBusiness.openingHours,
      types: rawBusiness.types,
      scraped_at: new Date().toISOString(),
    },
    // Extra fields for direct column mapping
    google_place_id: rawBusiness.googlePlaceId || null,
    google_rating: rawBusiness.rating || null,
    google_review_count: rawBusiness.reviewCount || null,
    website_url: rawBusiness.website || null,
    address_raw: rawBusiness.address || null,
    pincode: rawBusiness.pincode || null,
  };

  // Validate coordinates
  if (!validateCoordinates(normalized.latitude, normalized.longitude)) {
    normalized.latitude = null;
    normalized.longitude = null;
    log.debug(`Invalid coordinates for ${normalized.business_name}, cleared`);
  }

  // Check completeness threshold
  const completeness = calculateCompleteness(normalized);
  if (completeness < threshold) {
    log.debug(`Discarding ${normalized.business_name}: completeness ${completeness} < ${threshold}`, {
      hasPhone: !!normalized.phone_raw,
      hasCity: !!normalized.city,
      hasGeo: !!normalized.latitude,
    });
    return null;
  }

  normalized._completeness = completeness;

  // Attach reviews for signal extraction (not stored in leads table)
  normalized._reviews = rawBusiness.reviews || [];
  normalized._source = rawBusiness._source || 'GOOGLE_MAPS';
  normalized._sourceTrust = rawBusiness._sourceTrust || 1.0;

  return normalized;
}

export default normalizeLead;
