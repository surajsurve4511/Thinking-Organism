/**
 * Apify Google Maps Scraper Adapter — Stage 2
 * 
 * Replaces the direct Google Places API integration to use Apify.
 * Uses `compass/google-maps-scraper` via synchronous API call.
 */

import axios from 'axios';
import { createLogger } from '../shared/logger.js';

const log = createLogger('ORACLE:APIFY');

const APIFY_TOKEN = process.env.APIFY_TOKEN;
const APIFY_ACTOR_URL = 'https://api.apify.com/v2/acts/compass~google-maps-scraper/run-sync-get-dataset';

// Source trust level for confidence score modification
const SOURCE_TRUST = 1.0;
const PLATFORM_ID = 'GOOGLE_MAPS'; // Still representing GMaps data

export async function discoverBusinesses(intent, options = {}) {
  const maxResults = options.maxResults || 20;

  if (!APIFY_TOKEN) {
    throw new Error('APIFY_TOKEN is not set in .env. Get one at: https://apify.com');
  }

  log.info(`Discovering via Apify: "${intent.searchQuery}"`, { maxResults });

  try {
    const response = await axios.post(
      `${APIFY_ACTOR_URL}?token=${APIFY_TOKEN}`,
      {
        searchStringsArray: [intent.searchQuery],
        maxCrawledPlacesPerSearch: maxResults,
        language: 'en',
        countryCode: 'in',
        maxImages: 0,
        maxReviews: 5,
      },
      {
        timeout: 300000 // 5 minutes max wait
      }
    );

    const items = response.data;
    if (!Array.isArray(items)) {
      throw new Error('Invalid response from Apify');
    }

    const businesses = items.map(place => ({
      googlePlaceId: place.placeId,
      businessName: place.title,
      phoneRaw: place.phone || place.phoneUnformatted,
      address: place.address,
      city: place.city,
      stateRegion: place.state,
      pincode: place.postalCode,
      latitude: place.location?.lat,
      longitude: place.location?.lng,
      rating: place.totalScore,
      reviewCount: place.reviewsCount,
      website: place.website,
      googleMapsUrl: place.url,
      businessStatus: place.status || 'OPERATIONAL',
      types: place.categories || [],
      priceLevel: place.price?.length, // e.g. '$$' -> 2
      openingHours: place.openingHours?.map(h => `${h.day}: ${h.hours}`),
      reviews: (place.reviews || []).map(r => ({
        authorName: r.name,
        rating: r.stars,
        text: r.text,
        relativeTime: r.publishAt,
        time: r.publishedAtDate,
        language: r.language,
      })),
      _raw: place,
      _source: PLATFORM_ID,
      _sourceTrust: SOURCE_TRUST,
      _apiCalls: 1,
      _intentId: intent.id,
      _intentMeta: intent.meta,
    }));

    log.info(`Enriched ${businesses.length} places via Apify`);
    return { businesses, apiCalls: 1 };
  } catch (err) {
    log.error(`Apify request failed: ${err.message}`);
    throw err;
  }
}

// Dummy methods to satisfy any other pipeline calls
export async function textSearch() { return { places: [], apiCalls: 0 }; }
export async function getPlaceDetails() { return null; }
export async function nearbyCompetitorCount() { return { count: 0, apiCalls: 0 }; }

export default {
  discoverBusinesses,
  textSearch,
  getPlaceDetails,
  nearbyCompetitorCount,
};
