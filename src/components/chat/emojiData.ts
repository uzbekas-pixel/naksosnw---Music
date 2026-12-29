import type { TKey } from '@/lib/i18n'

export interface EmojiEntry {
  emoji: string
  keywords: string
}

export interface EmojiCategory {
  id: string
  labelKey: TKey
  icon: string
  emojis: readonly EmojiEntry[]
}

const e = (emoji: string, keywords: string): EmojiEntry => ({ emoji, keywords })

/** Organized emoji set used by the composer picker and the reaction picker. */
export const EMOJI_CATEGORIES: readonly EmojiCategory[] = [
  {
    id: 'smileys',
    labelKey: 'chat.category.smileys',
    icon: '😀',
    emojis: [
      e('😀', 'grin happy smile'), e('😃', 'smile happy joy'), e('😄', 'laugh happy'), e('😁', 'grin teeth'),
      e('😆', 'laugh squint'), e('😅', 'sweat smile'), e('😂', 'laugh tears funny'), e('🤣', 'rofl laugh'),
      e('😊', 'blush shy smile'), e('🙂', 'slight smile'), e('😉', 'wink'), e('😍', 'love heart eyes'),
      e('🥰', 'love adore smile'), e('😘', 'kiss'), e('😎', 'cool sunglasses'), e('🤩', 'star eyes wow'),
      e('😇', 'angel halo'), e('🤔', 'think hmm'), e('🤨', 'raised eyebrow'), e('😐', 'neutral'),
      e('😴', 'sleep tired'), e('😢', 'cry sad'), e('😭', 'sob cry loud'), e('😡', 'angry'),
      e('🥳', 'party celebrate'), e('🤯', 'mind blown wow'), e('😱', 'scream shock'), e('🤗', 'hug'),
    ],
  },
  {
    id: 'gestures',
    labelKey: 'chat.category.gestures',
    icon: '👍',
    emojis: [
      e('👍', 'like thumbs up good'), e('👎', 'dislike thumbs down'), e('👌', 'ok perfect'), e('🤌', 'pinch'),
      e('✌️', 'peace victory'), e('🤞', 'fingers crossed'), e('🤟', 'love sign'), e('🤙', 'call'),
      e('👏', 'clap applause'), e('🙌', 'raise hands hooray'), e('🤝', 'handshake deal'), e('🙏', 'pray thanks'),
      e('💪', 'strong flex'), e('👋', 'wave hello bye'), e('🫶', 'heart hands'), e('👀', 'eyes look'),
      e('🤜', 'punch fist'), e('🤛', 'fist bump'),
    ],
  },
  {
    id: 'hearts',
    labelKey: 'chat.category.hearts',
    icon: '❤️',
    emojis: [
      e('❤️', 'heart love red'), e('🧡', 'orange heart'), e('💛', 'yellow heart'), e('💚', 'green heart'),
      e('💙', 'blue heart'), e('💜', 'purple heart'), e('🖤', 'black heart'), e('🤍', 'white heart'),
      e('💖', 'sparkle heart'), e('💗', 'growing heart'), e('💓', 'beating heart'), e('💞', 'revolving hearts'),
      e('💕', 'two hearts'), e('💘', 'arrow heart'), e('💔', 'broken heart'), e('❤️‍🔥', 'heart fire'),
      e('💯', 'hundred perfect'), e('💫', 'dizzy star'),
    ],
  },
  {
    id: 'music',
    labelKey: 'chat.category.music',
    icon: '🎵',
    emojis: [
      e('🎵', 'music note song'), e('🎶', 'notes music'), e('🎧', 'headphones listen'), e('🎤', 'mic sing'),
      e('🎸', 'guitar rock'), e('🥁', 'drum'), e('🎹', 'piano keys'), e('🎷', 'saxophone'),
      e('🎺', 'trumpet'), e('🎻', 'violin'), e('📻', 'radio'), e('🔊', 'speaker loud volume'),
      e('🔉', 'speaker softer'), e('🔈', 'speaker'), e('✨', 'sparkles shine'), e('🌟', 'star glow'),
      e('🌙', 'moon night'), e('🔥', 'fire hot lit'),
    ],
  },
  {
    id: 'objects',
    labelKey: 'chat.category.objects',
    icon: '🎉',
    emojis: [
      e('🎉', 'party celebrate'), e('🎊', 'confetti'), e('🎁', 'gift present'), e('🏆', 'trophy win'),
      e('🥇', 'gold medal'), e('📱', 'phone mobile'), e('💻', 'laptop computer'), e('⌚', 'watch'),
      e('📷', 'camera photo'), e('📸', 'photo flash'), e('💡', 'idea light'), e('📌', 'pin'),
      e('📎', 'clip attach'), e('✏️', 'pencil write'), e('📝', 'note write'), e('📚', 'books'),
      e('🚀', 'rocket launch'), e('⚡', 'bolt fast'),
    ],
  },
  {
    id: 'symbols',
    labelKey: 'chat.category.symbols',
    icon: '⭐',
    emojis: [
      e('⭐', 'star'), e('🌠', 'shooting star'), e('🌈', 'rainbow'), e('☀️', 'sun'),
      e('🌊', 'wave water'), e('🍀', 'clover luck'), e('✅', 'check done'), e('❌', 'cross no'),
      e('❗', 'exclamation'), e('❓', 'question'), e('💤', 'sleep zzz'), e('💬', 'chat message'),
      e('🍕', 'pizza food'), e('🍔', 'burger food'), e('☕', 'coffee'), e('🍩', 'donut'),
    ],
  },
]

/** Common reactions shown at the top of the message action menu. */
export const QUICK_REACTIONS = ['❤️', '😂', '👍', '🔥', '😍', '🎵'] as const

/** Search emojis across every category by keyword. */
export function searchEmojis(query: string): EmojiEntry[] {
  const q = query.trim().toLowerCase()
  if (!q) return []
  const seen = new Set<string>()
  const out: EmojiEntry[] = []
  for (const category of EMOJI_CATEGORIES) {
    for (const item of category.emojis) {
      if (seen.has(item.emoji)) continue
      if (item.emoji.includes(q) || item.keywords.includes(q)) {
        seen.add(item.emoji)
        out.push(item)
      }
    }
  }
  return out
}
