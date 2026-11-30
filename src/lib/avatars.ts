/**
 * Curated avatar set for the local profile. Only the `id` is persisted; the colours are
 * presentation and may change freely without touching stored data.
 */
export interface PresetAvatar {
  id: string
  /** Diagonal gradient stops rendered behind the initials. */
  from: string
  to: string
}

/** Sentinel entry (empty id) that falls back to the initials / neutral swatch. */
export const INITIALS_AVATAR: PresetAvatar = { id: '', from: '#52525B', to: '#27272A' }

export const PRESET_AVATARS: readonly PresetAvatar[] = [
  { id: 'aurora', from: '#8B5CF6', to: '#22D3EE' },
  { id: 'sunset', from: '#F97316', to: '#EC4899' },
  { id: 'mint', from: '#10B981', to: '#06B6D4' },
  { id: 'ember', from: '#EF4444', to: '#F59E0B' },
  { id: 'cobalt', from: '#2563EB', to: '#8B5CF6' },
  { id: 'lime', from: '#84CC16', to: '#14B8A6' },
  { id: 'rose', from: '#F43F5E', to: '#A855F7' },
  { id: 'steel', from: '#64748B', to: '#0EA5E9' },
]

/** Everything selectable in the profile editor, initials fallback first. */
export const AVATAR_CHOICES: readonly PresetAvatar[] = [INITIALS_AVATAR, ...PRESET_AVATARS]

/** CSS background for a curated avatar id; unknown / empty ids get the neutral swatch. */
export function avatarGradient(id: string): string {
  const preset = AVATAR_CHOICES.find((avatar) => avatar.id === id) ?? INITIALS_AVATAR
  return `linear-gradient(135deg, ${preset.from}, ${preset.to})`
}
