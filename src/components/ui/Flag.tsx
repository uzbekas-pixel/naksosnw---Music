import type { ReactElement } from 'react'
import type { Language } from '@/store/settings'

/**
 * Inline SVG country flags. Emoji flags (🇺🇸/🇺🇿/🇷🇺) have no glyph on Windows and most Linux
 * desktops, so they collapse into two letter boxes ("US", "UZ", "RU") that look broken. Drawing the
 * flags as vectors keeps the language picker crisp and identical on every platform.
 */
const FLAGS: Record<Language, ReactElement> = {
  // United States: 13 red/white stripes with a blue star canton.
  en: (
    <>
      <rect width="24" height="16" fill="#ffffff" />
      {[0, 2, 4, 6, 8, 10, 12].map((i) => (
        <rect key={i} y={i * (16 / 13)} width="24" height={16 / 13} fill="#B22234" />
      ))}
      <rect width="10" height="8.62" fill="#3C3B6E" />
      {[
        [2, 1.7],
        [5, 1.7],
        [8, 1.7],
        [3.5, 4.3],
        [6.5, 4.3],
        [2, 6.9],
        [5, 6.9],
        [8, 6.9],
      ].map(([cx, cy], i) => (
        <circle key={i} cx={cx} cy={cy} r={0.6} fill="#ffffff" />
      ))}
    </>
  ),
  // Uzbekistan: blue / white / green bands split by thin red fimbriations, with a crescent.
  uz: (
    <>
      <rect width="24" height="16" fill="#ffffff" />
      <rect width="24" height="5" fill="#0099B5" />
      <rect y="5" width="24" height="0.7" fill="#CE1126" />
      <rect y="10.3" width="24" height="0.7" fill="#CE1126" />
      <rect y="11" width="24" height="5" fill="#1EB53A" />
      <circle cx="4.4" cy="2.5" r="1.7" fill="#ffffff" />
      <circle cx="5.5" cy="2.5" r="1.7" fill="#0099B5" />
      {[
        [7.7, 1.5],
        [9.4, 2.5],
        [7.7, 3.5],
      ].map(([cx, cy], i) => (
        <circle key={i} cx={cx} cy={cy} r={0.42} fill="#ffffff" />
      ))}
    </>
  ),
  // Russia: white / blue / red horizontal thirds.
  ru: (
    <>
      <rect width="24" height="5.33" fill="#ffffff" />
      <rect y="5.33" width="24" height="5.33" fill="#0039A6" />
      <rect y="10.66" width="24" height="5.34" fill="#D52B1E" />
    </>
  ),
}

/** A small rounded flag chip for a language; purely decorative (the label sits alongside it). */
export function Flag({ lang, size = 18, className }: { lang: Language; size?: number; className?: string }) {
  const height = Math.round((size * 2) / 3)
  return (
    <span
      aria-hidden="true"
      className={`inline-block shrink-0 overflow-hidden rounded-[2px] ring-1 ring-inset ring-black/25 ${className ?? ''}`}
      style={{ width: size, height }}
    >
      <svg viewBox="0 0 24 16" width={size} height={height} preserveAspectRatio="none">
        {FLAGS[lang]}
      </svg>
    </span>
  )
}
