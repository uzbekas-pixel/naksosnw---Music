import { create } from 'zustand'
import { blobToDataUrl, extractMetadata, isAudioFile, mimeFor, resizeCoverImage, unsupportedReason } from '@/services/audioMeta'
import { t, tCount } from '@/lib/i18n'
import {
  deleteLocalTrack,
  getAllLocalTracks,
  isLocalDbSupported,
  patchLocalTrack,
  putLocalTrack,
} from '@/services/localAudioDb'
import type { LocalTrackRecord } from '@/services/localAudioDb'
import { setOverride } from '@/services/trackOverrides'
import { useLibrary } from '@/store/library'
import { useLikes } from '@/store/likes'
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
  /** New cover image, or `null` to fall back to the default generative cover. */
  coverBlob?: Blob | File | null
}

interface LocalTracksState {
  supported: boolean
  importing: { done: number; total: number; current: string } | null
  notice: ImportNotice | null
  init: () => Promise<void>
  importFiles: (files: File[]) => Promise<void>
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

const stamp = () => (lastStamp = Math.max(Date.now(), lastStamp + 1))

function newId(): string {
  const uuid =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`
  return `local-${uuid}`
}

/** Object URLs are created once per session per track, so `track.src` stays stable while playing. */
function attach(rec: LocalTrackRecord) {
  records.set(rec.id, rec)
  objectUrls.set(rec.id, {
    audio: URL.createObjectURL(rec.audio),
    cover: rec.cover ? URL.createObjectURL(rec.cover) : undefined,
  })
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
        const stored = await getAllLocalTracks()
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

      // Ask the browser not to evict our storage under pressure (best effort).
      void navigator.storage?.persist?.()

      let added = 0
      for (let i = 0; i < candidates.length; i++) {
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
          await putLocalTrack(rec)
          attach(rec)
          publish() // the list grows live while importing
          added++
        } catch (err) {
          const quota = err instanceof DOMException && err.name === 'QuotaExceededError'
          skipped.push({ name: file.name, reason: quota ? t('import.noSpace') : err instanceof Error ? err.message : t('import.failed') })
          if (quota) {
            for (const rest of candidates.slice(i + 1)) skipped.push({ name: rest.name, reason: t('import.noSpace') })
            break
          }
        }
      }

      set({ importing: null })
      const tone = added === 0 ? 'error' : skipped.length > 0 ? 'warn' : 'ok'
      const message =
        added > 0
          ? `${tCount('import.added', added)}${skipped.length ? ` · ${t('import.skipped', { n: skipped.length })}` : ''}`
          : t('import.nothingAdded')
      notify(tone, message, skipped.slice(0, 4).map((s) => `${s.name}: ${s.reason}`))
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
      const title = patch.title?.trim()
      const artist = patch.artist?.trim()
      const requested = patch.coverBlob

      let cover: Blob | null | undefined
      if (requested === null) {
        cover = null // explicit "back to the generative cover"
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