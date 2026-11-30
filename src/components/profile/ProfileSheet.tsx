import { useCallback, useEffect, useRef, useState } from 'react'
import { CameraIcon, CheckIcon, PencilIcon, TrashIcon, UserIcon } from '@/components/icons-extra'
import { ToolSheet } from '@/components/player/PlayerTools'
import { ProfileAvatar } from '@/components/profile/ProfileAvatar'
import { AVATAR_CHOICES, avatarGradient } from '@/lib/avatars'
import { useT } from '@/lib/i18n'
import { blobToDataUrl, resizeCoverImage } from '@/services/audioMeta'
import { useLocalTracks } from '@/store/localTracks'
import { useProfile } from '@/store/profile'
import { useStats } from '@/store/stats'
import { useUi } from '@/store/ui'
import { useUserPlaylists } from '@/store/userPlaylists'

const FIELD = 'w-full rounded-sm border border-line bg-base px-3 py-2 text-sm text-fg placeholder:text-dim'
const LABEL = 'font-mono text-[11px] uppercase tracking-[0.18em] text-dim'
const AVATAR_SIZE = 'h-20 w-20 rounded-full text-2xl'

function StatCard({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-md border border-line bg-base p-3">
      <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-dim">{label}</p>
      <p className="tnum mt-1.5 text-2xl font-semibold text-fg">{value}</p>
    </div>
  )
}

/** Local profile drawer: identity + listening stats, editable in place. */
export function ProfileSheet() {
  const t = useT()
  const open = useUi((s) => s.profileOpen)
  const closeProfile = useUi((s) => s.closeProfile)

  const name = useProfile((s) => s.name)
  const bio = useProfile((s) => s.bio)
  const avatarId = useProfile((s) => s.avatarId)
  const avatarImage = useProfile((s) => s.avatarImage)
  const plays = useStats((s) => s.plays)
  const playlistCount = useUserPlaylists((s) => s.playlists.length)

  const [editing, setEditing] = useState(false)
  const [draftName, setDraftName] = useState('')
  const [draftBio, setDraftBio] = useState('')
  const [draftAvatarId, setDraftAvatarId] = useState('')
  const [draftImage, setDraftImage] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const nameRef = useRef<HTMLInputElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  const close = useCallback(() => {
    setEditing(false)
    closeProfile()
  }, [closeProfile])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, close])

  useEffect(() => {
    if (editing) nameRef.current?.focus()
  }, [editing])

  const startEdit = () => {
    setDraftName(name)
    setDraftBio(bio)
    setDraftAvatarId(avatarId)
    setDraftImage(avatarImage)
    setEditing(true)
  }

  const save = () => {
    const profile = useProfile.getState()
    profile.setName(draftName)
    profile.setBio(draftBio)
    profile.setAvatarId(draftAvatarId)
    profile.setAvatarImage(draftImage)
    setEditing(false)
  }

  const pickFile = async (file: File | null) => {
    if (!file || !file.type.startsWith('image/')) return
    setBusy(true)
    try {
      const resized = await resizeCoverImage(file, 320, 0.9)
      if (!resized) {
        useLocalTracks.getState().notify('error', t('profile.avatarError'))
        return
      }
      setDraftImage(await blobToDataUrl(resized))
    } catch {
      useLocalTracks.getState().notify('error', t('profile.avatarError'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <ToolSheet open={open} onClose={close} title={t('profile.title')}>
      {editing ? (
        <div className="space-y-5">
          <div className="flex flex-col items-center">
            <ProfileAvatar
              name={draftName}
              avatarId={draftAvatarId}
              avatarImage={draftImage}
              className={AVATAR_SIZE}
              iconSize={32}
            />
          </div>

          <div>
            <p className={LABEL}>{t('profile.avatar')}</p>
            <p className="mt-1 text-xs text-dim">{t('profile.avatarHint')}</p>
            <div className="mt-3 grid grid-cols-5 gap-2.5">
              {AVATAR_CHOICES.map((choice) => {
                const selected = !draftImage && draftAvatarId === choice.id
                return (
                  <button
                    key={choice.id || 'initials'}
                    type="button"
                    aria-pressed={selected}
                    aria-label={choice.id || t('profile.avatar')}
                    onClick={() => {
                      setDraftAvatarId(choice.id)
                      setDraftImage(null)
                    }}
                    className={`grid aspect-square place-items-center rounded-full transition-transform ${
                      selected ? 'ring-2 ring-accent ring-offset-2 ring-offset-raised' : 'opacity-80 hover:opacity-100 active:scale-95'
                    }`}
                    style={{ backgroundImage: avatarGradient(choice.id) }}
                  >
                    {selected ? (
                      <CheckIcon size={18} className="text-white" />
                    ) : choice.id === '' ? (
                      <UserIcon size={18} className="text-white/80" />
                    ) : null}
                  </button>
                )
              })}
            </div>

            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => fileRef.current?.click()}
                className="hairline inline-flex h-9 items-center gap-2 rounded-sm px-3 text-xs text-fg transition-colors hover:bg-raised-2 disabled:opacity-40"
              >
                <CameraIcon size={15} />
                {busy ? t('action.saving') : t('profile.upload')}
              </button>
              {draftImage && (
                <button
                  type="button"
                  onClick={() => setDraftImage(null)}
                  className="hairline inline-flex h-9 items-center gap-2 rounded-sm px-3 text-xs text-dim transition-colors hover:bg-raised-2 hover:text-fg"
                >
                  <TrashIcon size={15} />
                  {t('profile.removePhoto')}
                </button>
              )}
              <input
                ref={fileRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0] ?? null
                  e.target.value = ''
                  void pickFile(file)
                }}
              />
            </div>
          </div>

          <label className="block">
            <span className={LABEL}>{t('profile.name')}</span>
            <input
              ref={nameRef}
              value={draftName}
              maxLength={40}
              placeholder={t('profile.namePlaceholder')}
              onChange={(e) => setDraftName(e.target.value)}
              className={`mt-1.5 ${FIELD}`}
            />
          </label>

          <label className="block">
            <span className={LABEL}>{t('profile.bio')}</span>
            <input
              value={draftBio}
              maxLength={120}
              placeholder={t('profile.bioPlaceholder')}
              onChange={(e) => setDraftBio(e.target.value)}
              className={`mt-1.5 ${FIELD}`}
            />
          </label>

          <div className="flex gap-2">
            <button
              type="button"
              onClick={close}
              className="hairline h-10 flex-1 rounded-md text-sm text-dim transition-colors hover:bg-raised-2 hover:text-fg"
            >
              {t('action.cancel')}
            </button>
            <button
              type="button"
              onClick={save}
              disabled={busy}
              className="h-10 flex-1 rounded-md bg-accent text-sm font-medium text-on-accent transition-transform duration-100 hover:brightness-110 active:scale-[0.98] disabled:opacity-40"
            >
              {t('action.save')}
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-5">
          <div className="flex flex-col items-center text-center">
            <ProfileAvatar
              name={name}
              avatarId={avatarId}
              avatarImage={avatarImage}
              className={AVATAR_SIZE}
              iconSize={32}
            />
            <p className={`mt-3 text-lg font-semibold ${name ? 'text-fg' : 'text-dim'}`}>{name || t('profile.noName')}</p>
            <p className={`mt-1 text-sm ${bio ? 'text-fg' : 'text-dim'}`}>{bio || t('profile.noBio')}</p>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <StatCard label={t('profile.tracksPlayed')} value={plays} />
            <StatCard label={t('profile.savedPlaylists')} value={playlistCount} />
          </div>

          <button
            type="button"
            onClick={startEdit}
            className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-md bg-accent text-sm font-medium text-on-accent transition-transform duration-100 hover:brightness-110 active:scale-[0.98]"
          >
            <PencilIcon size={16} />
            {t('profile.edit')}
          </button>
        </div>
      )}
    </ToolSheet>
  )
}
