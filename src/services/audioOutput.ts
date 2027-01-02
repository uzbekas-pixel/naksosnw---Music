/** Audio output device label helpers: clean names, Bluetooth hints and headphone/earphone type. */

export type AudioOutputKind = 'headphones' | 'earphones' | 'unknown'

const DEFAULT_PREFIX = /^(?:по\s+умолчанию|default|standard|standart)\s*[-–—:]\s*/iu

/** Remove a browser boilerplate prefix such as "Default - " / "По умолчанию - " from a label. */
export function cleanOutputLabel(label: string): string {
  return label.trim().replace(DEFAULT_PREFIX, '').trim()
}

const BLUETOOTH_PATTERN =
  /bluetooth|блютуз|wireless|беспроводн|\btws\b|airpods|freebuds|galaxy\s*buds|pixel\s*buds|redmi\s*buds|\bbuds\b|\bbt\b|\bwh-|\bwf-|\bwi-1000|\bbeats\b/i

/** True when the device name suggests a wireless/Bluetooth output. */
export function isBluetoothOutput(label: string): boolean {
  return BLUETOOTH_PATTERN.test(label)
}

/** Unambiguous headphone / earphone wording, present in both wired and wireless device labels. */
const HEADPHONE_WORD =
  /headphone|headset|earphone|earbud|in-ear|in\s*ear|airpods|freebuds|galaxy\s*buds|pixel\s*buds|redmi\s*buds|\bbuds\b|\bpods\b|наушник|вкладыш|капельк|внутриканальн/i

const EARPHONE_PATTERN =
  /earphone|earbud|in-ear|in\s*ear|\btws\b|airpods(?!\s*max)|freebuds|galaxy\s*buds|pixel\s*buds|redmi\s*buds|\bbuds\b|\bpods\b|\bwf-1000|\bwi-1000|вкладыш|капельк|внутриканальн/i

const HEADPHONE_PATTERN =
  /headphone|headset|over-ear|on-ear|airpods\s*max|\bwh-1000|\bwh-|\bqc\s*\d|quietcomfort|beats\s*(?:studio|solo|pro)|sennheiser\s*hd|\bhd\s*\d{3}|monitor|наушник|полноразмерн|накладн|монитор/i

/**
 * Classify a device label as over-ear/on-ear headphones or in-ear earphones. Explicit earphone
 * keywords win (e.g. "Sony WF-1000XM5" vs "WH-1000XM5"), and unknown labels return "unknown".
 */
export function classifyAudioOutput(label: string): AudioOutputKind {
  const text = cleanOutputLabel(label)
  if (!text) return 'unknown'
  if (EARPHONE_PATTERN.test(text)) return 'earphones'
  if (HEADPHONE_PATTERN.test(text)) return 'headphones'
  return 'unknown'
}

const EXTERNAL_PATTERN =
  /headphone|headset|earphone|earbud|airpods|buds|\btws\b|wireless|bluetooth|блютуз|беспроводн|наушник|вкладыш|внутриканальн|\bwh-|\bwf-/i

/** Built-in speakers / system default outputs must never show a headphone indicator. */
const BUILTIN_OUTPUT_PATTERN =
  /speakers?|built[\s-]*in|internal|system default|default output|realtek|high definition audio|встроен|динамик|системн/i

/**
 * True for a recognizable headphone/earphone/Bluetooth output label, so plain speakers stay hidden.
 * An explicit headphone/earphone word always wins: Windows commonly names the wired 3.5mm jack
 * "Headphones (Realtek(R) Audio)" or "Headphones (High Definition Audio Device)", which carries the
 * adapter name that the built-in-speaker filter would otherwise reject.
 */
export function isExternalAudioOutput(label: string): boolean {
  const text = cleanOutputLabel(label)
  if (!text) return false
  if (HEADPHONE_WORD.test(text)) return true
  if (BUILTIN_OUTPUT_PATTERN.test(text)) return false
  return EXTERNAL_PATTERN.test(text)
}
