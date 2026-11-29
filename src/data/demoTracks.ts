import type { Track } from '@/data/types'

/**
 * A small built-in starter library so a brand-new install is never empty: the user can press
 * play, actually hear something, and watch the visualizer react.
 *
 * The files live in `public/audio`, i.e. they are same-origin. That matters: `audioGraphAllowed`
 * only lets the audio element through Web Audio (the equalizer + analyser) when every track is
 * same-origin, so cross-origin demo URLs would silently disable the whole graph.
 *
 * Seeded by `library.ts` only while the library has no imported and no `library.json` tracks.
 */
export const DEMO_TRACKS: Track[] = [
  {
    id: 'trk-001',
    title: 'Salvatore (Instrumental)',
    artist: 'Lana Del Rey',
    src: '/audio/lana-del-rey-salvatore-instrumental.mp3',
  },
  {
    id: 'trk-002',
    title: 'Gl Gzlim',
    artist: "Sahib G'nli",
    src: '/audio/sahib-gl-gzlim.mp3',
  },
  {
    id: 'trk-003',
    title: 'Dengiz',
    artist: 'Ummon',
    src: '/audio/ummon-dengiz.mp3',
  },
]
