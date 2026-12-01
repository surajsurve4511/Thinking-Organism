/** Discovery preserves source facts. Missing contact details stay null.
 * Nominatim provides map records, not customer reviews or ratings.
 */
import axios from 'axios';
import { setTimeout as delay } from 'node:timers/promises';

function webUrl(value) {
  try { const url = new URL(value); return ['https:', 'http:'].includes(url.protocol) ? url.href : null; }
  catch { return null; }
}

export function normalizeContactPhone(rawPhone) {
  if (typeof rawPhone !== 'string') return null;
  // Do not guess country codes or combine multiple numbers.
  const value = rawPhone.trim().replace(/[\s().-]/g, '');
  return /^\+[1-9]\d{7,14}$/.test(value) ? value : null;
}

export function normalizeOSMPlace(place, { city = '', observedAt = new Date().toISOString() } = {}) {
  if (!['node', 'way', 'relation'].includes(place.osm_type) || !/^\d+$/.test(String(place.osm_id))) return null;
  const address = place.address || {};
  const extra = place.extratags || {};
  const businessName = place.name || address.amenity || address.shop;
  if (!businessName || typeof businessName !== 'string') return null;
  const sourceUrl = `https://www.openstreetmap.org/${place.osm_type}/${place.osm_id}`;
  const rawEmail = extra.email || extra['contact:email'];
  const email = typeof rawEmail === 'string' && /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(rawEmail) ? rawEmail : null;
  return {
    placeId: `osm_${place.osm_type}_${place.osm_id}`,
    businessName,
    city: address.city || address.town || city,
    phone: normalizeContactPhone(extra.phone || extra['contact:phone'] || extra['contact:mobile']),
    email,
    website: webUrl(extra.website || extra['contact:website']),
    sourceUrl,
    observedAt,
    evidence: [],
  };
}

let requestQueue = Promise.resolve();
let lastRequestAt = 0;
const cache = new Map();

export async function searchLiveBusinesses(query = 'Restaurants', city = 'Pune', limit = 5, { signal } = {}) {
  if (typeof query !== 'string' || !query.trim() || query.length > 100 ||
      typeof city !== 'string' || !city.trim() || city.length > 100 || !Number.isInteger(limit) || limit < 1 || limit > 10) {
    throw new Error('Discovery requires a category, city, and integer limit from 1 to 10');
  }
  const key = JSON.stringify([query.trim().toLowerCase(), city.trim().toLowerCase(), limit]);
  const execute = async () => {
    signal?.throwIfAborted();
    const cached = cache.get(key);
    if (cached && Date.now() - cached.at < 15 * 60 * 1000) return structuredClone(cached.leads);
    await delay(Math.max(0, 1100 - (Date.now() - lastRequestAt)), undefined, { signal });
    lastRequestAt = Date.now();
    const response = await axios.get('https://nominatim.openstreetmap.org/search', {
      params: { q: `${query.trim()} in ${city.trim()}`, format: 'json', addressdetails: 1, extratags: 1, limit },
      headers: { 'User-Agent': process.env.OSM_USER_AGENT || 'ThinkingOrganism/0.2 (local research assistant)', Accept: 'application/json' },
      timeout: 10000, signal,
    });
    if (!Array.isArray(response.data)) throw new Error('Unexpected discovery response');
    const observedAt = new Date().toISOString();
    const leads = response.data.map(place => normalizeOSMPlace(place, { city, observedAt })).filter(Boolean);
    if (cache.size >= 100) cache.delete(cache.keys().next().value);
    cache.set(key, { at: Date.now(), leads });
    return structuredClone(leads);
  };
  const result = requestQueue.then(execute);
  requestQueue = result.catch(() => {});
  return result;
}
