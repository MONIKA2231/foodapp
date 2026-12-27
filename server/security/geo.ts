const EARTH_RADIUS_KM = 6371;

function toRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

export function haversineDistanceKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(EARTH_RADIUS_KM * c * 100) / 100;
}

/**
 * Computes delivery travel time in minutes from distance in km.
 * Assumes ~14 km/h urban rider speed (4.3 min/km) + 4 min pickup/dropoff buffer, minimum 8 min.
 */
export function estimateTravelMinutes(distanceKm: number): number {
  if (!Number.isFinite(distanceKm) || distanceKm < 0) return 10;
  return Math.max(8, Math.round(distanceKm * 3.0 + 4));
}

export function calculateEta(
  prepMinutes: number,
  restaurantLat: number,
  restaurantLng: number,
  userLat: number,
  userLng: number
): { distance_km: number; prep_minutes: number; travel_minutes: number; eta_minutes: number } {
  const distance_km = haversineDistanceKm(restaurantLat, restaurantLng, userLat, userLng);
  const travel_minutes = estimateTravelMinutes(distance_km);
  const safePrep = Math.max(5, Math.round(prepMinutes));
  return {
    distance_km,
    prep_minutes: safePrep,
    travel_minutes,
    eta_minutes: safePrep + travel_minutes,
  };
}
