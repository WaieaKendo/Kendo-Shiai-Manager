// Location as a place (#84): the map links built from Setup's Location text (tLocation), shared by the Live
// Scores header and, later, the printed program (#63). No API key and no stored coordinates: the address is
// only put into a search link, escaped with encodeURIComponent (so "&", "#", "?", spaces and non-ASCII
// characters cannot change the link).

/** The location text as a search query: trimmed, whitespace runs (and line breaks) collapsed to one space. */
export function mapQuery(location: unknown): string {
  return String(location ?? '').replace(/\s+/g, ' ').trim();
}

export interface MapLinks { google: string; apple: string }

/** The Google Maps and Apple Maps search links for a location, or null when it is empty. */
export function mapLinks(location: unknown): MapLinks | null {
  const query = mapQuery(location);
  if (!query) return null;
  const q = encodeURIComponent(query);
  return {
    google: `https://www.google.com/maps/search/?api=1&query=${q}`,
    apple: `https://maps.apple.com/?q=${q}`,
  };
}

/** True on iOS / iPadOS / macOS (user agent and navigator.platform), where Apple Maps is the natural choice. */
export function isApplePlatform(userAgent: unknown, platform: unknown = ''): boolean {
  return /iPhone|iPad|iPod|Macintosh|Mac OS X|MacIntel|MacPPC|MacARM/i.test(`${String(userAgent ?? '')} ${String(platform ?? '')}`);
}

/** The one link to show: Apple Maps on Apple devices, Google Maps elsewhere; null when the location is empty. */
export function preferredMapLink(location: unknown, userAgent: unknown, platform: unknown = ''): string | null {
  const links = mapLinks(location);
  if (!links) return null;
  return isApplePlatform(userAgent, platform) ? links.apple : links.google;
}
