/**
 * Resize + recompress a picked image to a JPEG blob (max 1024 px on the longest edge, quality 0.82).
 * A blob — not a `data:` URL — so the result can be uploaded to shared storage and referenced by a
 * durable public URL that every user can load. Shared by the admin artist and track editors.
 */
export function compressImage(file: File): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    const url = URL.createObjectURL(file)
    img.onload = () => {
      const canvas = document.createElement('canvas')
      const maxDimension = 1024
      let width = img.naturalWidth
      let height = img.naturalHeight
      if (width > maxDimension || height > maxDimension) {
        const scale = Math.min(maxDimension / width, maxDimension / height)
        width = Math.round(width * scale)
        height = Math.round(height * scale)
      }
      canvas.width = width
      canvas.height = height
      const context = canvas.getContext('2d')
      if (!context) {
        URL.revokeObjectURL(url)
        return reject(new Error('Could not process the image'))
      }
      context.drawImage(img, 0, 0, width, height)
      URL.revokeObjectURL(url)
      canvas.toBlob(
        (blob) => (blob ? resolve(blob) : reject(new Error('Could not process the image'))),
        'image/jpeg',
        0.82,
      )
    }
    img.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error('That image could not be processed'))
    }
    img.src = url
  })
}
