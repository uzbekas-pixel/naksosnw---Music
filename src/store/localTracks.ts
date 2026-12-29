import { create } from 'zustand'
import { currentScope, isGuestScope, onScopeChange } from '@/lib/accountScope'
import { canPublishGlobally } from '@/lib/adminAccess'
import { blobToDataUrl, extractMetadata, isAudioFile, mimeFor, resizeCoverImage, unsupportedReason } from '@/services/audioMeta'
import { t, tCount } from '@/lib/i18n'
import {
  deleteLocalTrack,
  getAllLocalTracks,
  isLocalDbSupported,
  patchLocalTrack,
  putLocalTrack,
  recoverLegacyLocalTracks,
  resetLocalDbConnection,
} from '@/services/localAudioDb'
import type { LocalTrackRecord } from '@/services/localAudioDb'
import { resolveImport } from '@/services/discovery'
import { claimLyricHint } from '@/services/lyricHint'
import { setOverride } from '@/services/trackOverrides'
import { useLibrary } from '@/store/library'
import { useLikes } from '@/store/likes'
import { useOnlineTracks } from '@/store/onlineTracks'
import { usePlayer } from '@/store/player'
import { useUserPlaylists } from '@/store/userPlaylists'
import type { Track } from '@/data/types'

export interface ImportNotice {
  id: number
  tone: 'ok' | 'warn' | 'error'
  message: string
  details: string[]
}

export interface TrackMetadataPatch {
  title?: string
  artist?: string
  /** New cover image, or `null` to fall back to the built-in cover. */
  coverBlob?: Blob | File | null
}

interface LocalTracksState {
  supported: boolean
  importing: { done: number; total: number; current: string } | null
  notice: ImportNotice | null
  init: () => Promise<void>
  importFiles: (files: File[]) => Promise<void>
  /** Resolve a pasted playlist link / search query and queue the discovered tracks into the library. */
  importFromUrl: (input: string) => Promise<void>
  /** Abort an in-progress import; tracks already added stay, the rest are reported as cancelled. */
  cancelImport: () => void
  remove: (id: string) => Promise<void>
  updateTrackMetadata: (trackId: string, patch: TrackMetadataPatch) => Promise<void>
  /** The app's shared transient toast, also used for playback notices (see audio/outputGuard). */
  notify: (tone: ImportNotice['tone'], message: string, details?: string[]) => void
  dismissNotice: () => void
}

const records = new Map<string, LocalTrackRecord>()
const objectUrls = new Map<string, { audio: string; cover?: string }>()
let initStarted = false
let noticeSeq = 0
let lastStamp = 0
/** Set by `cancelImport`; the import loop checks it between (and around) each awaited step. */
let importCancelled = false

/** Let the import summary toast (≈5s) finish before the one-time tip replaces it. */
const LYRIC_HINT_DELAY_MS = 5200

const stamp = () => (lastStamp = Math.max(Date.now(), lastStamp + 1))

function newId(): string {
  const uuid =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`
  return `local-${uuid}`
}

/**
 * Object URLs are created once per session per track, so `track.src` stays stable while playing.
 * A corrupt or incomplete stored record (missing id / title / artist / audio blob) is skipped and
 * logged instead of failing the whole load, so every other imported track stays visible.
 */
function attach(rec: LocalTrackRecord): boolean {
  try {
    if (
      !rec ||
      typeof rec.id !== 'string' ||
      !rec.id ||
      typeof rec.title !== 'string' ||
      typeof rec.artist !== 'string' ||
      !(rec.audio instanceof Blob)
    ) {
      console.warn('[local] skipped an unreadable stored track record', rec && typeof rec.id === 'string' ? rec.id : '')
      return false
    }
    const audio = URL.createObjectURL(rec.audio)
    let cover: string | undefined
    if (rec.cover instanceof Blob) {
      try {
        cover = URL.createObjectURL(rec.cover)
      } catch {
        cover = undefined // a broken cover must not hide the playable audio
      }
    }
    records.set(rec.id, rec)
    objectUrls.set(rec.id, { audio, cover })
    return true
  } catch (err) {
    console.warn('[local] skipped an unreadable stored track record', err)
    return false
  }
}

function toTrack(rec: LocalTrackRecord): Track | null {
  const urls = objectUrls.get(rec.id)
  if (!urls) return null
  return {
    id: rec.id,
    title: rec.title,
    artist: rec.artist,
    duration: rec.duration > 0 ? rec.duration : undefined,
    src: urls.audio,
    artwork: urls.cover,
    local: true,
    addedAt: rec.addedAt,
  }
}

/** Oldest first, so tracks appear in the order you added them. */
function publish() {
  const tracks = Array.from(records.values())
    .sort((a, b) => a.addedAt - b.addedAt)
    .map(toTrack)
    .filter((t): t is Track => t !== null)
  useLibrary.getState().setLocalTracks(tracks)
}

/** Swap just the cover object URL, leaving the (still playing) audio URL untouched. */
function updateCoverUrl(id: string, cover?: Blob) {
  const urls = objectUrls.get(id)
  if (!urls) return
  if (urls.cover) URL.revokeObjectURL(urls.cover)
  if (cover) urls.cover = URL.createObjectURL(cover)
  else delete urls.cover
}

/** Push an edited track into the player so the UI (and the lock screen) reflect it right away. */
function syncPlayingTrack(track: Track) {
  const { queue, current } = usePlayer.getState()
  const inQueue = queue.some((t) => t.id === track.id)
  if (current?.id !== track.id && !inQueue) return
  usePlayer.setState({
    current: current?.id === track.id ? track : current,
    queue: inQueue ? queue.map((t) => (t.id === track.id ? track : t)) : queue,
  })
}

async function buildRecord(file: File): Promise<LocalTrackRecord> {
  const meta = await extractMetadata(file)
  const mime = mimeFor(file)
  return {
    id: newId(),
    title: meta.title,
    artist: meta.artist,
    duration: meta.duration,
    mime,
    size: file.size,
    fileName: file.name,
    addedAt: stamp(),
    audio: file.slice(0, file.size, mime), // lazy view with an explicit type; no copy in memory
    cover: meta.cover,
  }
}

/** Stop playback of, and purge from the queue, a track that is about to disappear. */
function detachFromPlayer(id: string) {
  const player = usePlayer.getState()
  const { queue, order, pos, current } = player
  if (!queue.some((t) => t.id === id)) return

  if (current?.id === id) {
    if (pos + 1 < order.length) {
      player.next()
    } else {
      player.pause()
      usePlayer.setState({ queue: [], order: [], pos: -1, current: null, status: 'idle', loading: false, context: null })
      return
    }
  }

  const s = usePlayer.getState()
  const removed = new Set<number>()
  s.queue.forEach((t, i) => {
    if (t.id === id) removed.add(i)
  })
  const remap = (i: number) => {
    let shift = 0
    removed.forEach((r) => {
      if (r < i) shift++
    })
    return i - shift
  }
  usePlayer.setState({
    queue: s.queue.filter((_, i) => !removed.has(i)),
    order: s.order.filter((qi) => !removed.has(qi)).map(remap),
    pos: s.order.slice(0, s.pos).filter((qi) => !removed.has(qi)).length,
  })
}

/** Drop every in-memory imported record and object URL, and publish an empty local library. */
function clearLocalState(): void {
  records.clear()
  for (const urls of objectUrls.values()) {
    URL.revokeObjectURL(urls.audio)
    if (urls.cover) URL.revokeObjectURL(urls.cover)
  }
  objectUrls.clear()
  publish()
}

/** Load the imported tracks of the active account scope from its own IndexedDB database. */
async function reloadLocalTracks(setSupported: (supported: boolean) => void): Promise<void> {
  const scope = currentScope()
  const guest = isGuestScope()
  resetLocalDbConnection()
  clearLocalState()
  if (!isLocalDbSupported()) return
  try {
    let stored = await getAllLocalTracks()
    // An account switch happened while IndexedDB was opening: drop the stale result.
    if (scope !== currentScope()) return
    // Existing signed-in accounts with no scoped rows yet recover pre-scope imports once.
    if (stored.length === 0 && !guest) {
      const recovered = await recoverLegacyLocalTracks(scope)
      if (scope !== currentScope()) return
      if (recovered.length > 0) stored = await getAllLocalTracks()
      if (scope !== currentScope()) return
    }
    stored.forEach(attach)
    publish()
  } catch (err) {
    if (scope !== currentScope()) return
    console.error('[local] could not read stored tracks', err)
    setSupported(false)
  }
}

export const useLocalTracks = create<LocalTracksState>((set, get) => {
  const notify = (tone: ImportNotice['tone'], message: string, details: string[] = []) =>
    set({ notice: { id: ++noticeSeq, tone, message, details } })

  return {
    supported: isLocalDbSupported(),
    importing: null,
    notice: null,
    notify,

    init: async () => {
      if (initStarted) return
      initStarted = true
      if (!get().supported) return
      try {
        const scope = currentScope()
        const stored = await getAllLocalTracks()
        // Discard a result that belongs to a previous account scope.
        if (scope !== currentScope()) return
        stored.forEach(attach)
        publish()
      } catch (err) {
        console.error('[local] could not read stored tracks', err)
        set({ supported: false }) // e.g. Safari private mode: hide the import UI
      }
    },

    importFiles: async (files) => {
      if (!get().supported || files.length === 0) return
      if (get().importing) {
        notify('warn', t('import.alreadyRunning'))
        return
      }

      const skipped: { name: string; reason: string }[] = []
      const candidates: File[] = []
      for (const file of files) {
        // Audio-only filter: voice memos and other non-audio files are dropped here, and the toast
        // below explains why — so a mis-picked file never reaches the library.
        if (!isAudioFile(file)) skipped.push({ name: file.name, reason: t('import.notAudio') })
        else candidates.push(file)
      }

      importCancelled = false

      // Ask the browser not to evict our storage under pressure (best effort).
      void navigator.storage?.persist?.()

      // Mark every file we bail out of (from `from` onwards) as cancelled rather than dropping it
      // silently, so the summary stays honest about what did and didn't land.
      const skipCancelled = (from: number) => {
        for (const rest of candidates.slice(from)) skipped.push({ name: rest.name, reason: t('import.cancelled') })
      }

      let added = 0
      let cancelled = false
      for (let i = 0; i < candidates.length; i++) {
        if (importCancelled) {
          cancelled = true
          skipCancelled(i)
          break
        }
        const file = candidates[i]
        set({ importing: { done: i, total: candidates.length, current: file.name } })
        try {
          const duplicate = Array.from(records.values()).some((r) => r.fileName === file.name && r.size === file.size)
          if (duplicate) {
            skipped.push({ name: file.name, reason: t('import.duplicate') })
            continue
          }
          const unsupported = unsupportedReason(file)
          if (unsupported) {
            skipped.push({ name: file.name, reason: unsupported })
            continue
          }
          const rec = await buildRecord(file)
          // The user may have hit cancel while metadata was being read; don't persist this one.
          if (importCancelled) {
            cancelled = true
            skipCancelled(i)
            break
          }
          await putLocalTrack(rec)
          attach(rec)
          publish() // the list grows live while importing
          added++
        } catch (err) {
          if (importCancelled) {
            cancelled = true
            skipCancelled(i)
            break
          }
          const quota = err instanceof DOMException && err.name === 'QuotaExceededError'
          skipped.push({ name: file.name, reason: quota ? t('import.noSpace') : err instanceof Error ? err.message : t('import.failed') })
          if (quota) {
            for (const rest of candidates.slice(i + 1)) skipped.push({ name: rest.name, reason: t('import.noSpace') })
            break
          }
        }
      }

      set({ importing: null })

      const details = skipped.slice(0, 4).map((s) => `${s.name}: ${s.reason}`)
      if (cancelled) {
        const suffix = added > 0 ? ` · ${tCount('import.added', added)}` : ''
        notify('warn', `${t('import.cancelled')}${suffix}`, details)
        if (added > 0) maybeShowLyricHint(LYRIC_HINT_DELAY_MS)
        return
      }

      const tone = added === 0 ? 'error' : skipped.length > 0 ? 'warn' : 'ok'
      const message =
        added > 0
          ? `${tCount('import.added', added)}${skipped.length ? ` · ${t('import.skipped', { n: skipped.length })}` : ''}`
          : t('import.nothingAdded')
      notify(tone, message, details)
      if (added > 0) maybeShowLyricHint(LYRIC_HINT_DELAY_MS)
    },

    importFromUrl: async (input) => {
      if (get().importing) {
        notify('warn', t('import.alreadyRunning'))
        return
      }
      const query = input.trim()
      if (!query) return

      importCancelled = false
      // The real total is unknown until the lookup resolves; the toast shows the query meanwhile.
      set({ importing: { done: 0, total: 1, current: query } })

      const result = await resolveImport(query)

      if (importCancelled) {
        set({ importing: null })
        notify('warn', t('import.cancelled'))
        return
      }
      if (!result || result.tracks.length === 0) {
        set({ importing: null })
        // A pasted link that resolved to nothing means the remote provider failed (offline, a
        // private / region-locked track, an unsupported service) — say so plainly and point the
        // user at the text search, which reaches everything the providers expose.
        if (/^https?:\/\//i.test(query)) notify('error', t('import.linkFailed'), [t('import.linkFailedHint')])
        else notify('error', t('import.linkNothing'))
        return
      }

      const online = useOnlineTracks.getState()
      const total = result.tracks.length
      let added = 0
      let skipped = 0
      let cancelled = false
      for (let i = 0; i < total; i++) {
        if (importCancelled) {
          cancelled = true
          break
        }
        const track = result.tracks[i]
        set({ importing: { done: i, total, current: track.title } })
        if (online.add([track]) > 0) added++
        else skipped++
        // Yield between tracks so the progress UI can paint and a cancel click can land.
        await new Promise<void>((resolve) => window.setTimeout(resolve, 0))
      }

      set({ importing: null })

      if (cancelled) {
        const suffix = added > 0 ? ` · ${tCount('import.added', added)}` : ''
        notify('warn', `${t('import.cancelled')}${suffix}`)
        if (added > 0) maybeShowLyricHint(LYRIC_HINT_DELAY_MS)
        return
      }

      const tone = added === 0 ? 'error' : skipped > 0 ? 'warn' : 'ok'
      const message =
        added > 0
          ? `${tCount('import.added', added)}${skipped ? ` · ${t('import.skipped', { n: skipped })}` : ''}`
          : t('import.nothingAdded')
      notify(tone, message)
      if (added > 0) maybeShowLyricHint(LYRIC_HINT_DELAY_MS)
    },

    cancelImport: () => {
      if (!get().importing) return
      importCancelled = true
      // Drop the progress UI immediately; the loop notices the flag and unwinds on its own.
      set({ importing: null, notice: null })
    },

    remove: async (id) => {
      const rec = records.get(id)
      if (!rec) return
      try {
        detachFromPlayer(id)
        await deleteLocalTrack(id)
      } catch (err) {
        console.error('[local] delete failed', err)
        notify('error', t('import.deleteFailed'))
        return
      }

      records.delete(id)
      publish()

      // Don't leave dangling references behind.
      const likes = useLikes.getState()
      if (id in likes.likedAt) likes.toggle(id)
      const playlists = useUserPlaylists.getState()
      for (const p of playlists.playlists) {
        if (p.trackIds.includes(id)) playlists.removeTrack(p.id, id)
      }

      const urls = objectUrls.get(id)
      if (urls) {
        URL.revokeObjectURL(urls.audio)
        if (urls.cover) URL.revokeObjectURL(urls.cover)
        objectUrls.delete(id)
      }
    },

    /**
     * Edit title / artist / cover of an imported track (persisted in IndexedDB) or of a
     * library.json track (remembered as a localStorage override).
     */
    updateTrackMetadata: async (trackId, patch) => {
      // Admin-only: refuse track metadata / cover edits from non-admin callers.
      if (!canPublishGlobally()) return
      const title = patch.title?.trim()
      const artist = patch.artist?.trim()
      const requested = patch.coverBlob

      let cover: Blob | null | undefined
      if (requested === null) {
        cover = null // explicit "back to the built-in cover"
      } else if (requested) {
        const resized = await resizeCoverImage(requested, 600)
        if (!resized) {
          notify('error', t('import.imageFailed'))
          return
        }
        cover = resized
      }

      if (records.has(trackId)) {
        try {
          const updated = await patchLocalTrack(trackId, { title: title || undefined, artist: artist || undefined, cover })
          if (!updated) return
          records.set(trackId, updated)
          updateCoverUrl(trackId, updated.cover)
          publish()
        } catch (err) {
          console.error('[local] could not save track info', err)
          notify('error', t('import.saveFailed'))
          return
        }
      } else {
        try {
          // undefined keeps the previous cover, null clears it, a Blob becomes a data URL.
          let coverValue: string | null | undefined
          if (cover === undefined) coverValue = undefined
          else if (cover === null) coverValue = null
          else coverValue = await blobToDataUrl(cover)
          // Only send the fields this edit actually touched: `null` deletes an override, so
          // passing `null` for an omitted field would wipe a saved title/artist whenever the
          // user changes just the cover.
          setOverride(trackId, {
            title: patch.title === undefined ? undefined : title || null,
            artist: patch.artist === undefined ? undefined : artist || null,
            cover: coverValue,
          })
        } catch (err) {
          console.error('[local] could not save track info', err)
          notify('error', t('import.saveFailed'))
          return
        }
      }

      // Re-publishing / re-deriving replaced the track object, so hand the fresh one to the
      // player: that also refreshes the Media Session artwork without interrupting playback.
      const updatedTrack = useLibrary.getState().tracksById[trackId]
      if (updatedTrack) syncPlayingTrack(updatedTrack)
    },

    dismissNotice: () => set({ notice: null }),
  }
})

// Account switch: cancel any running import, wipe the in-memory imported tracks and their object
// URLs, then load the new account's own IndexedDB database.
onScopeChange(() => {
  importCancelled = true
  initStarted = true
  void reloadLocalTracks((supported) => useLocalTracks.setState({ supported }))
})

/**
 * Show the one-time "accurate artist & title → better lyrics" tip after the user's first add.
 * Safe to call after every add: it fires at most once per user. `delayMs` lets an import summary
 * finish first, since the toast has a single slot and a later notice replaces the current one.
 */
export function maybeShowLyricHint(delayMs = 0): void {
  if (!claimLyricHint()) return
  const show = () => useLocalTracks.getState().notify('ok', t('hint.lyrics'))
  if (delayMs > 0) window.setTimeout(show, delayMs)
  else show()
}