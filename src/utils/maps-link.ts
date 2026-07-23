/**
 * Map search URLs (Apple Maps on iOS, Google Maps elsewhere).
 */

export function getMapsLink(query: string): string {
  const text = String(query || "").trim();
  const isIos =
    /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const encoded = encodeURIComponent(text);
  return isIos
    ? `http://maps.apple.com/?q=${encoded}`
    : `https://www.google.com/maps/search/?api=1&query=${encoded}`;
}

/** Geocoding query for a saved place: address only when present. */
export function getPlaceMapsQuery(place: { name: string; address: string }): string {
  const address = String(place.address || "").trim();
  if (address) return address;
  return String(place.name || "").trim();
}

export function getPlaceMapsLink(place: { name: string; address: string }): string {
  return getMapsLink(getPlaceMapsQuery(place));
}
