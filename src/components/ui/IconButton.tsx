import type { ButtonHTMLAttributes, ReactNode } from 'react'

interface IconButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> {
  label: string
  /** Toggled-on state: amber icon plus a small LED dot underneath. */
  active?: boolean
  /** Amber icon without the LED dot (e.g. a liked heart). */
  tone?: 'default' | 'accent'
  size?: 'sm' | 'md' | 'lg'
  children: ReactNode
}

const SIZES = { sm: 'h-8 w-8', md: 'h-10 w-10', lg: 'h-12 w-12' } as const

export function IconButton({
  label,
  active = false,
  tone = 'default',
  size = 'md',
  className = '',
  children,
  ...rest
}: IconButtonProps) {
  const color = active || tone === 'accent' ? 'text-accent' : 'text-dim hover:text-fg'
  const led = active
    ? 'after:absolute after:bottom-1 after:left-1/2 after:h-[3px] after:w-[3px] after:-translate-x-1/2 after:rounded-full after:bg-accent'
    : ''
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={`relative grid shrink-0 touch-manipulation place-items-center rounded-sm transition-colors duration-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80 disabled:opacity-40 ${SIZES[size]} ${color} ${led} ${className}`}
      {...rest}
    >
      {children}
    </button>
  )
}