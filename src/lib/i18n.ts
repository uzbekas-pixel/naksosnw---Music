import { useSettings, type Language } from '@/store/settings'

/** Native names of each language, shown in the settings switcher. */
export const LANGUAGES: { label: string; value: Language }[] = [
  { label: 'English', value: 'en' },
  { label: "O'zbekcha", value: 'uz' },
  { label: 'Русский', value: 'ru' },
]

// English is the source of truth: every other language may omit keys and fall back to it.
const en = {
  'nav.library': 'Library',
  'nav.albums': 'Albums',
  'nav.primary': 'Primary',

  'count.track.one': '{n} track',
  'count.track.few': '{n} tracks',
  'count.track.many': '{n} tracks',
  'count.track.other': '{n} tracks',
  'count.playlist.one': '{n} playlist',
  'count.playlist.few': '{n} playlists',
  'count.playlist.many': '{n} playlists',
  'count.playlist.other': '{n} playlists',
  'count.liked': '{n} liked',

  'library.error.title': 'Couldn’t load your library',
  'library.error.body': 'Check that library.json exists and uses version 2.',
  'library.error.short': "Couldn't load your library.",
  'library.loading': 'Loading library…',
  'library.empty.title': 'Your library is empty',
  'library.empty.body': 'Drop audio files anywhere, or import them from this device.',
  'library.noMatches.title': 'No matches',
  'library.noMatches.body': 'Nothing found for “{query}”.',
  'library.filtered': '{shown} of {total}',

  'liked.empty.title': 'No liked tracks yet',
  'liked.empty.body': 'Tap the heart on any track to save it here.',
  'liked.empty.inline': 'No liked tracks yet. Tap the heart on any track to save it here.',

  'section.playlists': 'Playlists',
  'section.likedTracks': 'Liked tracks',

  'playlist.new': 'New playlist',
  'playlist.notFound': 'Playlist not found',
  'playlist.notFound.body': "The playlist you're looking for doesn't exist.",
  'playlist.backToPlaylists': 'Back to playlists',
  'playlist.typeLabel': 'Playlist',
  'playlist.rename': 'Rename playlist',
  'playlist.renameShort': 'Rename',
  'playlist.delete': 'Delete playlist',
  'playlist.deleteShort': 'Delete',
  'playlist.deleteConfirm': 'Delete “{name}”? The tracks themselves stay in your library.',
  'playlist.empty.title': 'This playlist is empty',
  'playlist.empty.body': 'Open the ⋯ menu on any track and choose “Add to playlist”.',
  'playlist.noTracks': 'This playlist has no tracks yet.',
  'playlist.namePlaceholder': 'Playlist name',

  'playlists.empty.title': 'No playlists yet',
  'playlists.empty.body': 'Create one, then add tracks from the ⋯ menu on any track.',

  'album.notFound': 'Album not found',
  'album.notFound.body': "The album you're looking for doesn't exist.",
  'album.noTracks': 'This album has no tracks yet.',

  'tracks.empty.title': 'No tracks',

  'action.play': 'Play',
  'action.pause': 'Pause',
  'action.playAll': 'Play all',
  'action.shuffle': 'Shuffle',
  'action.previous': 'Previous',
  'action.next': 'Next',
  'action.repeat': 'Repeat: {mode}',
  'action.mute': 'Mute',
  'action.unmute': 'Unmute',
  'action.volume': 'Volume',
  'action.seek': 'Seek',
  'action.like': 'Add to Liked',
  'action.unlike': 'Remove from Liked',
  'action.close': 'Close',
  'action.back': 'Back',
  'action.cancel': 'Cancel',
  'action.save': 'Save',
  'action.saving': 'Saving…',
  'action.create': 'Create',
  'action.clear': 'Clear',
  'action.addTracks': 'Add tracks',
  'action.dismiss': 'Dismiss',
  'action.cleaning': 'Cleaning…',
  'action.changeCover': 'Change cover',

  'repeat.off': 'off',
  'repeat.all': 'all',
  'repeat.one': 'one',

  'nowPlaying.title': 'Now playing',
  'nowPlaying.none': 'Now playing',
  'nowPlaying.library': 'Playing from Library',
  'nowPlaying.liked': 'Playing from Liked',
  'nowPlaying.search': 'Playing from search "{query}"',
  'nowPlaying.album': 'Playing from {name}',
  'nowPlaying.playlist': 'Playing from {name}',
  'nowPlaying.playing': 'Playing',
  'common.album': 'album',
  'common.playlist': 'playlist',
  'common.off': 'Off',
  'common.loading': 'Loading…',

  'queue.title': 'Queue',
  'queue.open': 'Open queue',
  'queue.close': 'Close queue',
  'queue.empty': 'Queue is empty',
  'queue.nowPlaying': 'Now Playing',
  'queue.upNext': 'Up Next ({n})',
  'queue.noUpcoming': 'No upcoming tracks',
  'queue.remove': 'Remove from queue',

  'player.region': 'Player',
  'player.openNowPlaying': 'Open now playing',
  'progress.of': '{current} of {total}',
  'badge.local': 'local',

  'menu.trackOptions': 'Track options',
  'menu.close': 'Close menu',
  'menu.addToPlaylist': 'Add to playlist',
  'menu.editInfo': 'Edit info / Cover',
  'menu.deleteConfirm': 'Delete “{title}” from this device? The imported audio file will be removed.',
  'menu.deleteLocal': 'Delete from this device',
  'menu.removeFromPlaylist': 'Remove from this playlist',
  'menu.noPlaylists': 'No playlists yet.',
  'menu.createAndAdd': 'Create & add',

  'editor.title': 'Edit track info',
  'editor.heading': 'Edit info & cover',
  'editor.clickOrDrop': 'Click or drop an image',
  'editor.chooseImage': 'Choose image…',
  'editor.resetCover': 'Reset to default cover',
  'editor.titleLabel': 'Title',
  'editor.titlePlaceholder': 'Track title',
  'editor.artistLabel': 'Artist',
  'editor.artistPlaceholder': 'Artist',

  'search.placeholder': 'Search title or artist',
  'search.aria': 'Search tracks',
  'search.clear': 'Clear search',

  'drop.title': 'Drop to add',
  'drop.subtitle': 'MP3, M4A, WAV or OGG · stored on this device',

  'import.adding': 'Adding {done} / {total}',
  'import.alreadyRunning': 'An import is already running',
  'import.notAudio': 'Not an audio file',
  'import.duplicate': 'Already added',
  'import.noSpace': 'Not enough storage space',
  'import.failed': 'Import failed',
  'import.added.one': '{n} track added',
  'import.added.few': '{n} tracks added',
  'import.added.many': '{n} tracks added',
  'import.added.other': '{n} tracks added',
  'import.skipped': '{n} skipped',
  'import.nothingAdded': 'Nothing was added',
  'import.deleteFailed': 'Could not delete the track',
  'import.imageFailed': "That image couldn't be processed",
  'import.saveFailed': 'Could not save changes',

  'meta.unsupported': "This browser can't play .{ext} files",
  'meta.unknownArtist': 'Unknown artist',

  'duration.min': '{n} min',
  'duration.hr': '{n} hr',
  'duration.hrMin': '{h} hr {m} min',

  'settings.title': 'Settings',
  'settings.back': 'Back to library',
  'settings.open': 'Open settings',
  'settings.close': 'Close settings',
  'settings.language': 'Language',
  'settings.languageHint': 'Interface language.',
  'settings.appearance': 'Appearance',
  'settings.theme': 'Theme',
  'settings.themeHint': 'Overall surface tone.',
  'settings.accent': 'Accent color',
  'settings.accentHint': 'Used for highlights, active states and controls.',
  'settings.playback': 'Playback & Audio',
  'settings.quality': 'Audio quality',
  'settings.qualityHint': 'Preferred streaming quality.',
  'settings.crossfade': 'Crossfade',
  'settings.crossfadeHint': 'Blend the end of one track into the next.',
  'settings.crossfadeAria': 'Crossfade duration',
  'settings.data': 'Data & Storage',
  'settings.cleanCache': 'Clean cache',
  'settings.cleanCacheHint': 'Clears temporary browser caches. Your library and playlists are kept.',
  'settings.about': 'About',
  'settings.aboutHint': 'A minimal offline-first music player.',
  'settings.cacheCleared': 'Cache cleared · {n} removed',
  'settings.cacheClearedPlain': 'Cache cleared',
  'settings.cacheFailed': 'Could not clear the cache',

  'quality.normal': 'Normal',
  'quality.high': 'High',
  'quality.lossless': 'Lossless',
} as const

export type TKey = keyof typeof en
type Dict = Partial<Record<TKey, string>>

const uz: Dict = {
  'nav.library': 'Kutubxona',
  'nav.albums': 'Albomlar',
  'nav.primary': 'Asosiy',

  'count.track.one': '{n} ta trek',
  'count.track.other': '{n} ta trek',
  'count.playlist.one': '{n} ta pleylist',
  'count.playlist.other': '{n} ta pleylist',
  'count.liked': '{n} ta yoqtirilgan',

  'library.error.title': 'Kutubxonangizni yuklab bo‘lmadi',
  'library.error.body': 'library.json mavjudligini va 2-versiyada ekanini tekshiring.',
  'library.error.short': 'Kutubxonangizni yuklab bo‘lmadi.',
  'library.loading': 'Kutubxona yuklanmoqda…',
  'library.empty.title': 'Kutubxonangiz bo‘sh',
  'library.empty.body': 'Audio fayllarni istalgan joyga tashlang yoki shu qurilmadan import qiling.',
  'library.noMatches.title': 'Moslik topilmadi',
  'library.noMatches.body': '“{query}” bo‘yicha hech narsa topilmadi.',
  'library.filtered': '{total} dan {shown}',

  'liked.empty.title': 'Hozircha yoqtirilgan treklar yo‘q',
  'liked.empty.body': 'Saqlash uchun istalgan trekdagi yurakchani bosing.',
  'liked.empty.inline': 'Hozircha yoqtirilgan treklar yo‘q. Saqlash uchun istalgan trekdagi yurakchani bosing.',

  'section.playlists': 'Pleylistlar',
  'section.likedTracks': 'Yoqtirilgan treklar',

  'playlist.new': 'Yangi pleylist',
  'playlist.notFound': 'Pleylist topilmadi',
  'playlist.notFound.body': 'Siz izlagan pleylist mavjud emas.',
  'playlist.backToPlaylists': 'Pleylistlarga qaytish',
  'playlist.typeLabel': 'Pleylist',
  'playlist.rename': 'Pleylist nomini o‘zgartirish',
  'playlist.renameShort': 'Nomini o‘zgartirish',
  'playlist.delete': 'Pleylistni o‘chirish',
  'playlist.deleteShort': 'O‘chirish',
  'playlist.deleteConfirm': '“{name}” o‘chirilsinmi? Treklarning o‘zi kutubxonangizda qoladi.',
  'playlist.empty.title': 'Bu pleylist bo‘sh',
  'playlist.empty.body': 'Istalgan trekdagi ⋯ menyusini ochib, “Pleylistga qo‘shish”ni tanlang.',
  'playlist.noTracks': 'Bu pleylistda hozircha trek yo‘q.',
  'playlist.namePlaceholder': 'Pleylist nomi',

  'playlists.empty.title': 'Hozircha pleylist yo‘q',
  'playlists.empty.body': 'Bittasini yarating, so‘ng istalgan trekdagi ⋯ menyusidan trek qo‘shing.',

  'album.notFound': 'Albom topilmadi',
  'album.notFound.body': 'Siz izlagan albom mavjud emas.',
  'album.noTracks': 'Bu albomda hozircha trek yo‘q.',

  'tracks.empty.title': 'Trek yo‘q',

  'action.play': 'Ijro etish',
  'action.pause': 'To‘xtatish',
  'action.playAll': 'Hammasini ijro etish',
  'action.shuffle': 'Aralashtirish',
  'action.previous': 'Oldingi',
  'action.next': 'Keyingi',
  'action.repeat': 'Takrorlash: {mode}',
  'action.mute': 'Ovozsiz qilish',
  'action.unmute': 'Ovozni yoqish',
  'action.volume': 'Ovoz balandligi',
  'action.seek': 'Vaqtni o‘zgartirish',
  'action.like': 'Yoqtirilganlarga qo‘shish',
  'action.unlike': 'Yoqtirilganlardan olib tashlash',
  'action.close': 'Yopish',
  'action.back': 'Orqaga',
  'action.cancel': 'Bekor qilish',
  'action.save': 'Saqlash',
  'action.saving': 'Saqlanmoqda…',
  'action.create': 'Yaratish',
  'action.clear': 'Tozalash',
  'action.addTracks': 'Trek qo‘shish',
  'action.dismiss': 'Yopish',
  'action.cleaning': 'Tozalanmoqda…',
  'action.changeCover': 'Muqovani o‘zgartirish',

  'repeat.off': 'o‘chiq',
  'repeat.all': 'hammasi',
  'repeat.one': 'bittasi',

  'nowPlaying.title': 'Hozir ijro etilmoqda',
  'nowPlaying.none': 'Hozir ijro etilmoqda',
  'nowPlaying.library': 'Kutubxonadan ijro etilmoqda',
  'nowPlaying.liked': 'Yoqtirilganlardan ijro etilmoqda',
  'nowPlaying.search': '“{query}” qidiruvidan ijro etilmoqda',
  'nowPlaying.album': '“{name}” dan ijro etilmoqda',
  'nowPlaying.playlist': '“{name}” dan ijro etilmoqda',
  'nowPlaying.playing': 'Ijro etilmoqda',
  'common.album': 'albom',
  'common.playlist': 'pleylist',
  'common.off': 'O‘chiq',
  'common.loading': 'Yuklanmoqda…',

  'queue.title': 'Navbat',
  'queue.open': 'Navbatni ochish',
  'queue.close': 'Navbatni yopish',
  'queue.empty': 'Navbat bo‘sh',
  'queue.nowPlaying': 'Hozir ijro etilmoqda',
  'queue.upNext': 'Keyingi ({n})',
  'queue.noUpcoming': 'Keyingi treklar yo‘q',
  'queue.remove': 'Navbatdan olib tashlash',

  'player.region': 'Pleyer',
  'player.openNowPlaying': 'Ijro ekranini ochish',
  'progress.of': '{current} / {total}',
  'badge.local': 'mahalliy',

  'menu.trackOptions': 'Trek parametrlari',
  'menu.close': 'Menyuni yopish',
  'menu.addToPlaylist': 'Pleylistga qo‘shish',
  'menu.editInfo': 'Ma’lumot / muqovani tahrirlash',
  'menu.deleteConfirm': '“{title}” shu qurilmadan o‘chirilsinmi? Import qilingan audio fayl o‘chiriladi.',
  'menu.deleteLocal': 'Shu qurilmadan o‘chirish',
  'menu.removeFromPlaylist': 'Bu pleylistdan olib tashlash',
  'menu.noPlaylists': 'Hozircha pleylist yo‘q.',
  'menu.createAndAdd': 'Yaratish va qo‘shish',

  'editor.title': 'Trek ma’lumotlarini tahrirlash',
  'editor.heading': 'Ma’lumot va muqovani tahrirlash',
  'editor.clickOrDrop': 'Rasmni bosing yoki tashlang',
  'editor.chooseImage': 'Rasm tanlash…',
  'editor.resetCover': 'Standart muqovaga qaytarish',
  'editor.titleLabel': 'Nom',
  'editor.titlePlaceholder': 'Trek nomi',
  'editor.artistLabel': 'Ijrochi',
  'editor.artistPlaceholder': 'Ijrochi',

  'search.placeholder': 'Nom yoki ijrochi bo‘yicha qidirish',
  'search.aria': 'Treklarni qidirish',
  'search.clear': 'Qidiruvni tozalash',

  'drop.title': 'Qo‘shish uchun tashlang',
  'drop.subtitle': 'MP3, M4A, WAV yoki OGG · shu qurilmada saqlanadi',

  'import.adding': 'Qo‘shilmoqda {done} / {total}',
  'import.alreadyRunning': 'Import allaqachon davom etmoqda',
  'import.notAudio': 'Audio fayl emas',
  'import.duplicate': 'Allaqachon qo‘shilgan',
  'import.noSpace': 'Xotira yetarli emas',
  'import.failed': 'Import amalga oshmadi',
  'import.added.one': '{n} ta trek qo‘shildi',
  'import.added.other': '{n} ta trek qo‘shildi',
  'import.skipped': '{n} ta o‘tkazib yuborildi',
  'import.nothingAdded': 'Hech narsa qo‘shilmadi',
  'import.deleteFailed': 'Trekni o‘chirib bo‘lmadi',
  'import.imageFailed': 'Bu rasmni qayta ishlab bo‘lmadi',
  'import.saveFailed': 'O‘zgarishlarni saqlab bo‘lmadi',

  'meta.unsupported': 'Bu brauzer .{ext} fayllarni ijro eta olmaydi',
  'meta.unknownArtist': 'Noma’lum ijrochi',

  'duration.min': '{n} daq',
  'duration.hr': '{n} soat',
  'duration.hrMin': '{h} soat {m} daq',

  'settings.title': 'Sozlamalar',
  'settings.back': 'Kutubxonaga qaytish',
  'settings.open': 'Sozlamalarni ochish',
  'settings.close': 'Sozlamalarni yopish',
  'settings.language': 'Til',
  'settings.languageHint': 'Interfeys tili.',
  'settings.appearance': 'Ko‘rinish',
  'settings.theme': 'Mavzu',
  'settings.themeHint': 'Umumiy yuza rangi.',
  'settings.accent': 'Urg‘u rangi',
  'settings.accentHint': 'Belgilash, faol holatlar va boshqaruvlar uchun ishlatiladi.',
  'settings.playback': 'Ijro va audio',
  'settings.quality': 'Audio sifati',
  'settings.qualityHint': 'Afzal ko‘rilgan oqim sifati.',
  'settings.crossfade': 'Krossfade',
  'settings.crossfadeHint': 'Bir trekning oxirini keyingisiga qo‘shib yuborish.',
  'settings.crossfadeAria': 'Krossfade davomiyligi',
  'settings.data': 'Ma’lumot va xotira',
  'settings.cleanCache': 'Keshni tozalash',
  'settings.cleanCacheHint': 'Vaqtinchalik brauzer keshlarini tozalaydi. Kutubxona va pleylistlaringiz saqlanadi.',
  'settings.about': 'Ilova haqida',
  'settings.aboutHint': 'Minimal, avvalo oflayn ishlaydigan musiqa pleyeri.',
  'settings.cacheCleared': 'Kesh tozalandi · {n} ta o‘chirildi',
  'settings.cacheClearedPlain': 'Kesh tozalandi',
  'settings.cacheFailed': 'Keshni tozalab bo‘lmadi',

  'quality.normal': 'Oddiy',
  'quality.high': `O'rta`,
  'quality.lossless': 'Yuqori',
}

const ru: Dict = {
  'nav.library': 'Библиотека',
  'nav.albums': 'Альбомы',
  'nav.primary': 'Основная',

  'count.track.one': '{n} трек',
  'count.track.few': '{n} трека',
  'count.track.many': '{n} треков',
  'count.track.other': '{n} трека',
  'count.playlist.one': '{n} плейлист',
  'count.playlist.few': '{n} плейлиста',
  'count.playlist.many': '{n} плейлистов',
  'count.playlist.other': '{n} плейлиста',
  'count.liked': '{n} в избранном',

  'library.error.title': 'Не удалось загрузить библиотеку',
  'library.error.body': 'Проверьте, что library.json существует и использует версию 2.',
  'library.error.short': 'Не удалось загрузить библиотеку.',
  'library.loading': 'Загрузка библиотеки…',
  'library.empty.title': 'Ваша библиотека пуста',
  'library.empty.body': 'Перетащите аудиофайлы в любое место или импортируйте их с этого устройства.',
  'library.noMatches.title': 'Совпадений нет',
  'library.noMatches.body': 'По запросу «{query}» ничего не найдено.',
  'library.filtered': '{shown} из {total}',

  'liked.empty.title': 'Пока нет избранных треков',
  'liked.empty.body': 'Нажмите на сердечко у любого трека, чтобы сохранить его здесь.',
  'liked.empty.inline': 'Пока нет избранных треков. Нажмите на сердечко у любого трека, чтобы сохранить его здесь.',

  'section.playlists': 'Плейлисты',
  'section.likedTracks': 'Избранные треки',

  'playlist.new': 'Новый плейлист',
  'playlist.notFound': 'Плейлист не найден',
  'playlist.notFound.body': 'Плейлист, который вы ищете, не существует.',
  'playlist.backToPlaylists': 'К плейлистам',
  'playlist.typeLabel': 'Плейлист',
  'playlist.rename': 'Переименовать плейлист',
  'playlist.renameShort': 'Переименовать',
  'playlist.delete': 'Удалить плейлист',
  'playlist.deleteShort': 'Удалить',
  'playlist.deleteConfirm': 'Удалить «{name}»? Сами треки останутся в вашей библиотеке.',
  'playlist.empty.title': 'Этот плейлист пуст',
  'playlist.empty.body': 'Откройте меню ⋯ у любого трека и выберите «Добавить в плейлист».',
  'playlist.noTracks': 'В этом плейлисте пока нет треков.',
  'playlist.namePlaceholder': 'Название плейлиста',

  'playlists.empty.title': 'Пока нет плейлистов',
  'playlists.empty.body': 'Создайте плейлист, затем добавляйте треки из меню ⋯ у любого трека.',

  'album.notFound': 'Альбом не найден',
  'album.notFound.body': 'Альбом, который вы ищете, не существует.',
  'album.noTracks': 'В этом альбоме пока нет треков.',

  'tracks.empty.title': 'Нет треков',

  'action.play': 'Воспроизвести',
  'action.pause': 'Пауза',
  'action.playAll': 'Воспроизвести всё',
  'action.shuffle': 'Перемешать',
  'action.previous': 'Предыдущий',
  'action.next': 'Следующий',
  'action.repeat': 'Повтор: {mode}',
  'action.mute': 'Выключить звук',
  'action.unmute': 'Включить звук',
  'action.volume': 'Громкость',
  'action.seek': 'Перемотка',
  'action.like': 'Добавить в избранное',
  'action.unlike': 'Убрать из избранного',
  'action.close': 'Закрыть',
  'action.back': 'Назад',
  'action.cancel': 'Отмена',
  'action.save': 'Сохранить',
  'action.saving': 'Сохранение…',
  'action.create': 'Создать',
  'action.clear': 'Очистить',
  'action.addTracks': 'Добавить треки',
  'action.dismiss': 'Закрыть',
  'action.cleaning': 'Очистка…',
  'action.changeCover': 'Изменить обложку',

  'repeat.off': 'выкл',
  'repeat.all': 'все',
  'repeat.one': 'один',

  'nowPlaying.title': 'Сейчас играет',
  'nowPlaying.none': 'Сейчас играет',
  'nowPlaying.library': 'Играет из библиотеки',
  'nowPlaying.liked': 'Играет из избранного',
  'nowPlaying.search': 'Играет из поиска «{query}»',
  'nowPlaying.album': 'Играет из «{name}»',
  'nowPlaying.playlist': 'Играет из «{name}»',
  'nowPlaying.playing': 'Играет',
  'common.album': 'альбом',
  'common.playlist': 'плейлист',
  'common.off': 'Выкл',
  'common.loading': 'Загрузка…',

  'queue.title': 'Очередь',
  'queue.open': 'Открыть очередь',
  'queue.close': 'Закрыть очередь',
  'queue.empty': 'Очередь пуста',
  'queue.nowPlaying': 'Сейчас играет',
  'queue.upNext': 'Далее ({n})',
  'queue.noUpcoming': 'Нет следующих треков',
  'queue.remove': 'Убрать из очереди',

  'player.region': 'Плеер',
  'player.openNowPlaying': 'Открыть экран воспроизведения',
  'progress.of': '{current} из {total}',
  'badge.local': 'локальный',

  'menu.trackOptions': 'Параметры трека',
  'menu.close': 'Закрыть меню',
  'menu.addToPlaylist': 'Добавить в плейлист',
  'menu.editInfo': 'Изменить данные / обложку',
  'menu.deleteConfirm': 'Удалить «{title}» с этого устройства? Импортированный аудиофайл будет удалён.',
  'menu.deleteLocal': 'Удалить с этого устройства',
  'menu.removeFromPlaylist': 'Убрать из этого плейлиста',
  'menu.noPlaylists': 'Пока нет плейлистов.',
  'menu.createAndAdd': 'Создать и добавить',

  'editor.title': 'Изменить данные трека',
  'editor.heading': 'Изменить данные и обложку',
  'editor.clickOrDrop': 'Нажмите или перетащите изображение',
  'editor.chooseImage': 'Выбрать изображение…',
  'editor.resetCover': 'Вернуть обложку по умолчанию',
  'editor.titleLabel': 'Название',
  'editor.titlePlaceholder': 'Название трека',
  'editor.artistLabel': 'Исполнитель',
  'editor.artistPlaceholder': 'Исполнитель',

  'search.placeholder': 'Поиск по названию или исполнителю',
  'search.aria': 'Поиск треков',
  'search.clear': 'Очистить поиск',

  'drop.title': 'Перетащите, чтобы добавить',
  'drop.subtitle': 'MP3, M4A, WAV или OGG · хранится на этом устройстве',

  'import.adding': 'Добавление {done} / {total}',
  'import.alreadyRunning': 'Импорт уже выполняется',
  'import.notAudio': 'Не аудиофайл',
  'import.duplicate': 'Уже добавлен',
  'import.noSpace': 'Недостаточно места',
  'import.failed': 'Не удалось импортировать',
  'import.added.one': 'Добавлен {n} трек',
  'import.added.few': 'Добавлено {n} трека',
  'import.added.many': 'Добавлено {n} треков',
  'import.added.other': 'Добавлено {n} трека',
  'import.skipped': 'Пропущено: {n}',
  'import.nothingAdded': 'Ничего не добавлено',
  'import.deleteFailed': 'Не удалось удалить трек',
  'import.imageFailed': 'Не удалось обработать это изображение',
  'import.saveFailed': 'Не удалось сохранить изменения',

  'meta.unsupported': 'Этот браузер не может воспроизводить файлы .{ext}',
  'meta.unknownArtist': 'Неизвестный исполнитель',

  'duration.min': '{n} мин',
  'duration.hr': '{n} ч',
  'duration.hrMin': '{h} ч {m} мин',

  'settings.title': 'Настройки',
  'settings.back': 'Назад к библиотеке',
  'settings.open': 'Открыть настройки',
  'settings.close': 'Закрыть настройки',
  'settings.language': 'Язык',
  'settings.languageHint': 'Язык интерфейса.',
  'settings.appearance': 'Внешний вид',
  'settings.theme': 'Тема',
  'settings.themeHint': 'Общий тон поверхностей.',
  'settings.accent': 'Акцентный цвет',
  'settings.accentHint': 'Используется для выделения, активных состояний и элементов управления.',
  'settings.playback': 'Воспроизведение и звук',
  'settings.quality': 'Качество звука',
  'settings.qualityHint': 'Предпочитаемое качество потока.',
  'settings.crossfade': 'Кроссфейд',
  'settings.crossfadeHint': 'Плавный переход от конца одного трека к началу следующего.',
  'settings.crossfadeAria': 'Длительность кроссфейда',
  'settings.data': 'Данные и хранилище',
  'settings.cleanCache': 'Очистить кэш',
  'settings.cleanCacheHint': 'Очищает временные кэши браузера. Библиотека и плейлисты сохраняются.',
  'settings.about': 'О приложении',
  'settings.aboutHint': 'Минималистичный музыкальный плеер, работающий в первую очередь офлайн.',
  'settings.cacheCleared': 'Кэш очищен · удалено: {n}',
  'settings.cacheClearedPlain': 'Кэш очищен',
  'settings.cacheFailed': 'Не удалось очистить кэш',

  'quality.normal': 'Обычное',
  'quality.high': 'Высокое',
  'quality.lossless': 'Без потерь',
}

function dictionaryFor(lang: Language): Dict {
  if (lang === 'ru') return ru
  if (lang === 'uz') return uz
  return en
}

function interpolate(template: string, params?: Record<string, string | number>): string {
  if (!params) return template
  return template.replace(/\{(\w+)\}/g, (_match, key: string) =>
    key in params ? String(params[key]) : `{${key}}`,
  )
}

export type Translator = (key: TKey, params?: Record<string, string | number>) => string

/** Translate a static UI string using the active language. */
export const t: Translator = (key, params) => {
  const lang = useSettings.getState().language
  const raw = dictionaryFor(lang)[key] ?? en[key]
  return interpolate(raw, params)
}

const pluralRules = new Map<Language, Intl.PluralRules>()

function rulesFor(lang: Language): Intl.PluralRules {
  let rules = pluralRules.get(lang)
  if (!rules) {
    rules = new Intl.PluralRules(lang)
    pluralRules.set(lang, rules)
  }
  return rules
}

/**
 * Count-aware translation: `base` is a plural key (e.g. `count.track`) resolved to
 * `base.<category>` via Intl.PluralRules, so Russian gets one/few/many correctly.
 */
export function tCount(base: string, n: number, params?: Record<string, string | number>): string {
  const lang = useSettings.getState().language
  const dict = dictionaryFor(lang) as Record<string, string | undefined>
  const source = en as unknown as Record<string, string | undefined>
  const category = rulesFor(lang).select(n)
  const raw =
    dict[`${base}.${category}`] ??
    dict[`${base}.other`] ??
    source[`${base}.${category}`] ??
    source[`${base}.other`] ??
    base
  return interpolate(raw, { n, ...params })
}

/** Subscribe a component to the active language and return the translator. */
export function useT(): Translator {
  useSettings((s) => s.language)
  return t
}
