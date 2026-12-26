/**
 * NAKSOSNW brand emblem: a quiet rounded-square monogram with a drawn "N" and a single accent dot.
 * Understated enough for the top bar and sidebar, and never a solid colour block.
 */
export function BrandMark({ size = 20, className = '' }: { size?: number; className?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 20 20"
      fill="none"
      aria-hidden="true"
      className={`shrink-0 ${className}`}
    >
      <rect x="1.25" y="1.25" width="17.5" height="17.5" rx="5" stroke="currentColor" strokeOpacity="0.3" strokeWidth="1.25" />
      <path
        d="M6.25 13.5V6.5L13.75 13.5V6.5"
        stroke="currentColor"
        strokeWidth="1.9"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="15.5" cy="4.5" r="1.1" fill="var(--color-accent)" />
    </svg>
  )
}
