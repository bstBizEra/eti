import type { Facility, FacilityDirectory } from '../../shared/contracts';

// Hospital finder helpers (ADR-029). Pure functions, so the list logic is unit-tested
// without a browser. Location never leaves the phone: distance is computed here.

export type Position = { latitude: number; longitude: number };

const earthRadiusKm = 6371.0088;
const radians = (degrees: number) => (degrees * Math.PI) / 180;

/** Great-circle distance in kilometres between two WGS84 points (haversine formula). */
export function haversineKm(a: Position, b: Position) {
  const dLat = radians(b.latitude - a.latitude);
  const dLon = radians(b.longitude - a.longitude);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(radians(a.latitude)) * Math.cos(radians(b.latitude)) * Math.sin(dLon / 2) ** 2;
  return 2 * earthRadiusKm * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Distance to a facility, or null when either side has no coordinates. */
export function distanceTo(facility: Facility, from: Position | null) {
  if (!from || facility.latitude === null || facility.longitude === null) return null;
  return haversineKm(from, { latitude: facility.latitude, longitude: facility.longitude });
}

export const facilityName = (facility: Facility, lang: 'en' | 'lo') =>
  lang === 'lo' ? facility.nameLo : facility.nameEn;

/** Opening hours in the reader's language; either line stands in when the other is empty (ADR-086). */
export const openingHours = (facility: Facility, lang: 'en' | 'lo') =>
  lang === 'lo'
    ? facility.openingHoursLo || facility.openingHours
    : facility.openingHours || facility.openingHoursLo;

export type ListedFacility = { facility: Facility; distanceKm: number | null };

/**
 * With a position: nearest first, facilities without coordinates last. Without one:
 * 24-hour emergency first, then by name in the current language. Ties keep a stable order.
 */
export function sortFacilities(
  items: Facility[],
  from: Position | null,
  lang: 'en' | 'lo',
): ListedFacility[] {
  const collator = new Intl.Collator(lang === 'lo' ? 'lo' : 'en');
  return items
    .map((facility) => ({ facility, distanceKm: distanceTo(facility, from) }))
    .sort((a, b) => {
      if (from) {
        if (a.distanceKm === null && b.distanceKm !== null) return 1;
        if (b.distanceKm === null && a.distanceKm !== null) return -1;
        if (a.distanceKm !== null && b.distanceKm !== null && a.distanceKm !== b.distanceKm)
          return a.distanceKm - b.distanceKm;
      }
      if (a.facility.emergency24h !== b.facility.emergency24h)
        return a.facility.emergency24h ? -1 : 1;
      return (
        collator.compare(facilityName(a.facility, lang), facilityName(b.facility, lang)) ||
        a.facility.id.localeCompare(b.facility.id)
      );
    });
}

/** "850 m" under one kilometre, "2.3 km" under 100 km, whole kilometres beyond. */
export function formatDistance(km: number) {
  if (km < 1) return `${Math.max(10, Math.round((km * 1000) / 10) * 10)} m`;
  if (km < 100) return `${km.toFixed(1)} km`;
  return `${Math.round(km)} km`;
}

/** A tel: URI with only the digits and a leading +, so the link dials exactly the number shown. */
export const telHref = (phone: string) => 'tel:' + phone.replace(/[^0-9+]/g, '');

// Offline copy (ADR-029). The directory is reference data, not personal data, so the last
// fetched list for each province filter is kept in localStorage and shown, labelled with
// its date, when the network is unavailable. API responses stay uncached in the service
// worker (ADR-020); this is the only offline copy.
export const cacheKey = 'etravel.hospitals.v1';
const maxEntries = 20;
export type SavedDirectory = { savedAt: string; directory: FacilityDirectory };
type CacheShape = Record<string, SavedDirectory>;

const read = (storage: Storage | undefined): CacheShape => {
  try {
    const value = JSON.parse(storage?.getItem(cacheKey) ?? '{}');
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  } catch {
    return {};
  }
};

const browserStorage = () => {
  try {
    return typeof localStorage === 'undefined' ? undefined : localStorage;
  } catch {
    return undefined;
  }
};

export function saveDirectory(
  province: string,
  directory: FacilityDirectory,
  now = new Date(),
  storage: Storage | undefined = browserStorage(),
) {
  const cache = read(storage);
  cache[province] = { savedAt: now.toISOString(), directory };
  const keep = Object.entries(cache)
    .sort((a, b) => b[1].savedAt.localeCompare(a[1].savedAt))
    .slice(0, maxEntries);
  try {
    storage?.setItem(cacheKey, JSON.stringify(Object.fromEntries(keep)));
  } catch {
    // Full or blocked storage: the list still works online, it just will not open offline.
  }
}

export function savedDirectory(
  province: string,
  storage: Storage | undefined = browserStorage(),
): SavedDirectory | null {
  const entry = read(storage)[province];
  return entry && typeof entry.savedAt === 'string' && Array.isArray(entry.directory?.items)
    ? entry
    : null;
}
