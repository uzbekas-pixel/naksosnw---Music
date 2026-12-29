/**
 * Shared switch control. All dimensions are in rem so the proportions hold at any root font size:
 * track 2.75×1.5, padding 0.1875, thumb 1.125, travel 1.25 (= 2.75 − 2×0.1875 − 1.125).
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
      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full p-[0.1875rem] transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80 focus-visible:ring-offset-2 focus-visible:ring-offset-bg motion-reduce:transition-none ${
        checked
          ? 'bg-accent/30 shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--color-accent)_60%,transparent)]'
          : 'bg-raised-2 shadow-[inset_0_0_0_1px_var(--color-line)]'
      } ${className}`}
    >
      <span
        aria-hidden="true"
        className={`pointer-events-none block h-[1.125rem] w-[1.125rem] shrink-0 rounded-full transition-transform duration-200 motion-reduce:transition-none ${
          checked ? 'translate-x-[1.25rem] bg-accent' : 'translate-x-0 bg-dim'
        }`}
      />
    </button>
  )
}