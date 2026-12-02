import { t } from '@/lib/i18n'

/**
 * Every audio container the app imports, plus the `audio/*` wildcard. The explicit extensions stop
 * Android's file/music picker from hiding tracks in folders like Mi Music, Download or Music, while
 * the wildcard catches anything the named types miss.
 */
export const FILE_ACCEPT = 'audio/*,.mp3,.m4a,.wav,.flac,.aac,.ogg,.oga,.opus'

/** What the File System Access picker offers — one entry per accepted MIME type. */
const PICKER_ACCEPT: Record<string, string[]> = {
  'audio/mpeg': ['.mp3'],
  'audio/mp4': ['.m4a'],
  'audio/wav': ['.wav'],
  'audio/flac': ['.flac'],
  'audio/aac': ['.aac'],
  'audio/ogg': ['.ogg', '.oga', '.opus'],
}

/** Minimal shape of the File System Access API we rely on (absent from the default DOM lib). */
interface FilePickerType {
  description?: string
  accept: Record<string, string[]>
}

interface FilePickerOptions {
  multiple?: boolean
  types?: FilePickerType[]
}

interface FilePickerHandle {
  getFile: () => Promise<File>
}

type OpenFilePicker = (options?: FilePickerOptions) => Promise<FilePickerHandle[]>

/**
 * Open the system file browser via the File System Access API when the browser has it (Chrome on
 * desktop and Android). Returns `undefined` when the API is missing or the pick is cancelled, so
 * callers can fall back cleanly to a plain `<input type="file">`.
 */
export async function pickAudioFiles(): Promise<File[] | undefined> {
  const pick = (window as unknown as { showOpenFilePicker?: OpenFilePicker }).showOpenFilePicker
  if (typeof pick !== 'function') return undefined
  try {
    const handles = await pick({
      multiple: true,
      types: [{ description: 'Audio', accept: PICKER_ACCEPT }],
    })
    return await Promise.all(handles.map((handle) => handle.getFile()))
  } catch {
    return undefined // cancelled, or the API refused — let the caller use the input fallback
  }
}

const EXT_MIME: Record<string, string> = {
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  oga: 'audio/ogg',
  opus: 'audio/ogg',
  aac: 'audio/aac',
  flac: 'audio/flac',
}

function extensionOf(name: string): string {
  const i = name.lastIndexOf('.')
  return i >= 0 ? name.slice(i + 1).toLowerCase() : ''
}

/** A file worth importing: a known audio extension (case-insensitive) or any `audio/*` MIME. */
export function isAudioFile(file: File): boolean {
  return EXT_MIME[extensionOf(file.name)] !== undefined || file.type.startsWith('audio/')
}

export function mimeFor(file: File): string {
  return file.type.startsWith('audio/') ? file.type : (EXT_MIME[extensionOf(file.name)] ?? 'audio/mpeg')
}

/** Returns a human-readable reason if this browser definitely cannot play the file (e.g. .ogg on Safari). */
export function unsupportedReason(file: File): string | null {
  const probe = new Audio()
  const ext = extensionOf(file.name)
  const canonical = EXT_MIME[ext] ?? mimeFor(file)
  if (probe.canPlayType(canonical) === '' && probe.canPlayType(mimeFor(file)) === '') {
    return t('meta.unsupported', { ext: ext || 'this' })
  }
  return null
}

// --- metadata cleanup ---------------------------------------------------------------------------

/** Bracketed release noise: (Official Audio), [320kbps], (Lyric Video), (Prod. by …), (Remix)… */
const NOISE =
  /official|lyric|audio|video|visuali[sz]er|remaster|music video|\bmv\b|\bhd\b|\bhq\b|\b4k\b|kbps|\bprod\.?\b|\bremix\b|\bft\.?\b|\bfeat\.?\b|\bfeaturing\b/i
const BITRATE_ONLY = /^[([]?\s*\d{2,4}\s*kbps\s*[)\]]?$/i
const BRACKETS = /\([^()]*\)|\[[^[\]]*\]/g
const BRACKETED_YEAR = /[([{]\s*(?:19|20)\d{2}\s*[)\]}]/g
const AUDIO_EXT = /\.(?:mp3|m4a|wav|flac|ogg|opus|aac)$/i
const SITE_TAG = /\s*[([][^)\]]*\.(?:net|com|ru|uz|org|info|me)[^)\]]*[)\]]\s*$/i
const LEADING_NUMBER = /^\s*\d{1,3}\s*[.\-)]\s+/
/** Trailing credit: "ft. Someone" / "feat. Someone" / "(featuring Someone)". */
const FEAT_TAIL = /[\s\-–—(_[]*(?:\bfeat(?:uring)?\b|\bft\b)\.?\s*.*$/i
const TRAILING_YEAR = /[\s\-–—]*(?:19|20)\d{2}\s*$/i
const ARTIST_TITLE = /^(.+?)\s+[-–—]\s+(.+)$/
const JUNK = /(www\.|https?:|\.(?:net|com|ru|uz|org)\b)/i

/**
 * Normalise raw track text — a file name or a sloppy ID3 tag — into something worth storing.
 * `Artist – Song (Official Audio) [320kbps].mp3` loses its extension, its bracketed release noise,
 * any `ft.`/`prod.` credit and a trailing year, while meaningful brackets are left untouched.
 */
export function cleanName(raw: string): string {
  return raw
    .replace(AUDIO_EXT, ' ')
    .replace(BRACKETS, (token) => (NOISE.test(token) || BITRATE_ONLY.test(token) ? ' ' : token))
    .replace(BRACKETED_YEAR, ' ')
    .replace(FEAT_TAIL, ' ')
    .replace(TRAILING_YEAR, '')
    .replace(/_+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/** "Artist - Title" / "Artist – Title" / "Artist — Title" → `{ artist, title }`. */
export function parseFileName(fileName: string): { title: string; artist: string } {
  let base = fileName.replace(AUDIO_EXT, ' ')
  base = base.replace(SITE_TAG, '')
  base = base.replace(LEADING_NUMBER, '')
  base = base.replace(/\s+/g, ' ').trim()

  const match = base.match(ARTIST_TITLE)
  if (match) {
    const artist = cleanName(match[1])
    const title = cleanName(match[2])
    if (title) return { artist: artist || t('meta.unknownArtist'), title }
  }

  const cleaned = cleanName(base)
  return { title: cleaned || base || fileName, artist: t('meta.unknownArtist') }
}

const usable = (value: string | undefined): value is string => Boolean(value && value.trim() && !JUNK.test(value))

/**
 * `music-metadata` can be told to scan a whole file to derive an exact duration, but for large
 * (often lossless) tracks that means buffering the entire file in memory, which can stall or even
 * crash the tab mid-import. Above this size we parse headers only and let the streaming audio
 * element below measure the duration instead. Nothing is blocked by this — big files still import.
 */
const EXHAUSTIVE_SCAN_LIMIT = 5 * 1024 * 1024

function probeDuration(blob: Blob): Promise<number> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(blob)
    const audio = new Audio()
    audio.preload = 'metadata'
    let timer: ReturnType<typeof setTimeout> | undefined
    const finish = (seconds: number) => {
      clearTimeout(timer)
      audio.removeAttribute('src')
      audio.load()
      URL.revokeObjectURL(url)
      resolve(seconds)
    }
    timer = setTimeout(() => finish(0), 8000) // iOS ignores preload; don't hang
    audio.addEventListener('loadedmetadata', () => finish(Number.isFinite(audio.duration) ? audio.duration : 0), { once: true })
    audio.addEventListener('error', () => finish(0), { once: true })
    audio.src = url
  })
}

function encode(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob | undefined> {
  // Browsers silently fall back to PNG for unknown types, so verify what we got back.
  return new Promise((resolve) =>
    canvas.toBlob((blob) => resolve(blob && blob.type === type ? blob : undefined), type, quality),
  )
}

interface DecodedImage {
  image: CanvasImageSource
  width: number
  height: number
  release: () => void
}

/**
 * Decode a user-picked image into something drawable on a canvas. `createImageBitmap` is the fast
 * path; when it is missing or rejects (unsupported format, browser quirk) we fall back to an
 * `<img>`, so the upload handler degrades gracefully instead of throwing. `undefined` means the
 * bytes could not be decoded as an image.
 */
async function decodeImage(source: Blob): Promise<DecodedImage | undefined> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(source)
      return { image: bitmap, width: bitmap.width, height: bitmap.height, release: () => bitmap.close() }
    } catch {
      // Fall through to the <img> decoder below.
    }
  }
  const url = URL.createObjectURL(source)
  try {
    const img = new Image()
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve()
      img.onerror = () => reject(new Error('Could not decode the image'))
      img.src = url
    })
    return { image: img, width: img.naturalWidth, height: img.naturalHeight, release: () => URL.revokeObjectURL(url) }
  } catch {
    URL.revokeObjectURL(url)
    return undefined
  }
}

/**
 * Downscale an image to at most `max` px on its longest edge and encode it as WebP (JPEG fallback),
 * so custom covers stay small enough to keep IndexedDB and the lock screen fast.
 */
export async function resizeCoverImage(source: Blob, max = 600, quality = 0.85): Promise<Blob | undefined> {
  const decoded = await decodeImage(source)
  if (!decoded) return undefined
  if (decoded.width < 1 || decoded.height < 1) {
    decoded.release()
    return undefined
  }
  try {
    const scale = Math.min(1, max / Math.max(decoded.width, decoded.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(decoded.width * scale))
    canvas.height = Math.max(1, Math.round(decoded.height * scale))
    const ctx = canvas.getContext('2d')
    if (!ctx) return undefined
    ctx.drawImage(decoded.image, 0, 0, canvas.width, canvas.height)
    const webp = await encode(canvas, 'image/webp', quality)
    return webp ?? (await encode(canvas, 'image/jpeg', quality))
  } catch {
    return undefined
  } finally {
    decoded.release()
  }
}

/** Embedded artwork is capped at 512px: enough for retina, small enough for IndexedDB. */
function downscaleCover(data: Uint8Array, mime: string): Promise<Blob | undefined> {
  return resizeCoverImage(new Blob([data.slice()], { type: mime }), 512)
}

/** Read a Blob as a data URL — used to persist custom covers where object URLs won't survive. */
export function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(reader.error ?? new Error('Could not read the image'))
    reader.readAsDataURL(blob)
  })
}

export interface ExtractedMetadata {
  title: string
  artist: string
  duration: number
  cover?: Blob
}

export async function extractMetadata(file: File): Promise<ExtractedMetadata> {
  const fromName = parseFileName(file.name)
  let tagTitle: string | undefined
  let tagArtist: string | undefined
  let duration = 0
  let cover: Blob | undefined

  try {
    // Lazy: the tag parser is only downloaded the first time you import something.
    const { parseBlob, selectCover } = await import('music-metadata')
    // Full scan -> exact duration even for VBR, but it reads the whole file, so only ask for it on
    // small tracks; big ones fall through to the streaming probe below instead of being buffered.
    const meta = await parseBlob(file, { duration: file.size <= EXHAUSTIVE_SCAN_LIMIT })
    tagTitle = meta.common.title
    tagArtist = meta.common.artist
    duration = meta.format.duration ?? 0
    const picture = selectCover(meta.common.picture)
    if (picture) cover = await downscaleCover(picture.data, picture.format)
  } catch {
    // Unreadable tags are fine: fall back to the filename and the audio element below.
  }

  if (!(duration > 0)) duration = await probeDuration(file)

  // Tags win over the filename, but they are cleaned the same way first — and a tag that is nothing
  // but noise falls through to the (already cleaned) filename instead of being stored raw.
  const title = usable(tagTitle) ? cleanName(tagTitle) : ''
  const artist = usable(tagArtist) ? cleanName(tagArtist) : ''

  return {
    title: title || fromName.title,
    artist: artist || fromName.artist,
    duration,
    cover,
  }
}