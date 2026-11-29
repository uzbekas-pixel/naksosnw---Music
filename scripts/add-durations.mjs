// Usage:  node scripts/add-durations.mjs          -> fills in `duration` for local tracks
//         node scripts/add-durations.mjs --tags   -> also refreshes title/artist from ID3 tags
import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { parseFile } from 'music-metadata'

const root = process.cwd()
const libPath = path.join(root, 'public', 'library.json')
const withTags = process.argv.includes('--tags')
const lib = JSON.parse(await readFile(libPath, 'utf8'))

let changed = 0
for (const track of lib.tracks) {
  if (!track.src.startsWith('/')) {
    console.log(`skip (remote): ${track.src}`)
    continue
  }
  const file = path.join(root, 'public', decodeURIComponent(track.src))
  try {
    const meta = await parseFile(file, { duration: true }) // full scan: exact for VBR files
    const seconds = Math.round(meta.format.duration ?? 0)
    if (seconds > 0 && track.duration !== seconds) {
      track.duration = seconds
      changed++
    }
    if (withTags) {
      if (meta.common.title) track.title = meta.common.title
      if (meta.common.artist) track.artist = meta.common.artist
    }
  } catch (err) {
    console.warn(`failed: ${track.src} (${err.message})`)
  }
}

await writeFile(libPath, JSON.stringify(lib, null, 2) + '\n')
console.log(`updated ${changed} track(s)`)