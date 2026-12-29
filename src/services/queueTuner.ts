import { normalizeCoreTitle } from '@/services/trackMetadata'
import { chainFrom } from '@/services/trackChains'
import { usePlayer } from '@/store/player'
import type { Track } from '@/data/types'

/**
 * Non-destructive "vibe" reorder of the upcoming queue. The playing track is never touched, the
 * original upcoming order is snapshotted so the slider at center restores it exactly, and any
 * locked track chain stays adjacent as one block.
 */

const CALM_CUES =
  /\b(?:love|slow|acoustic|piano|lullaby|chill|soft|sad|dream|night|moon|rain|calm|romance|soul|sleep|ocean|wave|quiet|gentle|nostalg|melanchol)\b|нежн|медляк|тих|колыбель|лирик|роман|груст|спокой|сон|ноч/i
const ENERGETIC_CUES =
  /\b(?:dance|party|remix|club|rock|metal|punk|upbeat|fast|trap|phonk|house|edm|bass|energy|hit|banger|alive|jump|run|fire|power|workout|drums|electric|hype|wild|summer|loud|turbo)\b|танц|пляс|рэп|хип-хоп|энерг|бодр|драйв|весел|клубн/i

function stableHash(text: string): number {
  let hash = 0
  for (let i = 0; i < text.length; i++) hash = (hash * 31 + text.charCodeAt(i)) >>> 0
  return hash
}

/** Energy score 0 (calm) .. 1 (energetic), from title, artist, duration and online hints. */
export function trackEnergy(track: Track): number {
  const text = `${normalizeCoreTitle(track.title)} ${track.artist}`
  let score = 0.5
  if (CALM_CUES.test(text)) score -= 0.35
  if (ENERGETIC_CUES.test(text)) score += 0.35
  // Long tracks lean calm, very short tracks lean energetic.
  if (track.duration && track.duration > 0) {
    if (track.duration >= 330) score -= 0.12
    else if (track.duration <= 150) score += 0.12
  }
  if (track.online) score += 0.05
  if (track.local) score -= 0.03
  // Deterministic tiny jitter so equal-energy tracks keep a stable order.
  score += (stableHash(track.id) % 100) / 2000
  return Math.min(1, Math.max(0, score))
}

interface TunerState {
  baselineKey: string
  original: number[]
  lastApplied: number[]
}

let tuner: TunerState | null = null

const sameList = (a: number[], b: number[]) => a.length === b.length && a.every((value, i) => value === b[i])

interface Block {
  indices: number[]
  energy: number
  order: number
}

function buildBlocks(queue: Track[], upcoming: number[]): Block[] {
  const used = new Set<number>()
  const blocks: Block[] = []
  for (let i = 0; i < upcoming.length; i++) {
    const index = upcoming[i]
    if (used.has(index)) continue
    used.add(index)
    let member = queue[index]
    const indices = [index]
    // Pull the chained target directly after its source so the locked link stays intact.
    for (let guard = 0; guard < 8 && member; guard++) {
      const targetId = chainFrom(member)?.toTrackId
      if (!targetId) break
      const targetIndex = upcoming.find((candidate) => !used.has(candidate) && queue[candidate]?.id === targetId)
      if (targetIndex === undefined) break
      indices.push(targetIndex)
      used.add(targetIndex)
      member = queue[targetIndex]
    }
    const energy = indices.reduce((sum, idx) => sum + trackEnergy(queue[idx]), 0) / indices.length
    blocks.push({ indices, energy, order: i })
  }
  return blocks
}

/**
 * Tune the upcoming queue. `vibe` is -1 (calmer), 0 (as is, restores the snapshot) or +1 (livelier).
 * Returns false when there is nothing to tune.
 */
export function tuneUpcomingQueue(vibe: number): boolean {
  const { queue, order, pos, current } = usePlayer.getState()
  if (!current || pos < 0 || pos + 1 >= order.length) return false
  const upcoming = order.slice(pos + 1)
  const clamped = Math.min(1, Math.max(-1, Number.isFinite(vibe) ? vibe : 0))

  // A different upcoming sequence means the queue changed since our last tuning: rebaseline.
  if (!tuner || !sameList(tuner.lastApplied, upcoming)) {
    tuner = { baselineKey: `${current.id}:${upcoming.join(',')}`, original: [...upcoming], lastApplied: [...upcoming] }
  }

  if (Math.abs(clamped) < 0.01) {
    if (sameList(tuner.original, upcoming)) return false
    const nextOrder = [...order.slice(0, pos + 1), ...tuner.original]
    tuner.lastApplied = [...tuner.original]
    usePlayer.setState({ order: nextOrder })
    return true
  }

  const blocks = buildBlocks(queue, upcoming)
  const weight = Math.abs(clamped)
  const count = Math.max(1, blocks.length - 1)
  const sorted = blocks
    .map((block) => {
      const originalNorm = block.order / count
      // Positive vibe puts energetic blocks first; negative puts calm blocks first.
      const energyTerm = clamped > 0 ? 1 - block.energy : block.energy
      return { block, key: energyTerm * weight + originalNorm * (1 - weight) }
    })
    .sort((a, b) => a.key - b.key || a.block.order - b.block.order)
    .map((entry) => entry.block)

  const tuned = sorted.flatMap((block) => block.indices)
  // Every upcoming index must appear exactly once; otherwise fall back to the original order.
  if (tuned.length !== upcoming.length || new Set(tuned).size !== upcoming.length) return false
  const nextOrder = [...order.slice(0, pos + 1), ...tuned]
  tuner.lastApplied = [...tuned]
  usePlayer.setState({ order: nextOrder })
  return true
}

/** Reset the tuner snapshot (e.g. when the queue sheet closes). */
export function resetQueueTuner(): void {
  tuner = null
}
