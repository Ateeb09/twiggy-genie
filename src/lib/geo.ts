// Delivery ETA = prep_minutes + travel time from restaurant to the user's address.

/** City centres, used as the default address when a user gives only a city. */
export const CITY_CENTERS: Record<string, { lat: number; lng: number }> = {
  Bengaluru: { lat: 12.9716, lng: 77.5946 },
  Mumbai: { lat: 19.076, lng: 72.8777 },
  Delhi: { lat: 28.6139, lng: 77.209 },
  Hyderabad: { lat: 17.385, lng: 78.4867 },
  Chennai: { lat: 13.0827, lng: 80.2707 },
  Pune: { lat: 18.5204, lng: 73.8567 },
};

export const CITIES = Object.keys(CITY_CENTERS);

/** Accept "bangalore", "BENGALURU", "Bombay", etc. Returns the canonical name or null. */
export function normalizeCity(input: string | undefined | null): string | null {
  if (!input) return null;
  const k = input.trim().toLowerCase();
  const aliases: Record<string, string> = { bangalore: "Bengaluru", bombay: "Mumbai", "new delhi": "Delhi", madras: "Chennai" };
  if (aliases[k]) return aliases[k];
  return CITIES.find((c) => c.toLowerCase() === k) ?? null;
}

/** Average rider speed in city traffic, km/h. Documented in ARCHITECTURE.md. */
export const RIDER_SPEED_KMPH = 20;
/** Fixed time to hand over and park, minutes. */
export const HANDOFF_MINUTES = 5;

export function haversineKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const R = 6371;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

export function travelMinutes(from: { lat: number; lng: number }, to: { lat: number; lng: number }): number {
  return Math.round((haversineKm(from, to) / RIDER_SPEED_KMPH) * 60) + HANDOFF_MINUTES;
}

/** ETA for an order: the slowest dish sets the prep time (kitchen cooks in parallel). */
export function etaMinutes(prepMinutes: number[], restaurant: { lat: number; lng: number }, user: { lat: number; lng: number }): number {
  const prep = prepMinutes.length ? Math.max(...prepMinutes) : 0;
  return prep + travelMinutes(restaurant, user);
}
