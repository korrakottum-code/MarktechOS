// Clinics whose queue sheets we already know, with the Facebook pages that feed them.
// Used by the bulk import on /queue-match: a file is matched to a clinic by a word in its name.
export interface QueuePreset { name: string; words: string[]; pageIds: string[] }

export const QUEUE_PRESETS: QueuePreset[] = [
  { name: "A&B", words: ["a&b", "a & b", "aandb", "เอแอนด์บี"], pageIds: ["621271414401838"] },
  { name: "Be Bright", words: ["be bright", "bebright", "บีไบรท์"], pageIds: ["185315254959216"] },
  { name: "Carissa", words: ["carissa", "คาริสา"], pageIds: ["113118094749482", "341254989073855"] },
  { name: "De Nova", words: ["de nova", "denova", "เดอโนวา"], pageIds: ["1368247286362977"] },
  { name: "Bosong", words: ["bosong", "bo song", "โบซอง", "โบ ซอง"], pageIds: ["153437617859221", "169807306224261", "310131425526507"] },
  { name: "The Wish", words: ["the wish", "thewish", "เดอะวิช"], pageIds: [] },
  { name: "NV Ubon", words: ["อุบล", "ubon"], pageIds: ["111486281974729", "111287218639555"] },
  { name: "NV Kantharalak", words: ["กันทรลักษ์", "kantharalak"], pageIds: ["495393380321780"] },
  { name: "NV Chumphae", words: ["ชุมแพ", "chumphae"], pageIds: ["383489631523107"] },
  { name: "NV Dechudom", words: ["เดชอุดม", "dechudom"], pageIds: ["287515631108665", "285243161328220"] },
  { name: "NV Nakhonphanom", words: ["นครพนม", "nakhonphanom", "nakhon phanom"], pageIds: ["990134800841271"] },
  { name: "NV Namyuen", words: ["น้ำยืน", "namyuen"], pageIds: ["688799664321141"] },
  { name: "NV Bowin", words: ["บ่อวิน", "bowin"], pageIds: ["1209229635599672"] },
  { name: "NV Buriram", words: ["บุรีรัมย์", "buriram"], pageIds: ["349014701638949"] },
  { name: "NV Mukdahan", words: ["มุกดาหาร", "mukdahan"], pageIds: ["821389581056573"] },
  { name: "NV Roiet", words: ["ร้อยเอ็ด", "roiet", "roi et"], pageIds: ["427207723806126"] },
  { name: "NV Sisaket", words: ["ศรีสะเกษ", "sisaket"], pageIds: ["168243059709561"] },
  { name: "NV Sakon", words: ["สกล", "sakon"], pageIds: ["926625707200407"] },
];

export const presetForFile = (fileName: string): QueuePreset | null => {
  const n = fileName.toLowerCase().normalize("NFC");
  return QUEUE_PRESETS.find(p => p.words.some(w => n.includes(w.normalize("NFC")))) ?? null;
};
