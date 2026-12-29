import { onScopeChange, readScopedRaw, writeScopedRaw } from '@/lib/accountScope'
import { setBalanceNode, setMonoNode } from '@/audio/graph'
import { createEmitter, parseJson } from '@/services/trackKeys'

export interface AudioBalanceState {
  /** Fold both channels to mono (soft, gain-compensated). */
  monoEnabled: boolean
  /** Stereo balance -1 (full left) .. 0 (center) .. +1 (full right). */
  balance: number
}

const STORAGE_KEY = 'monolith:audio-balance'
const emitter = createEmitter()
let state: AudioBalanceState | null = null

function clampBalance(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.min(1, Math.max(-1, value))
}

function load(): AudioBalanceState {
  if (state) return state
  const raw = parseJson<Partial<AudioBalanceState>>(readScopedRaw(STORAGE_KEY), {})
  state = {
    monoEnabled: raw.monoEnabled === true,
    balance: clampBalance(typeof raw.balance === 'number' ? raw.balance : 0),
  }
  return state
}

function apply(): void {
  const current = load()
  setMonoNode(current.monoEnabled)
  setBalanceNode(current.balance)
}

function persist(): void {
  writeScopedRaw(STORAGE_KEY, JSON.stringify(load()))
  apply()
  emitter.emit()
}

export function getAudioBalance(): AudioBalanceState {
  return load()
}

export function setMonoEnabled(monoEnabled: boolean): void {
  state = { ...load(), monoEnabled }
  persist()
}

export function setBalance(balance: number): void {
  state = { ...load(), balance: clampBalance(balance) }
  persist()
}

export function resetBalance(): void {
  state = { ...load(), balance: 0 }
  persist()
}

export function subscribeAudioBalance(listener: () => void): () => void {
  return emitter.subscribe(listener)
}

/** Push the persisted balance into the Web Audio graph once it exists. */
export function syncAudioBalance(): void {
  apply()
}

onScopeChange(() => {
  state = null
  apply()
  emitter.emit()
})
