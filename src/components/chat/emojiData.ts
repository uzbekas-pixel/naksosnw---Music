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

/** Comprehensive emoji catalog used by the composer picker, search and reaction picker. */
export const EMOJI_CATEGORIES: readonly EmojiCategory[] = [
  {
    id: 'smileys',
    labelKey: 'chat.category.smileys',
    icon: '😀',
    emojis: [
      e('😀', 'grin happy smile'), e('😃', 'smile happy joy'), e('😄', 'laugh happy'), e('😁', 'grin teeth'),
      e('😆', 'laugh squint'), e('😅', 'sweat smile'), e('😂', 'laugh tears funny'), e('🤣', 'rofl laugh'),
      e('😊', 'blush shy smile'), e('🙂', 'slight smile'), e('🙃', 'upside down silly'), e('😉', 'wink'),
      e('😌', 'relieved calm'), e('😍', 'love heart eyes'), e('🥰', 'love adore smile'), e('😘', 'kiss'),
      e('😗', 'kiss whistle'), e('😙', 'kiss smile'), e('😚', 'kiss blush'), e('🤪', 'zany crazy'),
      e('😜', 'wink tongue silly'), e('😝', 'squint tongue'), e('🤗', 'hug'), e('🤭', 'giggle cover mouth'),
      e('🫢', 'shock gasp'), e('🫣', 'peek shy'), e('🤫', 'shush quiet'), e('🤔', 'think hmm'),
      e('🫡', 'salute yes'), e('🤐', 'zip mouth secret'), e('🤨', 'raised eyebrow'), e('😐', 'neutral'),
      e('😑', 'expressionless'), e('😶', 'speechless'), e('🫥', 'invisible hidden'), e('😏', 'smirk'),
      e('😒', 'unamused'), e('🙄', 'eye roll'), e('😬', 'grimace'), e('😮‍💨', 'sigh relief'),
      e('🤥', 'liar pinocchio'), e('😴', 'sleep tired'), e('🤤', 'drool'), e('😪', 'sleepy'),
      e('😵', 'dizzy dead'), e('😵‍💫', 'spiral dizzy'), e('🤯', 'mind blown wow'), e('🤠', 'cowboy'),
      e('🥳', 'party celebrate'), e('🥸', 'disguise glasses'), e('😎', 'cool sunglasses'), e('🤓', 'nerd'),
      e('🧐', 'monocle inspect'), e('😕', 'confused'), e('😟', 'worried'), e('🙁', 'slight frown sad'),
      e('☹️', 'frown sad'), e('😮', 'open mouth wow'), e('😯', 'hushed surprise'), e('😲', 'astonished'),
      e('😳', 'flushed blush'), e('🥺', 'pleading puppy eyes'), e('😦', 'frown open'), e('😧', 'anguished'),
      e('😨', 'fearful'), e('😰', 'anxious sweat'), e('😥', 'sad relieved'), e('😢', 'cry sad'),
      e('😭', 'sob cry loud'), e('😱', 'scream shock'), e('😖', 'confounded'), e('😣', 'persevere'),
      e('😞', 'disappointed'), e('😓', 'downcast sweat'), e('😩', 'weary'), e('😫', 'tired'),
      e('🥱', 'yawn bored'), e('😤', 'triumph huff'), e('😡', 'angry pout'), e('😠', 'angry'),
      e('🤬', 'cuss swearing'), e('😈', 'devil smile'), e('👿', 'devil angry'), e('💀', 'skull dead'),
      e('☠️', 'skull crossbones danger'), e('💩', 'poop'), e('🤡', 'clown'), e('👹', 'ogre'),
      e('👺', 'goblin'), e('👻', 'ghost'), e('👽', 'alien'), e('👾', 'alien monster'),
      e('🤖', 'robot'), e('😺', 'cat smile'), e('😸', 'cat grin'), e('😹', 'cat tears joy'),
      e('😻', 'cat heart eyes'), e('😼', 'cat smirk'), e('😽', 'cat kiss'), e('🙀', 'cat weary'),
      e('😿', 'cat cry'), e('😾', 'cat angry'),
    ],
  },
  {
    id: 'gestures',
    labelKey: 'chat.category.gestures',
    icon: '👍',
    emojis: [
      e('👍', 'like thumbs up good'), e('👎', 'dislike thumbs down'), e('👌', 'ok perfect'), e('🤌', 'pinch'),
      e('🤏', 'small pinch'), e('✌️', 'peace victory'), e('🤞', 'fingers crossed luck'), e('🫰', 'finger heart'),
      e('🤟', 'love sign'), e('🤘', 'rock horns'), e('🤙', 'call shaka'), e('👈', 'left point'),
      e('👉', 'right point'), e('👆', 'up point'), e('👇', 'down point'), e('☝️', 'index up'),
      e('🫵', 'point you'), e('👋', 'wave hello bye'), e('🤚', 'raised back hand'), e('🖐️', 'hand fingers'),
      e('🖖', 'vulcan spock'), e('👏', 'clap applause'), e('🙌', 'raise hands hooray'), e('🫶', 'heart hands'),
      e('👐', 'open hands'), e('🤲', 'palms up'), e('🤝', 'handshake deal'), e('🙏', 'pray thanks'),
      e('✍️', 'write hand'), e('💅', 'nails polish'), e('🤳', 'selfie phone'), e('💪', 'strong flex'),
      e('🦾', 'mechanical arm'), e('🦵', 'leg'), e('🦶', 'foot'), e('👂', 'ear hear'),
      e('🦻', 'ear hearing aid'), e('👃', 'nose'), e('🧠', 'brain smart'), e('🫀', 'heart organ'),
      e('🫁', 'lungs'), e('🦷', 'tooth'), e('🦴', 'bone'), e('👀', 'eyes look'),
      e('👁️', 'eye'), e('👅', 'tongue'), e('👄', 'mouth lips'), e('🫦', 'biting lip'),
      e('👶', 'baby'), e('🧒', 'child'), e('👦', 'boy'), e('👧', 'girl'),
      e('🧑', 'person adult'), e('👨', 'man'), e('👩', 'woman'), e('🧓', 'older person'),
      e('👴', 'old man'), e('👵', 'old woman'), e('🙍', 'frown person'), e('🙎', 'pout person'),
      e('🙅', 'no gesture'), e('🙆', 'ok gesture'), e('💁', 'info desk'), e('🙋', 'raise hand yes'),
      e('🧏', 'deaf'), e('🙇', 'bow sorry'), e('🤦', 'facepalm'), e('🤷', 'shrug'),
      e('👮', 'police'), e('🕵️', 'detective'), e('💂', 'guard'), e('🥷', 'ninja'),
      e('👷', 'worker builder'), e('🫅', 'royal crown'), e('🤴', 'prince'), e('👸', 'princess'),
      e('👳', 'turban'), e('👲', 'cap person'), e('🧕', 'headscarf'), e('🤵', 'tuxedo'),
      e('👰', 'bride'), e('🤰', 'pregnant'), e('🤱', 'breastfeed'), e('👼', 'angel baby'),
      e('🎅', 'santa claus'), e('🤶', 'mrs claus'), e('🦸', 'superhero'), e('🦹', 'supervillain'),
      e('🧙', 'wizard mage'), e('🧚', 'fairy'), e('🧛', 'vampire'), e('🧜', 'mermaid'),
      e('🧝', 'elf'), e('🧞', 'genie'), e('🧟', 'zombie'), e('💆', 'massage'),
      e('💇', 'haircut'), e('🚶', 'walk'), e('🧍', 'stand'), e('🧎', 'kneel'),
      e('🏃', 'run'), e('💃', 'dance woman'), e('🕺', 'dance man'), e('👯', 'bunny ears party'),
      e('🧖', 'sauna'), e('🧗', 'climb'), e('🤺', 'fence'), e('🏇', 'horse race'),
      e('⛷️', 'ski'), e('🏂', 'snowboard'), e('🏌️', 'golf'), e('🏄', 'surf'),
      e('🚣', 'row boat'), e('🏊', 'swim'), e('⛹️', 'basketball'), e('🏋️', 'lift weights'),
      e('🚴', 'cycle'), e('🚵', 'mountain bike'), e('🤸', 'cartwheel'), e('🤼', 'wrestle'),
      e('🤽', 'water polo'), e('🤾', 'handball'), e('🤹', 'juggle'), e('🧘', 'meditate yoga'),
      e('🛀', 'bath'), e('🛌', 'sleep bed'), e('👫', 'couple'), e('👬', 'two men'),
      e('👭', 'two women'), e('👪', 'family'),
    ],
  },
  {
    id: 'hearts',
    labelKey: 'chat.category.hearts',
    icon: '❤️',
    emojis: [
      e('❤️', 'heart love red'), e('🧡', 'orange heart'), e('💛', 'yellow heart'), e('💚', 'green heart'),
      e('💙', 'blue heart'), e('💜', 'purple heart'), e('🖤', 'black heart'), e('🤍', 'white heart'),
      e('🤎', 'brown heart'), e('💔', 'broken heart'), e('❣️', 'heart exclamation'), e('💕', 'two hearts'),
      e('💞', 'revolving hearts'), e('💓', 'beating heart'), e('💗', 'growing heart'), e('💖', 'sparkle heart'),
      e('💘', 'arrow heart'), e('💝', 'heart gift'), e('💟', 'heart decoration'), e('♥️', 'heart suit'),
      e('💌', 'love letter'), e('💋', 'kiss lips'), e('💯', 'hundred perfect'), e('💢', 'anger symbol'),
      e('💥', 'collision boom'), e('💫', 'dizzy star'), e('💦', 'sweat droplets'), e('💨', 'dash wind'),
      e('💬', 'chat message'), e('💭', 'thought bubble'), e('💤', 'sleep zzz'), e('✨', 'sparkles shine'),
      e('⭐', 'star'), e('🌟', 'star glow'), e('💠', 'diamond shape'), e('♾️', 'infinity'),
    ],
  },
  {
    id: 'music',
    labelKey: 'chat.category.music',
    icon: '🎵',
    emojis: [
      e('🎵', 'music note song'), e('🎶', 'notes music'), e('🎼', 'score sheet'), e('🎤', 'mic sing'),
      e('🎧', 'headphones listen'), e('🎸', 'guitar rock'), e('🎹', 'piano keys'), e('🎷', 'saxophone'),
      e('🎺', 'trumpet'), e('🎻', 'violin'), e('🪕', 'banjo'), e('🥁', 'drum'),
      e('🪘', 'conga drum'), e('🎙️', 'studio mic'), e('📻', 'radio'), e('🔊', 'speaker loud volume'),
      e('🔉', 'speaker softer'), e('🔈', 'speaker'), e('🔇', 'mute silent'), e('📢', 'loudspeaker announce'),
      e('📣', 'megaphone'), e('🔔', 'bell'), e('🔕', 'bell muted'), e('🎚️', 'level slider'),
      e('🎛️', 'control knobs'), e('🎬', 'clapper movie'), e('🎭', 'theater masks'), e('🎨', 'palette art'),
      e('🎪', 'circus tent'), e('📼', 'vhs tape'), e('📺', 'tv'),
      e('🎥', 'movie camera'), e('📹', 'video camera'), e('📽️', 'film projector'),
    ],
  },
  {
    id: 'objects',
    labelKey: 'chat.category.objects',
    icon: '🎉',
    emojis: [
      e('🎉', 'party celebrate'), e('🎊', 'confetti'), e('🎁', 'gift present'), e('🏆', 'trophy win'),
      e('🥇', 'gold medal'), e('🥈', 'silver medal'), e('🥉', 'bronze medal'), e('🎯', 'target bullseye'),
      e('🎮', 'game controller'), e('🕹️', 'joystick'), e('🎲', 'dice game'), e('🧩', 'puzzle'),
      e('🎰', 'slot machine'), e('🪄', 'magic wand'), e('📱', 'phone mobile'), e('💻', 'laptop computer'),
      e('⌚', 'watch'), e('🖥️', 'desktop monitor'), e('⌨️', 'keyboard'), e('🖱️', 'mouse'),
      e('🖨️', 'printer'), e('📷', 'camera photo'), e('📸', 'photo flash'), e('💡', 'idea light'),
      e('🔦', 'flashlight'), e('🏮', 'lantern'), e('🪔', 'diya lamp'), e('📌', 'pin'),
      e('📍', 'location pin'), e('📎', 'clip attach'), e('🖇️', 'paperclips'), e('✂️', 'scissors cut'),
      e('✏️', 'pencil write'), e('🖊️', 'pen'), e('🖋️', 'fountain pen'), e('🖌️', 'paint brush'),
      e('🖍️', 'crayon'), e('📝', 'note write'), e('📚', 'books'), e('📖', 'open book'),
      e('📓', 'notebook'), e('📒', 'ledger'), e('📔', 'journal'), e('📕', 'red book'),
      e('📗', 'green book'), e('📘', 'blue book'), e('📙', 'orange book'), e('🗂️', 'dividers'),
      e('📁', 'folder'), e('📂', 'open folder'), e('📅', 'calendar'), e('📆', 'calendar tear'),
      e('📇', 'card index'), e('📈', 'chart up'), e('📉', 'chart down'), e('📊', 'bar chart'),
      e('📋', 'clipboard'), e('📑', 'bookmarks'), e('🔖', 'bookmark'), e('🏷️', 'tag label'),
      e('🔗', 'link chain'), e('⛓️', 'chains'), e('🧰', 'toolbox'), e('🛠️', 'tools'),
      e('🔧', 'wrench'), e('🔨', 'hammer'), e('⚙️', 'gear settings'), e('🧲', 'magnet'),
      e('🧪', 'test tube'), e('🔬', 'microscope'), e('🔭', 'telescope'), e('📡', 'satellite dish'),
      e('☎️', 'telephone'), e('📞', 'phone receiver'), e('📟', 'pager'), e('📠', 'fax'),
      e('📧', 'email'), e('📨', 'incoming mail'), e('📩', 'envelope arrow'), e('📤', 'outbox'),
      e('📥', 'inbox'), e('📦', 'package box'), e('📫', 'mailbox'), e('📮', 'postbox'),
      e('🗳️', 'ballot box'), e('🧸', 'teddy bear'), e('🪁', 'kite'), e('🧵', 'thread'),
    ],
  },
  {
    id: 'symbols',
    labelKey: 'chat.category.symbols',
    icon: '✅',
    emojis: [
      e('✅', 'check done'), e('❌', 'cross no wrong'), e('❎', 'cross mark'), e('✔️', 'check mark'),
      e('✖️', 'multiply cross'), e('➕', 'plus add'), e('➖', 'minus subtract'), e('➗', 'divide'),
      e('✳️', 'asterisk'), e('✴️', 'star symbol'), e('❇️', 'sparkle symbol'), e('‼️', 'double exclamation'),
      e('⁉️', 'question exclamation'), e('❓', 'question'), e('❔', 'question white'), e('❕', 'exclamation white'),
      e('❗', 'exclamation'), e('〰️', 'wavy dash'), e('🔴', 'red circle'), e('🟠', 'orange circle'),
      e('🟡', 'yellow circle'), e('🟢', 'green circle'), e('🔵', 'blue circle'), e('🟣', 'purple circle'),
      e('🟤', 'brown circle'), e('⚫', 'black circle'), e('⚪', 'white circle'), e('🔶', 'orange diamond'),
      e('🔷', 'blue diamond'), e('🔸', 'orange diamond small'), e('🔹', 'blue diamond small'), e('🔺', 'triangle up'),
      e('🔻', 'triangle down'), e('🔲', 'square button'), e('🔳', 'square white'), e('🔘', 'radio button'),
      e('⚠️', 'warning caution'), e('🚸', 'children crossing'), e('⛔', 'no entry'), e('🚫', 'prohibited ban'),
      e('♻️', 'recycle'), e('〽️', 'part alternation'), e('📳', 'vibrate'), e('📴', 'phone off'),
      e('🆗', 'ok button'), e('🆕', 'new button'), e('🆓', 'free button'), e('🆙', 'up button'),
      e('🆒', 'cool button'), e('🆖', 'ng button'), e('🅰️', 'a button'), e('🅱️', 'b button'),
      e('🆎', 'ab blood'), e('🅾️', 'o button'), e('🔤', 'letters'), e('🔡', 'lowercase'),
      e('🔠', 'uppercase'), e('🔣', 'symbols'), e('🔢', 'numbers'), e('#️⃣', 'hash number'),
      e('*️⃣', 'asterisk key'), e('0️⃣', 'zero'), e('1️⃣', 'one'), e('2️⃣', 'two'),
      e('3️⃣', 'three'), e('4️⃣', 'four'), e('5️⃣', 'five'), e('6️⃣', 'six'),
      e('7️⃣', 'seven'), e('8️⃣', 'eight'), e('9️⃣', 'nine'), e('🔟', 'ten'),
    ],
  },
  {
    id: 'nature',
    labelKey: 'chat.category.nature',
    icon: '🌸',
    emojis: [
      e('🌱', 'seedling sprout'), e('🌲', 'evergreen tree'), e('🌳', 'tree'), e('🌴', 'palm tree'),
      e('🌵', 'cactus'), e('🌾', 'rice grain'), e('🌿', 'herb leaf'), e('☘️', 'shamrock clover'),
      e('🍀', 'clover luck'), e('🍁', 'maple leaf autumn'), e('🍂', 'fallen leaf'), e('🍃', 'leaf wind'),
      e('🍄', 'mushroom'), e('🌰', 'chestnut'), e('🌸', 'cherry blossom'), e('💮', 'white flower'),
      e('🏵️', 'rosette'), e('🌹', 'rose'), e('🥀', 'wilted flower'), e('🌺', 'hibiscus'),
      e('🌻', 'sunflower'), e('🌼', 'blossom'), e('🌷', 'tulip'), e('🪴', 'potted plant'),
      e('🌊', 'wave water'), e('🌍', 'earth europe'), e('🌎', 'earth america'), e('🌏', 'earth asia'),
      e('🌑', 'new moon'), e('🌒', 'waxing moon'), e('🌓', 'quarter moon'), e('🌔', 'waxing gibbous'),
      e('🌕', 'full moon'), e('🌖', 'waning gibbous'), e('🌗', 'last quarter'), e('🌘', 'waning moon'),
      e('🌙', 'moon night'), e('🌛', 'moon face'), e('🌜', 'moon face left'), e('🌝', 'full moon face'),
      e('☀️', 'sun'), e('🌤️', 'sun small cloud'), e('⛅', 'sun cloud'), e('🌥️', 'cloud sun'),
      e('☁️', 'cloud'), e('🌦️', 'rain sun'), e('🌧️', 'rain cloud'), e('⛈️', 'thunder storm'),
      e('🌩️', 'lightning cloud'), e('🌨️', 'snow cloud'), e('❄️', 'snowflake cold'), e('☃️', 'snowman snow'),
      e('⛄', 'snowman'), e('🌬️', 'wind face'), e('💧', 'droplet water'), e('☔', 'umbrella rain'),
      e('⚡', 'bolt fast lightning'), e('🔥', 'fire hot lit'), e('🌈', 'rainbow'), e('🌪️', 'tornado'),
      e('🌫️', 'fog'), e('🌡️', 'thermometer'), e('🌞', 'sun face'),
    ],
  },
  {
    id: 'food',
    labelKey: 'chat.category.food',
    icon: '🍔',
    emojis: [
      e('🍏', 'green apple'), e('🍎', 'red apple'), e('🍐', 'pear'), e('🍊', 'orange tangerine'),
      e('🍋', 'lemon'), e('🍌', 'banana'), e('🍉', 'watermelon'), e('🍇', 'grapes'),
      e('🍓', 'strawberry'), e('🫐', 'blueberries'), e('🍈', 'melon'), e('🍒', 'cherries'),
      e('🍑', 'peach'), e('🥭', 'mango'), e('🍍', 'pineapple'), e('🥥', 'coconut'),
      e('🥝', 'kiwi'), e('🍅', 'tomato'), e('🍆', 'eggplant'), e('🥑', 'avocado'),
      e('🥦', 'broccoli'), e('🥬', 'leafy green'), e('🥒', 'cucumber'), e('🌶️', 'pepper hot'),
      e('🫑', 'bell pepper'), e('🌽', 'corn'), e('🥕', 'carrot'), e('🫒', 'olive'),
      e('🧄', 'garlic'), e('🧅', 'onion'), e('🥔', 'potato'), e('🥐', 'croissant'),
      e('🥯', 'bagel'), e('🥖', 'baguette'), e('🥨', 'pretzel'), e('🧇', 'waffle'),
      e('🥞', 'pancakes'), e('🧈', 'butter'), e('🍳', 'cooking egg'), e('🍔', 'burger food'),
      e('🍟', 'fries'), e('🍕', 'pizza'), e('🌭', 'hot dog'), e('🥪', 'sandwich'),
      e('🌮', 'taco'), e('🌯', 'burrito'), e('🫔', 'tamale'), e('🥙', 'stuffed flatbread'),
      e('🧆', 'falafel'), e('🍜', 'ramen noodles'), e('🍝', 'spaghetti pasta'), e('🍣', 'sushi'),
      e('🍱', 'bento'), e('🍛', 'curry rice'), e('🍚', 'cooked rice'), e('🍙', 'rice ball'),
      e('🍘', 'rice cracker'), e('🍢', 'oden'), e('🍡', 'dango'), e('🍤', 'shrimp fried'),
      e('🍥', 'fish cake'), e('🥟', 'dumpling'), e('🥠', 'fortune cookie'), e('🥡', 'takeout box'),
      e('🍦', 'ice cream cone'), e('🍧', 'shaved ice'), e('🍨', 'ice cream bowl'), e('🍩', 'donut'),
      e('🍪', 'cookie'), e('🎂', 'birthday cake'), e('🍰', 'cake slice'), e('🧁', 'cupcake'),
      e('🥧', 'pie'), e('🍫', 'chocolate'), e('🍬', 'candy'), e('🍭', 'lollipop'),
      e('🍮', 'pudding'), e('🍯', 'honey'), e('☕', 'coffee'), e('🍵', 'tea'),
      e('🧋', 'bubble tea'), e('🥤', 'soda cup'), e('🍺', 'beer'), e('🍻', 'beers cheers'),
      e('🥂', 'champagne toast'), e('🍷', 'wine'), e('🥃', 'whiskey'), e('🍸', 'cocktail'),
      e('🍹', 'tropical drink'),
    ],
  },
  {
    id: 'activities',
    labelKey: 'chat.category.activities',
    icon: '⚽',
    emojis: [
      e('⚽', 'soccer football'), e('🏀', 'basketball'), e('🏈', 'american football'), e('⚾', 'baseball'),
      e('🥎', 'softball'), e('🎾', 'tennis'), e('🏐', 'volleyball'), e('🏉', 'rugby'),
      e('🎱', 'pool billiards'), e('🏓', 'ping pong'), e('🏸', 'badminton'), e('🏒', 'hockey'),
      e('🏑', 'field hockey'), e('🥍', 'lacrosse'), e('🏏', 'cricket'), e('🥊', 'boxing glove'),
      e('🥋', 'martial arts'), e('🎽', 'running shirt'), e('🛹', 'skateboard'), e('🛼', 'roller skate'),
      e('🥿', 'flat shoe'), e('👟', 'sneaker run'), e('🥾', 'hiking boot'), e('⛸️', 'ice skate'),
      e('🎿', 'skis'), e('🏔️', 'snow mountain'), e('⛰️', 'mountain'), e('🏕️', 'camping'),
      e('🏖️', 'beach'), e('🏝️', 'island'), e('🏜️', 'desert'), e('🎃', 'pumpkin halloween'),
      e('🎄', 'christmas tree'), e('🎆', 'fireworks'), e('🎇', 'sparkler'), e('🧨', 'firecracker'),
      e('🎈', 'balloon'), e('🎀', 'ribbon bow'), e('🎗️', 'reminder ribbon'), e('🎟️', 'admission tickets'),
      e('🎫', 'ticket'), e('🎳', 'bowling'), e('🎴', 'flower cards'), e('🀄', 'mahjong'),
      e('♟️', 'chess pawn'), e('🎨', 'art palette'), e('🧵', 'sewing thread'), e('🧶', 'yarn'),
      e('🎠', 'carousel horse'), e('🎡', 'ferris wheel'), e('🎢', 'roller coaster'),
    ],
  },
  {
    id: 'travel',
    labelKey: 'chat.category.travel',
    icon: '🚀',
    emojis: [
      e('🚗', 'car red'), e('🚕', 'taxi'), e('🚙', 'suv'), e('🚌', 'bus'),
      e('🚎', 'trolleybus'), e('🏎️', 'race car'), e('🚓', 'police car'), e('🚑', 'ambulance'),
      e('🚒', 'fire engine'), e('🚐', 'minibus'), e('🛻', 'pickup truck'), e('🚚', 'delivery truck'),
      e('🚛', 'truck'), e('🚜', 'tractor'), e('🏍️', 'motorcycle'), e('🛵', 'scooter'),
      e('🚲', 'bicycle'), e('🛴', 'kick scooter'), e('🚨', 'siren light'), e('🚔', 'police front'),
      e('🚍', 'bus front'), e('🚘', 'car front'), e('🚖', 'taxi front'), e('🚡', 'cable car'),
      e('🚠', 'mountain cable'), e('🚟', 'suspension rail'), e('🚂', 'steam train'), e('🚆', 'train'),
      e('🚇', 'metro'), e('🚊', 'tram'), e('🚝', 'monorail'), e('🚞', 'mountain train'),
      e('🚋', 'tram car'), e('✈️', 'airplane flight'), e('🛫', 'takeoff'), e('🛬', 'landing'),
      e('🛩️', 'small plane'), e('🚁', 'helicopter'), e('🚀', 'rocket launch'), e('🛸', 'ufo'),
      e('🚢', 'ship'), e('⛵', 'sailboat'), e('🛶', 'canoe'), e('⚓', 'anchor'),
      e('🗺️', 'world map'), e('🧭', 'compass'), e('🏠', 'house home'), e('🏡', 'house garden'),
      e('🏢', 'office building'), e('🏥', 'hospital'), e('🏦', 'bank'), e('🏨', 'hotel'),
      e('🏪', 'convenience store'), e('🏫', 'school'), e('🏬', 'department store'), e('🏭', 'factory'),
      e('🗼', 'tokyo tower'), e('🗽', 'statue liberty'), e('⛲', 'fountain'), e('⛩️', 'shinto shrine'),
      e('🕌', 'mosque'), e('⛪', 'church'), e('🕋', 'kaaba'), e('🗿', 'moai'),
    ],
  },
  {
    id: 'flags',
    labelKey: 'chat.category.flags',
    icon: '🏁',
    emojis: [
      e('🏁', 'chequered flag finish'), e('🚩', 'red flag'), e('🎌', 'crossed flags japan'), e('🏴', 'black flag'),
      e('🏳️', 'white flag'), e('🏳️‍🌈', 'rainbow pride flag'), e('🏴‍☠️', 'pirate flag'),
      e('🇺🇸', 'united states usa flag'), e('🇬🇧', 'united kingdom uk flag'), e('🇺🇿', 'uzbekistan flag'),
      e('🇷🇺', 'russia flag'), e('🇰🇿', 'kazakhstan flag'), e('🇹🇷', 'turkey flag'), e('🇩🇪', 'germany flag'),
      e('🇫🇷', 'france flag'), e('🇮🇹', 'italy flag'), e('🇪🇸', 'spain flag'), e('🇵🇹', 'portugal flag'),
      e('🇳🇱', 'netherlands flag'), e('🇧🇪', 'belgium flag'), e('🇨🇭', 'switzerland flag'), e('🇸🇪', 'sweden flag'),
      e('🇳🇴', 'norway flag'), e('🇩🇰', 'denmark flag'), e('🇫🇮', 'finland flag'), e('🇵🇱', 'poland flag'),
      e('🇺🇦', 'ukraine flag'), e('🇯🇵', 'japan flag'), e('🇰🇷', 'south korea flag'), e('🇨🇳', 'china flag'),
      e('🇮🇳', 'india flag'), e('🇧🇷', 'brazil flag'), e('🇨🇦', 'canada flag'), e('🇦🇺', 'australia flag'),
      e('🇲🇽', 'mexico flag'), e('🇦🇷', 'argentina flag'), e('🇸🇦', 'saudi arabia flag'), e('🇦🇪', 'uae flag'),
      e('🇪🇬', 'egypt flag'),
    ],
  },
]

/** Common reactions shown at the top of the message action menu. */
export const QUICK_REACTIONS = ['❤️', '😂', '👍', '🔥', '😍', '🎵'] as const

/** Search emojis across every category by keyword and raw emoji text. */
export function searchEmojis(query: string): EmojiEntry[] {
  const q = query.trim().toLowerCase()
  if (!q) return []
  const terms = q.split(/\s+/).filter(Boolean)
  const seen = new Set<string>()
  const out: EmojiEntry[] = []
  for (const category of EMOJI_CATEGORIES) {
    for (const item of category.emojis) {
      if (seen.has(item.emoji)) continue
      const haystack = `${item.emoji} ${item.keywords}`
      if (terms.every((term) => haystack.includes(term))) {
        seen.add(item.emoji)
        out.push(item)
      }
    }
  }
  return out
}
