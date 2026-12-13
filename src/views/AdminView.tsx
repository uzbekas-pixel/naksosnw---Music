import { useEffect, useMemo, useState, type ChangeEvent, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { SearchIcon } from '@/components/icons'
import { Artwork } from '@/components/player/Artwork'
import { useArtistAvatar } from '@/hooks/useArtistAvatar'
import { useAdminAccess } from '@/lib/adminAccess'
import { artistHref, artistKey, parseArtists } from '@/lib/artists'
import { useT, type TKey } from '@/lib/i18n'
import { blobToDataUrl } from '@/services/audioMeta'
import { publishArtistOverride, publishTrackOverride, uploadArtistAvatar } from '@/services/globalOverrides'
import {
  onOverridesChange,
  readOverrides,
  replaceOverride,
  setGlobalTrackOverride,
  type TrackOverride,
} from '@/services/trackOverrides'
import { useArtistOverrides, type ArtistOverride } from '@/store/artistOverrides'
import { normalize, useLibrary } from '@/store/library'
import type { Track } from '@/data/types'

/** Rows rendered per list; the search box narrows anything beyond that. */
const LIST_LIMIT = 200

const INPUT =
  'w-full rounded-xl border border-line bg-base/50 px-3.5 py-3 text-sm text-fg placeholder:text-dim transition-colors focus:border-accent/60 focus:ring-2 focus:ring-accent/25 focus:outline-none'

type Tab = 'artists' | 'tracks'
type SaveState = { kind: 'idle' } | { kind: 'saving' } | { kind: 'done'; key: TKey; error?: boolean }

/** Resize + recompress an image file to JPEG, at most `maxDimension` px on its longest edge. */
function compressImage(file: File, maxDimension: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    const url = URL.createObjectURL(file)
    img.onload = () => {
      URL.revokeObjectURL(url)
      const scale = Math.min(1, maxDimension / Math.max(img.naturalWidth, img.naturalHeight))
      const canvas = document.createElement('canvas')
      canvas.width = Math.round(img.naturalWidth * scale)
      canvas.height = Math.round(img.naturalHeight * scale)
      const context = canvas.getContext('2d')
      if (!context) return reject(new Error('Could not process the image'))
      context.drawImage(img, 0, 0, canvas.width, canvas.height)
      canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Could not process the image'))), 'image/jpeg', 0.82)
    }
    img.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error('That image could not be processed'))
    }
    img.src = url
  })
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-2 block text-xs font-medium text-dim">{label}</span>
      {children}
    </label>
  )
}

function SearchBox({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) {
  return (
    <div className="relative">
      <SearchIcon size={16} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-dim" />
      <input
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        aria-label={placeholder}
        className={`${INPUT} pl-10`}
      />
    </div>
  )
}

function FilePicker({ busy, onFile }: { busy: boolean; onFile: (file: File) => void }) {
  const t = useT()
  return (
    <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-line bg-base/50 px-3.5 py-3 text-sm text-accent/90 transition-colors hover:bg-fg/[0.05] hover:text-accent">
      <input
        type="file"
        accept="image/*"
        hidden
        disabled={busy}
        onChange={(e: ChangeEvent<HTMLInputElement>) => {
          const file = e.target.files?.[0]
          e.target.value = ''
          if (file) onFile(file)
        }}
      />
      {busy ? t('admin.uploading') : t('admin.chooseFile')}
    </label>
  )
}

function EditorActions({ state, busy, onReset }: { state: SaveState; busy: boolean; onReset: () => void }) {
  const t = useT()
  const saving = state.kind === 'saving' || busy
  return (
    <div className="flex flex-col gap-3 border-t border-line pt-4 sm:flex-row sm:items-center sm:justify-between">
      <p role="status" aria-live="polite" className={`text-xs ${state.kind === 'done' && state.error ? 'text-accent' : 'text-dim'}`}>
        {state.kind === 'done' ? t(state.key) : saving ? t('admin.saving') : ''}
      </p>
      <div className="flex items-center gap-4">
        <button
          type="button"
          onClick={onReset}
          disabled={saving}
          className="text-sm font-medium text-accent/90 transition-colors hover:text-accent disabled:opacity-40"
        >
          {t('admin.reset')}
        </button>
        <button
          type="submit"
          disabled={saving}
          className="inline-flex items-center justify-center rounded-xl bg-accent px-4 py-2.5 text-sm font-medium text-on-accent transition-opacity hover:opacity-90 disabled:opacity-40"
        >
          {t('admin.save')}
        </button>
      </div>
    </div>
  )
}

/** Small circular thumbnail for the artist list: the override photo, else the API lookup. */
function ArtistThumb({ name, imageUrl }: { name: string; imageUrl?: string }) {
  const apiPhoto = useArtistAvatar(name)
  const photo = imageUrl || apiPhoto
  return (
    <span className="h-9 w-9 shrink-0 overflow-hidden rounded-full bg-raised-2">
      {photo && <img src={photo} alt="" draggable={false} className="h-full w-full object-cover object-[center_20%]" />}
    </span>
  )
}

function ArtistEditor({ name, publish }: { name: string; publish: boolean }) {
  const t = useT()
  const key = artistKey(name)
  // Edit only the layer this editor writes, so device-only edits are never published by accident.
  const current = useArtistOverrides((s) => (publish ? s.cloud : s.local)[key])
  const [fields, setFields] = useState({
    displayName: current?.displayName ?? '',
    imageUrl: current?.imageUrl ?? '',
    bio: current?.bio ?? '',
  })
  const [uploading, setUploading] = useState(false)
  const [state, setState] = useState<SaveState>({ kind: 'idle' })
  // A picked photo is previewed as a data URL and only uploaded to public storage on Save.
  const [pending, setPending] = useState<{ blob: Blob; preview: string } | null>(null)

  const onFile = async (file: File) => {
    setUploading(true)
    try {
      const blob = await compressImage(file, 1024)
      const preview = await blobToDataUrl(blob)
      setPending({ blob, preview })
      setFields((f) => ({ ...f, imageUrl: preview }))
      setState({ kind: 'idle' })
    } catch (err) {
      console.warn('[admin] artist image upload failed', err)
      setState({ kind: 'done', key: 'admin.imageFailed', error: true })
    } finally {
      setUploading(false)
    }
  }

  const commit = async (override: ArtistOverride | null) => {
    setState({ kind: 'saving' })
    try {
      if (publish) {
        await publishArtistOverride(key, override)
        useArtistOverrides.getState().setCloudOverride(key, override)
      } else {
        useArtistOverrides.getState().setLocalOverride(key, override)
      }
      setState({ kind: 'done', key: 'admin.saved' })
    } catch (err) {
      console.warn('[admin] could not save artist', err)
      setState({ kind: 'done', key: 'admin.saveFailed', error: true })
    }
  }

  const onSave = async () => {
    let imageUrl = fields.imageUrl.trim()
    if (publish && pending && imageUrl === pending.preview) {
      setState({ kind: 'saving' })
      try {
        imageUrl = await uploadArtistAvatar(key, pending.blob)
      } catch (err) {
        console.warn('[admin] artist image upload failed', err)
        setState({ kind: 'done', key: 'admin.imageFailed', error: true })
        return
      }
      setPending(null)
      setFields((f) => ({ ...f, imageUrl }))
    }
    const override: ArtistOverride = {}
    if (fields.displayName.trim()) override.displayName = fields.displayName.trim()
    if (imageUrl) override.imageUrl = imageUrl
    if (fields.bio.trim()) override.bio = fields.bio.trim()
    void commit(override)
  }

  const onReset = () => {
    setPending(null)
    setFields({ displayName: '', imageUrl: '', bio: '' })
    void commit(null)
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        void onSave()
      }}
      className="space-y-5"
      noValidate
    >
      <div className="flex items-center justify-between gap-3">
        <h2 className="min-w-0 truncate text-sm font-semibold text-fg">
          {t('admin.editArtist')}: {name}
        </h2>
        <Link to={artistHref(name)} className="shrink-0 text-xs text-accent hover:opacity-80">
          {t('admin.openArtist')}
        </Link>
      </div>
      <Field label={t('admin.displayName')}>
        <input
          value={fields.displayName}
          onChange={(e) => setFields((f) => ({ ...f, displayName: e.target.value }))}
          placeholder={name}
          className={INPUT}
        />
      </Field>
      <div className="space-y-2">
        <Field label={t('admin.photoUrl')}>
          <input
            value={fields.imageUrl.startsWith('data:') ? '' : fields.imageUrl}
            onChange={(e) => setFields((f) => ({ ...f, imageUrl: e.target.value }))}
            placeholder={t('admin.photoUrlPlaceholder')}
            className={INPUT}
          />
        </Field>
        <FilePicker busy={uploading} onFile={(file) => void onFile(file)} />
        {fields.imageUrl && (
          <div className="flex items-end gap-3">
            <img
              src={fields.imageUrl}
              alt=""
              draggable={false}
              className="h-32 w-32 rounded-xl border border-line object-cover object-[center_20%]"
            />
            <button
              type="button"
              onClick={() => {
                setPending(null)
                setFields((f) => ({ ...f, imageUrl: '' }))
              }}
              className="text-xs text-dim transition-colors hover:text-accent"
            >
              {t('action.clear')}
            </button>
          </div>
        )}
      </div>
      <Field label={t('admin.bio')}>
        <textarea
          value={fields.bio}
          onChange={(e) => setFields((f) => ({ ...f, bio: e.target.value }))}
          rows={5}
          placeholder={t('admin.bioPlaceholder')}
          className={`${INPUT} resize-y`}
        />
      </Field>
      <EditorActions state={state} busy={uploading} onReset={onReset} />
    </form>
  )
}

/** The override layer this editor writes: the shared one when publishing, else this device's. */
function readLayer(id: string, publish: boolean): TrackOverride {
  const { global, local } = readOverrides(id)
  return (publish ? global : local) ?? {}
}

function TrackEditor({ track, publish }: { track: Track; publish: boolean }) {
  const t = useT()
  const [fields, setFields] = useState(() => {
    const layer = readLayer(track.id, publish)
    return { title: layer.title ?? '', artist: layer.artist ?? '', cover: layer.cover ?? '' }
  })
  const [uploading, setUploading] = useState(false)
  const [state, setState] = useState<SaveState>({ kind: 'idle' })

  // Covers are stored as small data URLs: the player never fetches remote artwork (see Artwork.tsx).
  const onFile = async (file: File) => {
    setUploading(true)
    try {
      const cover = await blobToDataUrl(await compressImage(file, 512))
      setFields((f) => ({ ...f, cover }))
      setState({ kind: 'idle' })
    } catch (err) {
      console.warn('[admin] cover processing failed', err)
      setState({ kind: 'done', key: 'admin.imageFailed', error: true })
    } finally {
      setUploading(false)
    }
  }

  const commit = async (override: TrackOverride | null) => {
    setState({ kind: 'saving' })
    try {
      if (publish) {
        await publishTrackOverride(track.id, override)
        setGlobalTrackOverride(track.id, override)
      } else {
        replaceOverride(track.id, override)
      }
      setState({ kind: 'done', key: 'admin.saved' })
    } catch (err) {
      console.warn('[admin] could not save track', err)
      setState({ kind: 'done', key: 'admin.saveFailed', error: true })
    }
  }

  const onSave = () => {
    const override: TrackOverride = {}
    if (fields.title.trim()) override.title = fields.title.trim()
    if (fields.artist.trim()) override.artist = fields.artist.trim()
    if (fields.cover) override.cover = fields.cover
    void commit(override)
  }

  const onReset = () => {
    setFields({ title: '', artist: '', cover: '' })
    void commit(null)
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        onSave()
      }}
      className="space-y-5"
      noValidate
    >
      <h2 className="truncate text-sm font-semibold text-fg">{t('admin.editTrack')}</h2>
      <Field label={t('admin.trackTitle')}>
        <input
          value={fields.title}
          onChange={(e) => setFields((f) => ({ ...f, title: e.target.value }))}
          placeholder={track.title}
          className={INPUT}
        />
      </Field>
      <Field label={t('admin.trackArtist')}>
        <input
          value={fields.artist}
          onChange={(e) => setFields((f) => ({ ...f, artist: e.target.value }))}
          placeholder={track.artist}
          className={INPUT}
        />
      </Field>
      <div className="space-y-2">
        <span className="block text-xs font-medium text-dim">{t('admin.cover')}</span>
        <FilePicker busy={uploading} onFile={(file) => void onFile(file)} />
        {fields.cover && (
          <div className="flex items-center gap-3">
            <img src={fields.cover} alt="" draggable={false} className="h-20 w-20 rounded-md border border-line object-cover" />
            <button
              type="button"
              onClick={() => setFields((f) => ({ ...f, cover: '' }))}
              className="text-xs text-dim transition-colors hover:text-accent"
            >
              {t('action.clear')}
            </button>
          </div>
        )}
      </div>
      <EditorActions state={state} busy={uploading} onReset={onReset} />
    </form>
  )
}

function ListButton({ selected, onClick, children }: { selected: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <li>
      <button
        type="button"
        onClick={onClick}
        aria-current={selected || undefined}
        className={`flex w-full items-center gap-3 rounded-md px-2.5 py-2 text-left transition-colors hover:bg-raised-2 ${
          selected ? 'bg-accent/[0.08]' : ''
        }`}
      >
        {children}
      </button>
    </li>
  )
}

function EditedBadge() {
  const t = useT()
  return <span className="shrink-0 rounded-full bg-accent/15 px-2 py-0.5 text-[10px] font-medium text-accent">{t('admin.edited')}</span>
}

function ArtistsPanel({ publish }: { publish: boolean }) {
  const t = useT()
  const tracks = useLibrary((s) => s.tracks)
  const overrides = useArtistOverrides((s) => s.artistOverrides)
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState<string | null>(null)

  const artists = useMemo(() => {
    const byKey = new Map<string, string>()
    for (const track of tracks) {
      for (const name of parseArtists(track.artist)) {
        const key = artistKey(name)
        if (key && !byKey.has(key)) byKey.set(key, name)
      }
    }
    return [...byKey.values()].sort((a, b) => a.localeCompare(b))
  }, [tracks])

  const visible = useMemo(() => {
    const q = normalize(query)
    const list = q ? artists.filter((name) => normalize(`${name} ${overrides[artistKey(name)]?.displayName ?? ''}`).includes(q)) : artists
    return list.slice(0, LIST_LIMIT)
  }, [artists, overrides, query])

  // Artists that only appear in online search are not in the library: let the typed name be edited.
  const typed = query.trim()
  const typedKey = artistKey(typed)
  const typedIsNew =
    !!typedKey &&
    !artists.some((name) => artistKey(name) === typedKey || artistKey(overrides[artistKey(name)]?.displayName ?? '') === typedKey)

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
      <div className="space-y-3">
        <SearchBox value={query} onChange={setQuery} placeholder={t('admin.searchArtists')} />
        {typedIsNew && (
          <ul>
            <ListButton selected={selected === typed} onClick={() => setSelected(typed)}>
              <ArtistThumb name={typed} imageUrl={overrides[artistKey(typed)]?.imageUrl} />
              <span className="min-w-0 flex-1 truncate text-sm text-fg">
                {t('admin.editArtist')}: {typed}
              </span>
            </ListButton>
          </ul>
        )}
        {visible.length === 0 && !typedIsNew ? (
          <p className="py-6 text-sm text-dim">{t('admin.noResults')}</p>
        ) : (
          <ul className="max-h-[60dvh] space-y-0.5 overflow-y-auto">
            {visible.map((name) => {
              const override = overrides[artistKey(name)]
              return (
                <ListButton key={name} selected={selected === name} onClick={() => setSelected(name)}>
                  <ArtistThumb name={name} imageUrl={override?.imageUrl} />
                  <span className="min-w-0 flex-1 truncate text-sm text-fg">{override?.displayName ?? name}</span>
                  {override && <EditedBadge />}
                </ListButton>
              )
            })}
          </ul>
        )}
      </div>
      <div className="hairline rounded-md bg-raised/40 p-5">
        {selected ? (
          <ArtistEditor key={`${selected}|${publish}`} name={selected} publish={publish} />
        ) : (
          <p className="text-sm text-dim">{t('admin.selectArtist')}</p>
        )}
      </div>
    </div>
  )
}

function TracksPanel({ publish }: { publish: boolean }) {
  const t = useT()
  const tracks = useLibrary((s) => s.tracks)
  const index = useLibrary((s) => s.searchIndex)
  const [query, setQuery] = useState('')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  // Overrides live outside React; bump a counter so the "edited" badges follow every save.
  const [revision, setRevision] = useState(0)
  useEffect(() => onOverridesChange(() => setRevision((n) => n + 1)), [])

  // Only catalogue (library.json) tracks are managed: imported and saved-from-search tracks are
  // each listener's own copies, edited from their track menu.
  const manageable = useMemo(() => tracks.filter((track) => !track.local && !track.online), [tracks])

  const visible = useMemo(() => {
    const words = query.split(/\s+/).map(normalize).filter(Boolean)
    const list = words.length ? manageable.filter((track) => words.every((w) => (index[track.id] ?? '').includes(w))) : manageable
    return list.slice(0, LIST_LIMIT)
  }, [manageable, index, query])

  const selected = selectedId ? manageable.find((track) => track.id === selectedId) : undefined

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
      <div className="space-y-3">
        <SearchBox value={query} onChange={setQuery} placeholder={t('admin.searchTracks')} />
        {visible.length === 0 ? (
          <p className="py-6 text-sm text-dim">{t('admin.noResults')}</p>
        ) : (
          <ul className="max-h-[60dvh] space-y-0.5 overflow-y-auto" data-revision={revision}>
            {visible.map((track) => {
              const { global, local } = readOverrides(track.id)
              return (
                <ListButton key={track.id} selected={selectedId === track.id} onClick={() => setSelectedId(track.id)}>
                  <Artwork track={track} className="h-9 w-9 shrink-0" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm text-fg">{track.title}</span>
                    <span className="block truncate text-xs text-dim">{track.artist}</span>
                  </span>
                  {(global || local) && <EditedBadge />}
                </ListButton>
              )
            })}
          </ul>
        )}
      </div>
      <div className="hairline rounded-md bg-raised/40 p-5">
        {selected ? (
          <TrackEditor key={`${selected.id}|${publish}`} track={selected} publish={publish} />
        ) : (
          <p className="text-sm text-dim">{t('admin.selectTrack')}</p>
        )}
      </div>
    </div>
  )
}

/** The Admin Panel at `/admin`. Reached only through `AdminRoute`, which enforces access. */
export function AdminView() {
  const t = useT()
  const { canPublish } = useAdminAccess()
  const [tab, setTab] = useState<Tab>('artists')

  const tabs: { id: Tab; label: string }[] = [
    { id: 'artists', label: t('admin.tab.artists') },
    { id: 'tracks', label: t('admin.tab.tracks') },
  ]

  return (
    <section className="space-y-6 pb-10 pt-5">
      <header>
        <h1 className="text-2xl font-semibold text-fg">{t('admin.title')}</h1>
        <p className="mt-1 text-sm text-dim">{t('admin.subtitle')}</p>
        <p
          className={`mt-4 rounded-md px-3.5 py-2.5 text-xs leading-relaxed ${
            canPublish ? 'bg-accent/10 text-accent' : 'hairline bg-raised/40 text-dim'
          }`}
        >
          {canPublish ? t('admin.publishMode') : t('admin.localMode')}
        </p>
      </header>

      <div role="tablist" aria-label={t('admin.title')} className="flex gap-2">
        {tabs.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={tab === item.id}
            onClick={() => setTab(item.id)}
            className={`rounded-full px-4 py-2 text-sm font-medium transition-colors ${
              tab === item.id ? 'bg-accent text-on-accent' : 'hairline bg-raised/40 text-fg hover:bg-raised-2'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {tab === 'artists' ? <ArtistsPanel publish={canPublish} /> : <TracksPanel publish={canPublish} />}
    </section>
  )
}
