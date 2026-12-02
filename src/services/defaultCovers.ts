/**
 * Built-in default cover art for tracks that arrive without a single usable image.
 *
 * Every provider normally hands us a thumbnail, but a Deezer track with no album, an Audius upload
 * with no artwork, or a YouTube video yt-dlp could not enumerate stills all yield a coverless track.
 * Left alone those cards fall back to a per-title generated cover, so one library can look like two
 * different apps. Assigning one of these built-ins at discovery time gives every incoming card the
 * same clean, uniform look the moment it appears.
 *
 * Each entry is a self-contained square SVG inlined as a `data:` URL, so an assigned cover is stored
 * on the track exactly like provider artwork and needs no extra rendering path (`Artwork`,
 * `PlaylistCover` and the media-session helper already accept `data:` URLs). The shapes mirror the
 * generated `CoverArt` family — dots, rings, wave, tiles, stripes, dial — and the colours are
 * concrete hex, as a standalone SVG cannot read the CSS theme variables. They are tuned to the
 * default 'obsidian' theme with the amber accent.
 */

const ACCENT = '#FFB020'

/** Wrap a shape body in a square SVG and turn it into an inline `data:` URL. */
function cover(bg: string, body: string): string {
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" preserveAspectRatio="xMidYMid slice">' +
    `<rect width="100" height="100" fill="${bg}"/>${body}</svg>`
  return `data:image/svg+xml,${encodeURIComponent(svg)}`
}

/** The built-in set. Ordered so neighbours in a list look distinct rather than repeating a motif. */
export const DEFAULT_COVERS: readonly string[] = [
  // Dots — a light dot grid with an accented core.
  cover(
    '#18181B',
    `<g fill="#F4F4F5"><circle cx="20" cy="20" r="7"/><circle cx="50" cy="20" r="7"/><circle cx="80" cy="20" r="7"/><circle cx="20" cy="50" r="7"/><circle cx="80" cy="50" r="7"/><circle cx="20" cy="80" r="7"/><circle cx="50" cy="80" r="7"/><circle cx="80" cy="80" r="7"/></g><circle cx="50" cy="50" r="15" fill="${ACCENT}"/>`,
  ),
  // Rings — concentric outlines on a light ground.
  cover(
    '#F4F4F5',
    `<g fill="none" stroke="#0E0E10" stroke-width="2"><circle cx="50" cy="50" r="42"/><circle cx="50" cy="50" r="30"/><circle cx="50" cy="50" r="18"/></g><circle cx="50" cy="50" r="8" fill="${ACCENT}"/>`,
  ),
  // Wave — a bar spectrum with one highlighted peak.
  cover(
    '#26262B',
    `<g fill="#F4F4F5"><rect x="6" y="35" width="5" height="30"/><rect x="14" y="22" width="5" height="56"/><rect x="22" y="40" width="5" height="20"/><rect x="30" y="15" width="5" height="70"/><rect x="38" y="28" width="5" height="44"/><rect x="54" y="33" width="5" height="34"/><rect x="62" y="20" width="5" height="60"/><rect x="70" y="38" width="5" height="24"/><rect x="78" y="13" width="5" height="74"/><rect x="86" y="30" width="5" height="40"/><rect x="94" y="25" width="5" height="50"/></g><rect x="46" y="8" width="5" height="84" fill="${ACCENT}"/>`,
  ),
  // Tiles — a 3×3 mix of discs and squares.
  cover(
    '#0E0E10',
    `<g fill="#A1A1AA"><circle cx="16.7" cy="16.7" r="9"/><rect x="41.7" y="8.3" width="17" height="17"/><circle cx="83.3" cy="16.7" r="9"/><rect x="8.3" y="41.7" width="17" height="17"/><circle cx="50" cy="50" r="9"/><rect x="75" y="41.7" width="17" height="17"/><circle cx="16.7" cy="83.3" r="9"/><rect x="41.7" y="75" width="17" height="17"/></g><circle cx="83.3" cy="83.3" r="9" fill="${ACCENT}"/>`,
  ),
  // Stripes — uneven horizontal bars.
  cover(
    '#18181B',
    `<g fill="#F4F4F5"><rect x="10" y="8" width="60" height="12"/><rect x="10" y="28" width="35" height="12"/><rect x="10" y="48" width="72" height="12"/><rect x="10" y="88" width="50" height="12"/></g><rect x="10" y="68" width="46" height="12" fill="${ACCENT}"/>`,
  ),
  // Dial — a gauge with a highlighted needle.
  cover(
    '#0E0E10',
    `<g stroke="#A1A1AA" stroke-width="2"><line x1="50" y1="10" x2="50" y2="18"/><line x1="50" y1="82" x2="50" y2="90"/><line x1="10" y1="50" x2="18" y2="50"/><line x1="82" y1="50" x2="90" y2="50"/><line x1="21.7" y1="21.7" x2="27.4" y2="27.4"/><line x1="72.6" y1="27.4" x2="78.3" y2="21.7"/><line x1="21.7" y1="78.3" x2="27.4" y2="72.6"/><line x1="72.6" y1="72.6" x2="78.3" y2="78.3"/></g><line x1="50" y1="50" x2="72" y2="32" stroke="${ACCENT}" stroke-width="3" stroke-linecap="round"/><circle cx="50" cy="50" r="5" fill="${ACCENT}"/>`,
  ),
  // Diagonals — parallel slanted bars.
  cover(
    '#26262B',
    `<g fill="#F4F4F5" transform="rotate(45 50 50)"><rect x="-20" y="18" width="140" height="6"/><rect x="-20" y="34" width="140" height="6"/><rect x="-20" y="66" width="140" height="6"/><rect x="-20" y="82" width="140" height="6"/></g><rect x="-20" y="50" width="140" height="6" fill="${ACCENT}" transform="rotate(45 50 50)"/>`,
  ),
  // Plus grid — a light ground with dark crosses.
  cover(
    '#F4F4F5',
    `<g fill="#0E0E10"><rect x="22" y="15" width="6" height="20"/><rect x="15" y="22" width="20" height="6"/><rect x="72" y="15" width="6" height="20"/><rect x="65" y="22" width="20" height="6"/><rect x="22" y="65" width="6" height="20"/><rect x="15" y="72" width="20" height="6"/></g><rect x="72" y="65" width="6" height="20" fill="${ACCENT}"/><rect x="65" y="72" width="20" height="6" fill="${ACCENT}"/>`,
  ),
  // Arcs — nested corner quarter-circles.
  cover(
    '#18181B',
    `<g fill="none" stroke="#F4F4F5" stroke-width="2"><path d="M0 10a90 90 0 0 1 90 90"/><path d="M0 30a70 70 0 0 1 70 70"/><path d="M0 50a50 50 0 0 1 50 50"/></g><path d="M0 70a30 30 0 0 1 30 30" fill="none" stroke="${ACCENT}" stroke-width="2"/>`,
  ),
  // Checker — a sparse 4×4 board.
  cover(
    '#0E0E10',
    `<g fill="#A1A1AA"><rect x="0" y="0" width="25" height="25"/><rect x="50" y="0" width="25" height="25"/><rect x="25" y="25" width="25" height="25"/><rect x="75" y="25" width="25" height="25"/><rect x="0" y="50" width="25" height="25"/><rect x="50" y="50" width="25" height="25"/><rect x="25" y="75" width="25" height="25"/><rect x="75" y="75" width="25" height="25"/></g><rect x="25" y="50" width="25" height="25" fill="${ACCENT}"/>`,
  ),
  // Orbit — crossed ellipses around a core.
  cover(
    '#26262B',
    `<g fill="none" stroke="#F4F4F5" stroke-width="2"><ellipse cx="50" cy="50" rx="42" ry="18"/><ellipse cx="50" cy="50" rx="42" ry="18" transform="rotate(60 50 50)"/><ellipse cx="50" cy="50" rx="42" ry="18" transform="rotate(120 50 50)"/></g><circle cx="50" cy="50" r="10" fill="${ACCENT}"/>`,
  ),
  // Triangles — a nested pair on a light ground.
  cover(
    '#F4F4F5',
    `<path d="M50 14 L86 78 L14 78Z" fill="#0E0E10"/><path d="M50 40 L68 72 L32 72Z" fill="${ACCENT}"/>`,
  ),
]

/** Small, stable string hash so a given track always maps to the same built-in cover. */
function hash(input: string): number {
  let h = 0
  for (let i = 0; i < input.length; i++) h = (Math.imul(h, 31) + input.charCodeAt(i)) | 0
  return Math.abs(h)
}

/** A stable, evenly-spread built-in cover for a track id. */
export function defaultCover(id: string): string {
  return DEFAULT_COVERS[hash(id) % DEFAULT_COVERS.length]
}
