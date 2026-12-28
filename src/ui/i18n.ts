import type { Lang } from '../core/types.ts';

export type { Lang };

// Complete typed registry of UI copy keys used across Title, HUD, Foot, Jobs, Bengkel, Map, Album, and Settings.
export const I18N_KEYS = [
  'title.tagline',
  'title.subtitle',
  'title.play',
  'title.continue',
  'title.controlsHint',
  'hud.speedLabel',
  'hud.limitLabel',
  'hud.gearLabel',
  'hud.heatLabel',
  'hud.walletLabel',
  'hud.finesLabel',
  'hud.comboLabel',
  'hud.boostLabel',
  'hud.districtLabel',
  'hud.districtCity',
  'hud.districtHeritage',
  'hud.heatClear',
  'hud.heatAlert',
  'hud.heatChase',
  'hud.heatRoadblock',
  'hud.samanTitle',
  'hud.samanSpeed',
  'hud.samanLimit',
  'hud.samanFine',
  'hud.samanStreet',
  'hud.samanDismiss',
  'hud.radioLabel',
  'hud.radioOff',
  'hud.mutedLabel',
  'hud.cameraChase',
  'hud.cameraFirstPerson',
  'hud.cameraPhoto',
  'foot.dismount',
  'foot.mount',
  'foot.recall',
  'foot.interact',
  'foot.mamakOrder',
  'foot.mamakBoost',
  'foot.parkedBike',
  'foot.walkHint',
  'foot.enterBengkel',
  'foot.startSprint',
  'foot.startTapau',
  'jobs.title',
  'jobs.sprintTitle',
  'jobs.sprintDesc',
  'jobs.sprintStart',
  'jobs.sprintPosition',
  'jobs.sprintCheckpoint',
  'jobs.sprintBest',
  'jobs.tapauTitle',
  'jobs.tapauDesc',
  'jobs.tapauStart',
  'jobs.tapauPickup',
  'jobs.tapauDropoff',
  'jobs.tapauTimeLeft',
  'jobs.tapauDone',
  'jobs.photoTitle',
  'jobs.photoDesc',
  'jobs.photoSnap',
  'jobs.photoProgress',
  'jobs.errandTitle',
  'jobs.cancel',
  'jobs.reward',
  'bengkel.title',
  'bengkel.subtitle',
  'bengkel.tabPaint',
  'bengkel.tabRims',
  'bengkel.tabStickers',
  'bengkel.tabExhaust',
  'bengkel.stickerNone',
  'bengkel.stickerRacing',
  'bengkel.stickerStripe',
  'bengkel.stickerFlame',
  'bengkel.exhaustStock',
  'bengkel.exhaustOpen',
  'bengkel.exhaustRacing',
  'bengkel.buy',
  'bengkel.equip',
  'bengkel.equipped',
  'bengkel.owned',
  'bengkel.notEnoughCash',
  'bengkel.close',
  'bengkel.previewHint',
  'map.title',
  'map.legendMamak',
  'map.legendBengkel',
  'map.legendSprint',
  'map.legendTapau',
  'map.legendCamera',
  'map.legendLandmark',
  'map.fastTravel',
  'map.youAreHere',
  'map.close',
  'album.title',
  'album.empty',
  'album.stars',
  'album.captured',
  'album.missing',
  'album.takePhoto',
  'album.close',
  'settings.title',
  'settings.language',
  'settings.langEn',
  'settings.langBm',
  'settings.gloss',
  'settings.glossDesc',
  'settings.quality',
  'settings.qualityLow',
  'settings.qualityHigh',
  'settings.timeOfDay',
  'settings.timeDawn',
  'settings.timeNoon',
  'settings.timeDusk',
  'settings.timeNight',
  'settings.rain',
  'settings.rainDry',
  'settings.rainDrizzle',
  'settings.rainMonsoon',
  'settings.audio',
  'settings.audioMute',
  'settings.audioUnmute',
  'settings.controls',
  'settings.ctrlRide',
  'settings.ctrlStunt',
  'settings.ctrlSignal',
  'settings.ctrlHorn',
  'settings.ctrlCamera',
  'settings.ctrlFoot',
  'settings.ctrlRecall',
  'settings.ctrlRadio',
  'settings.ctrlMap',
  'settings.ctrlPhoto',
  'settings.ctrlWeather',
  'settings.close',
] as const;

export type I18nKey = (typeof I18N_KEYS)[number];

const MESSAGES: Record<I18nKey, Record<Lang, string>> = {
  'title.tagline': {
    en: 'Ride Across Kuala Lumpur',
    bm: 'Meronda Kuala Lumpur',
  },
  'title.subtitle': {
    en: 'Lane-split past traffic, sip teh tarik, and chase the skyline.',
    bm: 'Selit trafik, pekena teh tarik, dan kejar latar langit.',
  },
  'title.play': {
    en: 'Start Riding',
    bm: 'Mula Menunggang',
  },
  'title.continue': {
    en: 'Continue Ride',
    bm: 'Sambung Ronda',
  },
  'title.controlsHint': {
    en: 'Click or press any key to unlock street audio.',
    bm: 'Klik atau tekan kekunci untuk aktifkan bunyi jalan.',
  },
  'hud.speedLabel': {
    en: 'Speed',
    bm: 'Laju',
  },
  'hud.limitLabel': {
    en: 'Limit',
    bm: 'Had',
  },
  'hud.gearLabel': {
    en: 'Gear',
    bm: 'Gear Semasa',
  },
  'hud.heatLabel': {
    en: 'Heat',
    bm: 'Tahap Kejar',
  },
  'hud.walletLabel': {
    en: 'Wallet',
    bm: 'Tunai',
  },
  'hud.finesLabel': {
    en: 'Unpaid Fines',
    bm: 'Saman Tertunggak',
  },
  'hud.comboLabel': {
    en: 'Combo',
    bm: 'Kombo Aksi',
  },
  'hud.boostLabel': {
    en: 'Mamak Boost',
    bm: 'Tenaga Mamak',
  },
  'hud.districtLabel': {
    en: 'District',
    bm: 'Kawasan',
  },
  'hud.districtCity': {
    en: 'City Centre',
    bm: 'Pusat Bandar',
  },
  'hud.districtHeritage': {
    en: 'Heritage Quarter',
    bm: 'Kawasan Warisan',
  },
  'hud.heatClear': {
    en: 'All Clear',
    bm: 'Tiada Kejaran',
  },
  'hud.heatAlert': {
    en: 'Patrol Alert',
    bm: 'Perhatian Polis',
  },
  'hud.heatChase': {
    en: 'Active Chase',
    bm: 'Sedang Dikejar',
  },
  'hud.heatRoadblock': {
    en: 'Roadblock Ahead',
    bm: 'Sekatan Jalan',
  },
  'hud.samanTitle': {
    en: 'Speed Camera Notice',
    bm: 'Notis Kamera Had Laju',
  },
  'hud.samanSpeed': {
    en: 'Recorded Speed',
    bm: 'Kelajuan Direkod',
  },
  'hud.samanLimit': {
    en: 'Posted Limit',
    bm: 'Had Ditetapkan',
  },
  'hud.samanFine': {
    en: 'Compound Amount',
    bm: 'Jumlah Kompaun',
  },
  'hud.samanStreet': {
    en: 'Location',
    bm: 'Lokasi',
  },
  'hud.samanDismiss': {
    en: 'Got It',
    bm: 'Faham',
  },
  'hud.radioLabel': {
    en: 'Radio Channel',
    bm: 'Saluran Radio',
  },
  'hud.radioOff': {
    en: 'Radio Off',
    bm: 'Radio Tutup',
  },
  'hud.mutedLabel': {
    en: 'Sound Muted',
    bm: 'Bunyi Disenyapkan',
  },
  'hud.cameraChase': {
    en: 'Chase View',
    bm: 'Pandangan Belakang',
  },
  'hud.cameraFirstPerson': {
    en: 'Handlebar View',
    bm: 'Pandangan Pemegang',
  },
  'hud.cameraPhoto': {
    en: 'Photo View',
    bm: 'Pandangan Foto',
  },
  'foot.dismount': {
    en: 'Step Off Bike',
    bm: 'Turun Moto',
  },
  'foot.mount': {
    en: 'Hop Back On',
    bm: 'Naik Semula',
  },
  'foot.recall': {
    en: 'Call Bike Here',
    bm: 'Panggil Moto Sini',
  },
  'foot.interact': {
    en: 'Interact',
    bm: 'Berinteraksi',
  },
  'foot.mamakOrder': {
    en: 'Order Mamak Food',
    bm: 'Pesan Makan Mamak',
  },
  'foot.mamakBoost': {
    en: 'Energy Boost Active',
    bm: 'Tenaga Segar Aktif',
  },
  'foot.parkedBike': {
    en: 'Your Parked Bike',
    bm: 'Moto Anda Diparkir',
  },
  'foot.walkHint': {
    en: 'Walk closer to a stall, workshop, or your bike.',
    bm: 'Jalan lebih dekat ke gerai, bengkel, atau moto anda.',
  },
  'foot.enterBengkel': {
    en: 'Enter Workshop',
    bm: 'Masuk Bengkel',
  },
  'foot.startSprint': {
    en: 'Join Night Sprint',
    bm: 'Sertai Litar Malam',
  },
  'foot.startTapau': {
    en: 'Pick Up Tapau Job',
    bm: 'Ambil Kerja Tapau',
  },
  'jobs.title': {
    en: 'Street Jobs',
    bm: 'Tugasan Jalanan',
  },
  'jobs.sprintTitle': {
    en: 'Night Street Sprint',
    bm: 'Pecut Malam Bandar',
  },
  'jobs.sprintDesc': {
    en: 'Race four rival riders through the city checkpoint loop.',
    bm: 'Lumba empat penunggang pesaing di litar pusat bandar.',
  },
  'jobs.sprintStart': {
    en: 'Start Sprint',
    bm: 'Mula Lumba',
  },
  'jobs.sprintPosition': {
    en: 'Position',
    bm: 'Kedudukan',
  },
  'jobs.sprintCheckpoint': {
    en: 'Checkpoint',
    bm: 'Titik Semak',
  },
  'jobs.sprintBest': {
    en: 'Best Time',
    bm: 'Masa Terbaik',
  },
  'jobs.tapauTitle': {
    en: 'Tapau Express',
    bm: 'Hantar Tapau Pantas',
  },
  'jobs.tapauDesc': {
    en: 'Deliver hot street food across KL before it cools down.',
    bm: 'Hantar makanan panas merentas KL sebelum sejuk.',
  },
  'jobs.tapauStart': {
    en: 'Start Delivery',
    bm: 'Mula Hantar',
  },
  'jobs.tapauPickup': {
    en: 'Head to Pickup Stall',
    bm: 'Pergi ke Gerai Ambil',
  },
  'jobs.tapauDropoff': {
    en: 'Deliver While Hot',
    bm: 'Hantar Masih Panas',
  },
  'jobs.tapauTimeLeft': {
    en: 'Time Left',
    bm: 'Masa Berbaki',
  },
  'jobs.tapauDone': {
    en: 'Deliveries Done',
    bm: 'Hantaran Selesai',
  },
  'jobs.photoTitle': {
    en: 'KL Photo Hunt',
    bm: 'Cabaran Foto KL',
  },
  'jobs.photoDesc': {
    en: 'Frame ten city landmarks to earn three-star rewards.',
    bm: 'Rakam sepuluh mercu tanda bandar untuk ganjaran tiga bintang.',
  },
  'jobs.photoSnap': {
    en: 'Snap Landmark',
    bm: 'Rakam Mercu Tanda',
  },
  'jobs.photoProgress': {
    en: 'Landmarks Snapped',
    bm: 'Mercu Tanda Dirakam',
  },
  'jobs.errandTitle': {
    en: 'Roadside Cone Errand',
    bm: 'Tugasan Susun Kon',
  },
  'jobs.cancel': {
    en: 'Cancel Job',
    bm: 'Batal Tugasan',
  },
  'jobs.reward': {
    en: 'Reward',
    bm: 'Ganjaran',
  },
  'bengkel.title': {
    en: 'Custom Workshop',
    bm: 'Bengkel Ubah Suai',
  },
  'bengkel.subtitle': {
    en: 'Tune paint, rims, decals, and exhaust tone.',
    bm: 'Pilih cat, rim, pelekat, dan bunyi ekzos.',
  },
  'bengkel.tabPaint': {
    en: 'Paint',
    bm: 'Cat Badan',
  },
  'bengkel.tabRims': {
    en: 'Rims',
    bm: 'Rim Roda',
  },
  'bengkel.tabStickers': {
    en: 'Stickers',
    bm: 'Pelekat',
  },
  'bengkel.tabExhaust': {
    en: 'Exhaust',
    bm: 'Ekzos',
  },
  'bengkel.stickerNone': {
    en: 'Clean Body',
    bm: 'Badan Kosong',
  },
  'bengkel.stickerRacing': {
    en: 'Racing Numbers',
    bm: 'Nombor Lumba',
  },
  'bengkel.stickerStripe': {
    en: 'Twin Stripes',
    bm: 'Jalur Berkembar',
  },
  'bengkel.stickerFlame': {
    en: 'Neon Flames',
    bm: 'Api Neon',
  },
  'bengkel.exhaustStock': {
    en: 'Factory Pipe',
    bm: 'Ekzos Standard',
  },
  'bengkel.exhaustOpen': {
    en: 'Open Pipe',
    bm: 'Ekzos Terbuka',
  },
  'bengkel.exhaustRacing': {
    en: 'Track Pipe',
    bm: 'Ekzos Litar',
  },
  'bengkel.buy': {
    en: 'Unlock',
    bm: 'Beli',
  },
  'bengkel.equip': {
    en: 'Equip',
    bm: 'Pasang',
  },
  'bengkel.equipped': {
    en: 'Equipped',
    bm: 'Dipasang',
  },
  'bengkel.owned': {
    en: 'Owned',
    bm: 'Dimiliki',
  },
  'bengkel.notEnoughCash': {
    en: 'Not enough cash',
    bm: 'Tunai tidak cukup',
  },
  'bengkel.close': {
    en: 'Leave Workshop',
    bm: 'Keluar Bengkel',
  },
  'bengkel.previewHint': {
    en: 'Drag to inspect your kapcai.',
    bm: 'Seret untuk lihat kapcai anda.',
  },
  'map.title': {
    en: 'City Map',
    bm: 'Peta Bandar',
  },
  'map.legendMamak': {
    en: 'Mamak Stall',
    bm: 'Kedai Mamak',
  },
  'map.legendBengkel': {
    en: 'Workshop',
    bm: 'Bengkel Moto',
  },
  'map.legendSprint': {
    en: 'Sprint Start',
    bm: 'Mula Pecut',
  },
  'map.legendTapau': {
    en: 'Tapau Pickup',
    bm: 'Ambil Tapau',
  },
  'map.legendCamera': {
    en: 'Speed Camera',
    bm: 'Kamera Had Laju',
  },
  'map.legendLandmark': {
    en: 'Photo Landmark',
    bm: 'Mercu Tanda Foto',
  },
  'map.fastTravel': {
    en: 'Jump Here',
    bm: 'Terus ke Sini',
  },
  'map.youAreHere': {
    en: 'You Are Here',
    bm: 'Anda di Sini',
  },
  'map.close': {
    en: 'Close Map',
    bm: 'Tutup Peta',
  },
  'album.title': {
    en: 'Photo Album',
    bm: 'Album Gambar',
  },
  'album.empty': {
    en: 'No landmark photos yet. Switch to photo view and snap KL!',
    bm: 'Belum ada gambar mercu tanda. Tukar ke mod foto dan rakam KL!',
  },
  'album.stars': {
    en: 'Star Rating',
    bm: 'Penarafan Bintang',
  },
  'album.captured': {
    en: 'Captured',
    bm: 'Dirakam',
  },
  'album.missing': {
    en: 'Not Captured',
    bm: 'Belum Dirakam',
  },
  'album.takePhoto': {
    en: 'Open Camera',
    bm: 'Buka Kamera',
  },
  'album.close': {
    en: 'Close Album',
    bm: 'Tutup Album',
  },
  'settings.title': {
    en: 'Settings',
    bm: 'Tetapan',
  },
  'settings.language': {
    en: 'Interface Language',
    bm: 'Bahasa Antaramuka',
  },
  'settings.langEn': {
    en: 'English',
    bm: 'Inggeris',
  },
  'settings.langBm': {
    en: 'Malay',
    bm: 'Bahasa Melayu',
  },
  'settings.gloss': {
    en: 'English Subtitle Gloss',
    bm: 'Terjemahan Sarikata Inggeris',
  },
  'settings.glossDesc': {
    en: 'Show English meanings below Manglish street lines.',
    bm: 'Papar maksud Inggeris di bawah dialog jalanan.',
  },
  'settings.quality': {
    en: 'Graphics Quality',
    bm: 'Kualiti Grafik',
  },
  'settings.qualityLow': {
    en: 'Battery Saver',
    bm: 'Jimat Bateri',
  },
  'settings.qualityHigh': {
    en: 'High Detail',
    bm: 'Perincian Tinggi',
  },
  'settings.timeOfDay': {
    en: 'Time of Day',
    bm: 'Waktu Hari',
  },
  'settings.timeDawn': {
    en: 'Dawn',
    bm: 'Subuh',
  },
  'settings.timeNoon': {
    en: 'Afternoon',
    bm: 'Petang',
  },
  'settings.timeDusk': {
    en: 'Dusk',
    bm: 'Senja',
  },
  'settings.timeNight': {
    en: 'Midnight',
    bm: 'Tengah Malam',
  },
  'settings.rain': {
    en: 'Monsoon Weather',
    bm: 'Cuaca Monsun',
  },
  'settings.rainDry': {
    en: 'Clear Sky',
    bm: 'Langit Cerah',
  },
  'settings.rainDrizzle': {
    en: 'Light Rain',
    bm: 'Hujan Renyai',
  },
  'settings.rainMonsoon': {
    en: 'Heavy Downpour',
    bm: 'Hujan Lebat',
  },
  'settings.audio': {
    en: 'Sound Settings',
    bm: 'Tetapan Bunyi',
  },
  'settings.audioMute': {
    en: 'Mute Sound',
    bm: 'Senyapkan Bunyi',
  },
  'settings.audioUnmute': {
    en: 'Unmute Sound',
    bm: 'Aktifkan Bunyi',
  },
  'settings.controls': {
    en: 'Controls Guide',
    bm: 'Panduan Kawalan',
  },
  'settings.ctrlRide': {
    en: 'W A S D or Arrows to ride and steer',
    bm: 'W A S D atau Anak Panah untuk tunggang dan belok',
  },
  'settings.ctrlStunt': {
    en: 'Shift for wheelie, Space for Superman pose',
    bm: 'Shift untuk wheelie, Space untuk gaya Superman',
  },
  'settings.ctrlSignal': {
    en: 'Z and X for turn signals',
    bm: 'Z dan X untuk lampu isyarat',
  },
  'settings.ctrlHorn': {
    en: 'H to honk the kapcai horn',
    bm: 'H untuk bunyikan hon kapcai',
  },
  'settings.ctrlCamera': {
    en: 'C to switch camera angle',
    bm: 'C untuk tukar sudut kamera',
  },
  'settings.ctrlFoot': {
    en: 'E to step off, mount, or talk to stalls',
    bm: 'E untuk turun, naik, atau berborak di gerai',
  },
  'settings.ctrlRecall': {
    en: 'R to call your bike to the kerb',
    bm: 'R untuk panggil moto ke tepi jalan',
  },
  'settings.ctrlRadio': {
    en: 'Q to cycle radio stations',
    bm: 'Q untuk tukar saluran radio',
  },
  'settings.ctrlMap': {
    en: 'M to open the city map',
    bm: 'M untuk buka peta bandar',
  },
  'settings.ctrlPhoto': {
    en: 'P to enter photo mode and snap landmarks',
    bm: 'P untuk masuk mod foto dan rakam mercu tanda',
  },
  'settings.ctrlWeather': {
    en: 'T to cycle time of day and rain',
    bm: 'T untuk tukar waktu dan cuaca hujan',
  },
  'settings.close': {
    en: 'Done',
    bm: 'Selesai',
  },
};

// Returns localized UI copy with strict compile-time key checking.
export function t(key: I18nKey, lang: Lang): string {
  return MESSAGES[key][lang];
}
