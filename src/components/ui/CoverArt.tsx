import { useMemo } from 'react'
import type { ReactNode } from 'react'

type Rng = () => number
interface Palette { bg: string; fg: string; accent: string }
type Pattern = (rng: Rng, p: Palette) => ReactNode[]

/** Fallback tint for the generated covers; callers can override it (see the `accent` prop). */
const DEFAULT_ACCENT = '#3B82F6'

/**
 * Palettes stay strictly within the blue / white / dark monochrome family. Each is a function of
 * the accent, so a cover can be tinted with the active theme accent instead of the built-in blue.
 */
const PALETTES: readonly ((accent: string) => Palette)[] = [
  (accent) => ({ bg: '#18181B', fg: '#F4F4F5', accent }),
  (accent) => ({ bg: '#F4F4F5', fg: '#0E0E10', accent }),
  (accent) => ({ bg: accent, fg: '#0E0E10', accent: '#F4F4F5' }),
  (accent) => ({ bg: '#0E0E10', fg: '#A1A1AA', accent }),
  () => ({ bg: '#26262B', fg: '#F4F4F5', accent: '#A1A1AA' }),
]

// FNV-1a string hash -> mulberry32 PRNG: same seed, same artwork, forever.
function hash(input: string): number {
  let h = 2166136261
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return h >>> 0
}

function mulberry32(seed: number): Rng {
  let a = seed | 0
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const int = (rng: Rng, min: number, max: number) => min + Math.floor(rng() * (max - min + 1))
function pick<T>(rng: Rng, items: readonly T[]): T {
  return items[Math.floor(rng() * items.length)]
}

const dots: Pattern = (rng, p) => {
  const n = int(rng, 4, 7)
  const cell = 100 / n
  const highlights = new Set<number>()
  const wanted = int(rng, 1, 3)
  while (highlights.size < wanted) highlights.add(int(rng, 0, n * n - 1))
  const nodes: ReactNode[] = []
  for (let i = 0; i < n * n; i++) {
    const cx = ((i % n) + 0.5) * cell
    const cy = (Math.floor(i / n) + 0.5) * cell
    const r = cell * (0.1 + rng() * 0.32)
    nodes.push(<circle key={i} cx={cx} cy={cy} r={r} fill={highlights.has(i) ? p.accent : p.fg} />)
  }
  return nodes
}

const rings: Pattern = (rng, p) => {
  const cx = pick(rng, [30, 50, 70])
  const cy = pick(rng, [30, 50, 70])
  const count = int(rng, 3, 6)
  const gap = int(rng, 7, 11)
  const nodes: ReactNode[] = []
  for (let i = 1; i <= count; i++) {
    nodes.push(<circle key={i} cx={cx} cy={cy} r={gap * i} fill="none" stroke={p.fg} strokeWidth={1.4} />)
  }
  nodes.push(<circle key="core" cx={cx} cy={cy} r={gap * 0.6} fill={p.accent} />)
  return nodes
}

const wave: Pattern = (rng, p) => {
  const n = int(rng, 14, 22)
  const w = 100 / n
  const highlight = int(rng, 0, n - 1)
  let h = 30 + rng() * 30
  const nodes: ReactNode[] = []
  for (let i = 0; i < n; i++) {
    h = Math.min(86, Math.max(8, h + (rng() - 0.5) * 44))
    nodes.push(
      <rect key={i} x={i * w + w * 0.3} y={50 - h / 2} width={w * 0.4} height={h} fill={i === highlight ? p.accent : p.fg} />,
    )
  }
  return nodes
}

const tiles: Pattern = (rng, p) => {
  const n = pick(rng, [3, 4])
  const c = 100 / n
  const nodes: ReactNode[] = []
  for (let row = 0; row < n; row++) {
    for (let col = 0; col < n; col++) {
      const kind = int(rng, 0, 4)
      const rot = int(rng, 0, 3)
      const fill = rng() < 0.16 ? p.accent : p.fg
      const x = col * c
      const y = row * c
      const cx = x + c / 2
      const cy = y + c / 2
      const key = `${row}-${col}`
      const transform = `rotate(${rot * 90} ${cx} ${cy})`
      switch (kind) {
        case 1: // quarter disc
          nodes.push(<path key={key} d={`M${x} ${y}h${c}a${c} ${c} 0 0 1 ${-c} ${c}z`} transform={transform} fill={fill} />)
          break
        case 2: // half disc
          nodes.push(<path key={key} d={`M${x} ${y + c}a${c / 2} ${c / 2} 0 0 1 ${c} 0z`} transform={transform} fill={fill} />)
          break
        case 3:
          nodes.push(<circle key={key} cx={cx} cy={cy} r={c * 0.36} fill={fill} />)
          break
        case 4:
          nodes.push(<rect key={key} x={x + c * 0.2} y={y + c * 0.2} width={c * 0.6} height={c * 0.6} fill={fill} />)
          break
        default: // empty cell
          break
      }
    }
  }
  return nodes
}

const stripes: Pattern = (rng, p) => {
  const n = int(rng, 5, 9)
  const h = 100 / n
  const highlight = int(rng, 0, n - 1)
  const nodes: ReactNode[] = []
  for (let i = 0; i < n; i++) {
    const w = 18 + rng() * 70
    nodes.push(<rect key={i} x={10} y={i * h + h * 0.22} width={w} height={h * 0.56} fill={i === highlight ? p.accent : p.fg} />)
  }
  return nodes
}

const dial: Pattern = (rng, p) => {
  const ticks = int(rng, 24, 36)
  const start = -225
  const sweep = 270
  const needle = start + rng() * sweep
  const polar = (deg: number, r: number) => {
    const a = (deg * Math.PI) / 180
    return [50 + Math.cos(a) * r, 50 + Math.sin(a) * r] as const
  }
  const nodes: ReactNode[] = []
  for (let i = 0; i <= ticks; i++) {
    const deg = start + (sweep * i) / ticks
    const long = i % 4 === 0
    const [x1, y1] = polar(deg, 40)
    const [x2, y2] = polar(deg, long ? 31 : 35)
    nodes.push(<line key={i} x1={x1} y1={y1} x2={x2} y2={y2} stroke={p.fg} strokeWidth={long ? 1.8 : 1} />)
  }
  const [nx, ny] = polar(needle, 26)
  nodes.push(<line key="needle" x1={50} y1={50} x2={nx} y2={ny} stroke={p.accent} strokeWidth={2.4} strokeLinecap="round" />)
  nodes.push(<circle key="hub" cx={50} cy={50} r={4.5} fill={p.accent} />)
  return nodes
}

const PATTERNS: readonly Pattern[] = [dots, rings, wave, tiles, stripes, dial]

export function CoverArt({
  seed,
  accent = DEFAULT_ACCENT,
  className = '',
}: {
  seed: string
  /** Accent tint for the generated artwork; defaults to the built-in blue. */
  accent?: string
  className?: string
}) {
  const art = useMemo(() => {
    const rng = mulberry32(hash(seed || 'monolith'))
    const palette = pick(rng, PALETTES)(accent)
    const pattern = pick(rng, PATTERNS)
    return { palette, nodes: pattern(rng, palette) }
  }, [seed, accent])

  return (
    <svg viewBox="0 0 100 100" preserveAspectRatio="xMidYMid slice" aria-hidden="true" className={`block ${className}`}>
      <rect width="100" height="100" fill={art.palette.bg} />
      {art.nodes}
    </svg>
  )
}