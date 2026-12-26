/**
 * Shared switch control. The track is a 24×44 px pill with a 18×18 px thumb placed 3 px inside
 * the outer edge in both states, so the thumb is centred vertically and has equal left/right gaps
 * when off and on. Used by every switch in the app for consistent sizing, focus rings and motion
 * handling.
 */
export function Switch({
  checked,
  onChange,
  label,
  className = '',
}: {
  checked: boolean
  onChange: (next: boolean) => void
  label: string
  className?: string
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      title={label}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80 focus-visible:ring-offset-2 focus-visible:ring-offset-bg motion-reduce:transition-none ${
        checked ? 'border-accent/60 bg-accent/30' : 'border-line bg-raised-2'
      } ${className}`}
    >
      <span
        aria-hidden="true"
        className={`absolute left-[2px] top-1/2 h-[18px] w-[18px] -translate-y-1/2 rounded-full transition-transform duration-200 motion-reduce:transition-none ${
          checked ? 'translate-x-[20px] bg-accent' : 'translate-x-0 bg-dim'
        }`}
      />
    </button>
  )
}
