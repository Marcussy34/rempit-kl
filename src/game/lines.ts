export type LineCategory =
  | 'ped_scold'
  | 'traffic_honk'
  | 'police_chase'
  | 'police_busted'
  | 'police_clear'
  | 'mamak_order'
  | 'sprint_rival'
  | 'tapau_pickup'
  | 'tapau_done'
  | 'tapau_late'
  | 'photo_snap'
  | 'recall';

export interface DialogueLine {
  id: string;
  speaker: string;
  text: string;
  en: string;
}

// Warm Manglish and Bahasa Malaysia dialogue bank with clear English translation glosses.
export const DIALOGUE_BANK: Record<LineCategory, readonly DialogueLine[]> = {
  ped_scold: [
    {
      id: 'scold_slow',
      speaker: 'Mak Cik',
      text: 'Eh dik, perlahan sikit lah!',
      en: 'Hey kid, slow down a bit!',
    },
    {
      id: 'scold_mata',
      speaker: 'Pak Cik',
      text: 'Hoi, mata letak mana ni?',
      en: 'Hey, where are you looking?',
    },
    {
      id: 'scold_tehtarik',
      speaker: 'Abang Office',
      text: 'Alamak, hampir tumpah teh tarik!',
      en: 'Oh no, almost spilled my teh tarik!',
    },
    {
      id: 'scold_zebra',
      speaker: 'Kakak',
      text: 'Lintasan belang ni bro, bagi jalan!',
      en: 'This is a crosswalk bro, give way!',
    },
    {
      id: 'scold_careful',
      speaker: 'Adik',
      text: 'Woi hati-hati sikit bang!',
      en: 'Whoa be careful bro!',
    },
    {
      id: 'scold_nasilemak',
      speaker: 'Uncle',
      text: 'Aiyo, nasib tak terbalik nasi lemak!',
      en: 'Oh man, lucky my nasi lemak stayed upright!',
    },
  ],
  traffic_honk: [
    {
      id: 'honk_dad_road',
      speaker: 'KL Driver',
      text: 'Oi, jalan bapak kau ke?!',
      en: 'Hey, does your dad own this road?!',
    },
    {
      id: 'honk_slow',
      speaker: 'KL Driver',
      text: 'Oi, slow sikit bro!',
      en: 'Hey, slow down a bit bro!',
    },
    {
      id: 'honk_front',
      speaker: 'Kakak Kereta',
      text: 'Abang, tengok depan lah!',
      en: 'Brother, watch where you are going!',
    },
    {
      id: 'honk_signal',
      speaker: 'Taxi Uncle',
      text: 'Pakai signal lah bang!',
      en: 'Use your turn signal bro!',
    },
    {
      id: 'honk_careful',
      speaker: 'Van Driver',
      text: 'Aiyo hati-hati sikit!',
      en: 'Whoa be careful there!',
    },
  ],
  police_chase: [
    {
      id: 'police_stop_side',
      speaker: 'Polis Trafik',
      text: 'Polis trafik sini, berhenti tepi!',
      en: 'Traffic police here, pull over to the side!',
    },
    {
      id: 'police_no_wheelie',
      speaker: 'Polis Trafik',
      text: 'Eh jangan buat wheelie tengah bandar!',
      en: 'Hey, do not pull wheelies in the city centre!',
    },
    {
      id: 'police_roadblock',
      speaker: 'Polis Trafik',
      text: 'Ada sekatan jalan depan tu, perlahan!',
      en: 'Roadblock right ahead, slow down!',
    },
    {
      id: 'police_aes_warn',
      speaker: 'Polis Trafik',
      text: 'Laju betul ni dik, turun gear sekarang!',
      en: 'Way too fast kid, shift down right now!',
    },
  ],
  police_busted: [
    {
      id: 'busted_saman',
      speaker: 'Polis Trafik',
      text: 'Okay dik, lesen dengan saman siap ya.',
      en: 'Alright kid, license out, your ticket is ready.',
    },
    {
      id: 'busted_next_time',
      speaker: 'Polis Trafik',
      text: 'Lain kali jangan rempit depan balai lah.',
      en: 'Next time do not rev right past the station.',
    },
    {
      id: 'busted_errand',
      speaker: 'Polis Trafik',
      text: 'Tak cukup tunai? Tolong susun kon tepi jalan dulu.',
      en: 'Short on cash? Help line up the roadside cones first.',
    },
  ],
  police_clear: [
    {
      id: 'clear_phew',
      speaker: 'Kapcai Rider',
      text: 'Fuh, nasib baik dah lepas!',
      en: 'Phew, lucky we got clear!',
    },
    {
      id: 'clear_chill',
      speaker: 'Kapcai Rider',
      text: 'Jalan dah tenang balik, bawak santai sikit.',
      en: 'Roads are calm again, ride easy for a bit.',
    },
    {
      id: 'clear_mamak',
      speaker: 'Kapcai Rider',
      text: 'Line clear bro, jom singgah mamak!',
      en: 'Coast is clear bro, let us stop by the mamak!',
    },
  ],
  mamak_order: [
    {
      id: 'mamak_teh_tarik',
      speaker: 'Mamak Boss',
      text: 'Teh tarik kurang manis satu, bos!',
      en: 'One less-sweet teh tarik coming up, boss!',
    },
    {
      id: 'mamak_roti_canai',
      speaker: 'Mamak Boss',
      text: 'Roti canai garing kuah banjir siap!',
      en: 'Crispy roti canai flooded with dhal is ready!',
    },
    {
      id: 'alor_char_kuey_teow',
      speaker: 'Wok Chef',
      text: 'Char Kuey Teow wok hei Jalan Alor baru angkat!',
      en: 'Smoky Jalan Alor Char Kuey Teow fresh off the wok!',
    },
    {
      id: 'mamak_nasi_lemak',
      speaker: 'Mak Cik Gerai',
      text: 'Nasi lemak sambal pedas extra bilis, mantap!',
      en: 'Spicy nasi lemak with extra anchovies, awesome!',
    },
  ],
  sprint_rival: [
    {
      id: 'rival_go',
      speaker: 'Aiman Y15',
      text: 'Jom tengok siapa sampai KLCC dulu malam ni!',
      en: 'Let us see who reaches KLCC first tonight!',
    },
    {
      id: 'rival_close',
      speaker: 'Farah RS150',
      text: 'Wah rapat betul line kau bro, mantap!',
      en: 'Whoa tight racing line bro, nice!',
    },
    {
      id: 'rival_finish',
      speaker: 'Danish EX5',
      text: 'Syok perlumbaan tadi, lepas ni teh tarik!',
      en: 'Awesome race just now, teh tarik after this!',
    },
    {
      id: 'sprint_finish',
      speaker: 'Night Sprint',
      text: 'Mantap! Garisan penamat dah lepas.',
      en: 'Awesome! You crossed the finish line.',
    },
  ],
  tapau_pickup: [
    {
      id: 'tapau_picked',
      speaker: 'TapauNow',
      text: 'Bungkusan dah ambil! Hantar panas-panas sekarang.',
      en: 'Order picked up! Deliver it while it is hot.',
    },
    {
      id: 'tapau_careful_soup',
      speaker: 'Abang Gerai',
      text: 'Hati-hati bro, jangan tumpah kuah kat selekoh!',
      en: 'Careful bro, do not spill the gravy on corners!',
    },
    {
      id: 'tapau_hungry',
      speaker: 'TapauNow',
      text: 'Pelanggan dah lapar ni, steady dan laju sikit!',
      en: 'Customer is hungry, ride smooth and snappy!',
    },
  ],
  tapau_done: [
    {
      id: 'tapau_done',
      speaker: 'TapauNow',
      text: 'Terima kasih dik! Makanan sampai masih panas.',
      en: 'Thanks kid! The food arrived piping hot.',
    },
    {
      id: 'tapau_tip',
      speaker: 'Pelanggan',
      text: 'Laju betul servis malam ni, terbaik lah!',
      en: 'Super fast service tonight, you are the best!',
    },
    {
      id: 'tapau_repeat',
      speaker: 'Pelanggan',
      text: 'Wah bau sedap lagi, nanti order dengan bro lagi!',
      en: 'Wow it still smells amazing, will order from you again!',
    },
  ],
  tapau_late: [
    {
      id: 'tapau_late',
      speaker: 'TapauNow',
      text: 'Alamak, makanan dah sejuk. Cuba lagi lain kali!',
      en: 'Oh no, the food went cold. Try again next time!',
    },
    {
      id: 'tapau_late_jam',
      speaker: 'TapauNow',
      text: 'Jalan sesak teruk tadi, lain kali kita pecut awal sikit.',
      en: 'Traffic was brutal back there, next time we leave earlier.',
    },
    {
      id: 'tapau_late_retry',
      speaker: 'Pelanggan',
      text: 'Takpe bro, nasib jalan KL sibuk. Cuba lagi ya!',
      en: 'No worries bro, KL roads are busy. Give it another go!',
    },
  ],
  photo_snap: [
    {
      id: 'photo_cantik',
      speaker: 'Jurugambar',
      text: 'Cantik gila sudut ni, terus masuk album!',
      en: 'Insanely nice angle, straight into the album!',
    },
    {
      id: 'photo_neon',
      speaker: 'Pelancong',
      text: 'Wah lampu KL malam ni memang lawa betul!',
      en: 'Wow the KL lights tonight look truly gorgeous!',
    },
    {
      id: 'photo_three_star',
      speaker: 'Kapcai Rider',
      text: 'Gaya pro habis ni, tiga bintang dalam tangan!',
      en: 'Total pro framing right there, three stars locked in!',
    },
  ],
  recall: [
    {
      id: 'bike_recall',
      speaker: 'Kapcai',
      text: 'Fuh, moto dah sampai tepi jalan!',
      en: 'Phew, your bike rolled right back to the kerb!',
    },
    {
      id: 'recall_ready',
      speaker: 'Kapcai',
      text: 'Moto dah sedia kat tepi, jom sambung ronda.',
      en: 'Bike is waiting by the kerb, let us keep riding.',
    },
    {
      id: 'recall_safe',
      speaker: 'Kapcai',
      text: 'Tak sesat pun, saya tunggu depan simpang ni.',
      en: 'Not lost at all, waiting right by this junction.',
    },
  ],
};

const LINE_INDEX = new Map<string, DialogueLine>();
for (const lines of Object.values(DIALOGUE_BANK)) {
  for (const line of lines) {
    LINE_INDEX.set(line.id, line);
  }
}

// Selects a dialogue line deterministically when seed is supplied, or randomly otherwise.
export function pickLine(category: LineCategory, seed?: number): DialogueLine {
  const lines = DIALOGUE_BANK[category];
  if (typeof seed === 'number' && Number.isFinite(seed)) {
    const idx = Math.abs(Math.floor(seed)) % lines.length;
    return lines[idx];
  }
  return lines[Math.floor(Math.random() * lines.length)];
}

// Looks up a dialogue entry by unique ID across all categories.
export function findLineById(id: string): DialogueLine | undefined {
  return LINE_INDEX.get(id);
}
