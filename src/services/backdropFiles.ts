/**
 * Turn a user-picked background file into a small, storage-safe data URL.
 *
 * Local uploads are persisted in `localStorage` through the settings store, so both helpers keep the
 * encoded result inside a tight character budget: an oversized background would eat the origin's
 * storage quota and silently break *every* saved setting. Images are downscaled and re-encoded;
 * videos are only accepted while they are genuinely short.
 */

export type BackdropFileError = 'type' | 'size' | 'read'

export interface BackdropFileResult {
  ok: boolean
  /** Present when `ok` is true: the compact data URL to persist. */
  dataUrl?: string
  /** Present when `ok` is false: why the file was rejected. */
  reason?: BackdropFileError
}

/** Longest edge an uploaded image is scaled down to before it is re-encoded. */
const IMAGE_MAX_EDGE = 1920
/** Upper bound on the encoded image string (~1.4M chars ≈ 1 MB JPEG). */
const IMAGE_CHAR_BUDGET = 1_400_000
/** Largest background video accepted from a local file (bytes). */
const VIDEO_MAX_BYTES = 2_000_000
/** Upper bound on the encoded video string (~2.8M chars). */
const VIDEO_CHAR_BUDGET = 2_800_000

function loadImage(url: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => resolve(null)
    img.src = url
  })
}

function readAsDataURL(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(new Error('read'))
    reader.readAsDataURL(file)
  })
}

/** Downscale + re-encode an image file into a compact JPEG data URL, or report why it failed. */
export async function imageFileToDataUrl(file: File): Promise<BackdropFileResult> {
  if (!file.type.startsWith('image/')) return { ok: false, reason: 'type' }
  const objectUrl = URL.createObjectURL(file)
  try {
    const img = await loadImage(objectUrl)
    if (!img || !img.width || !img.height) return { ok: false, reason: 'read' }
    const scale = Math.min(1, IMAGE_MAX_EDGE / Math.max(img.width, img.height))
    const width = Math.max(1, Math.round(img.width * scale))
    const height = Math.max(1, Math.round(img.height * scale))
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')
    if (!ctx) return { ok: false, reason: 'read' }
    ctx.drawImage(img, 0, 0, width, height)
    // Step the JPEG quality down until the string fits the budget, so a busy photo still stores.
    let quality = 0.85
    let dataUrl = canvas.toDataURL('image/jpeg', quality)
    while (dataUrl.length > IMAGE_CHAR_BUDGET && quality > 0.4) {
      quality -= 0.1
      dataUrl = canvas.toDataURL('image/jpeg', quality)
    }
    if (dataUrl.length > IMAGE_CHAR_BUDGET) return { ok: false, reason: 'size' }
    return { ok: true, dataUrl }
  } catch {
    return { ok: false, reason: 'read' }
  } finally {
    URL.revokeObjectURL(objectUrl)
  }
}

/** Read a short video file into a data URL, rejecting anything that would blow the storage budget. */
export async function videoFileToDataUrl(file: File): Promise<BackdropFileResult> {
  if (!file.type.startsWith('video/')) return { ok: false, reason: 'type' }
  if (file.size > VIDEO_MAX_BYTES) return { ok: false, reason: 'size' }
  try {
    const dataUrl = await readAsDataURL(file)
    if (dataUrl.length > VIDEO_CHAR_BUDGET) return { ok: false, reason: 'size' }
    return { ok: true, dataUrl }
  } catch {
    return { ok: false, reason: 'read' }
  }
}

/** Whether a pasted backdrop source is a usable http(s) URL or an inline `data:`/`blob:` source. */
export function isUsableBackdropUrl(url: string): boolean {
  return /^(https?:\/\/|data:|blob:)/i.test(url.trim())
}
