// Reads a clinic's queue sheet (.xlsx exported from Google Sheets) into
// booking rows. Two layouts exist across our clinics:
//   monthly - one tab per month; rows = day × time slot; 4 column groups
//             (ทรีทเมนท์ / หัตถการ / มัดจำ(ไม่ระบุวัน) / ไม่มัดจำไม่ระบุวัน)
//   daily   - one tab per day and type ("1T" treatment, "1M" procedure) - NV Clinic
// Runs in the browser: the file never leaves the computer. Phone and Facebook
// name are sent on only to /api/queue-import, which hashes them and keeps the
// hashes; callers must not store the raw values.
import ExcelJS from "exceljs";

export interface SheetBooking {
  tab: string;
  row: number;
  yearMonth: string;        // Gregorian "YYYY-MM"
  apptDate: string | null;
  slot: string;
  grp: "treatment" | "procedure" | "deposit_no_date" | "no_deposit_no_date";
  service: string;
  price: number | null;
  deposit: number | null;
  customer: "new" | "returning" | "";
  visit: "came" | "postponed" | "no_show" | "";
  admin: string;
  phone: string;            // raw - hash, never store
  fbName: string;           // raw - hash, never store
}

const TH_MONTHS: [string, number][] = [
  ["มกรา", 1], ["กุมภา", 2], ["มีนา", 3], ["เมษา", 4], ["พฤษภา", 5], ["มิถุนา", 6],
  ["กรกฎา", 7], ["สิงหา", 8], ["กันยา", 9], ["ตุลา", 10], ["พฤศจิกา", 11], ["ธันวา", 12],
  ["ม.ค", 1], ["ก.พ", 2], ["มี.ค", 3], ["เม.ย", 4], ["พ.ค", 5], ["มิ.ย", 6],
  ["ก.ค", 7], ["ส.ค", 8], ["ก.ย", 9], ["ต.ค", 10], ["พ.ย", 11], ["ธ.ค", 12],
  ["มีค", 3], ["เมย", 4], ["มิย", 6], ["มค", 1], ["กพ", 2], ["พค", 5],
  ["กค", 7], ["สค", 8], ["กย", 9], ["ตค", 10], ["พย", 11], ["ธค", 12],
];
const SKIP_TAB = /copy of|ตัวอย่าง|conflict|แผ่น|^sheet/i;
const COLOR: Record<string, SheetBooking["visit"]> = { FF00FF00: "came", FFFFFF00: "postponed", FFFF0000: "no_show" };
const GROUPS: [string, SheetBooking["grp"]][] = [
  ["ไม่มัดจำ", "no_deposit_no_date"], ["มัดจำ", "deposit_no_date"], ["หัตถการ", "procedure"], ["ทรีทเม", "treatment"],
];
const SERVICES: [RegExp, string][] = [
  [/ลบรอยสัก|รอยสัก/, "tattoo_removal"], [/pico|พิโค/, "pico"], [/q.?switch|^q[\s-]/, "q_switch"],
  [/ไดโอด|diode|ขน|รักแร้/, "hair_removal"], [/botox|btox|โบท็อก|โบท๊อก|โบหน้า/, "botox"], [/filler|ฟิลเลอร์/, "filler"],
  [/hifu|ไฮฟู|ulthera|xefe|liftera|ลิฟ/, "lifting"], [/ร้อยไหม/, "thread_lift"],
  [/vit|วิตามิน|ไวท์|กลูต้า|iv |ดริป/, "vitamin_drip"], [/สิว|clear|acne/, "acne"],
  [/dna|glow|novamax|nova|meso|เมโส|chanel|ฉีดผิว|บูสต์|pcell/, "skin_booster"],
  [/แฟต|fat|ปากกา|ลดน้ำหนัก/, "fat_weight"], [/เลเซอร์|laser/, "laser_other"], [/scalp|ผม/, "hair_scalp"],
];

const text = (v: ExcelJS.CellValue): string => {
  if (v == null) return "";
  if (typeof v === "object") {
    if ("richText" in v) return v.richText.map(t => t.text).join("");
    if ("text" in v) return String(v.text);
    if ("result" in v) return String(v.result ?? "");
    if (v instanceof Date) return v.toISOString();
  }
  return String(v);
};

function monthOf(tab: string, defaultYearBE: number): { month: number; yearBE: number } | null {
  const t = tab.replace(/\s/g, "");
  const hit = TH_MONTHS.find(([k]) => t.includes(k));
  if (!hit) return null;
  const y = t.match(/(25\d\d|\d\d)$/);
  let yearBE = y ? Number(y[1]) : defaultYearBE;
  if (yearBE < 100) yearBE += 2500;
  return { month: hit[1], yearBE };
}

const ym = (yearBE: number, month: number) => `${yearBE - 543}-${String(month).padStart(2, "0")}`;
const ymd = (yearBE: number, month: number, day: number) => `${ym(yearBE, month)}-${String(day).padStart(2, "0")}`;

function customerStatus(v: string): SheetBooking["customer"] {
  const s = v.replace(/(.)\1+/g, "$1").trim();
  if (s.startsWith("ใหม")) return "new";
  if (s.startsWith("เก")) return "returning";
  return "";
}

function money(re: RegExp, s: string): number | null {
  const m = s.match(re);
  return m ? Number(m[1].replace(/,/g, "")) : null;
}

const DEPOSIT_RE = /(?:จอง|มัดจำ)\D{0,3}(\d[\d,]*)/;

export function parseProgram(raw: string) {
  const t = raw.replace(/\d{9,10}/g, "");
  const low = t.toLowerCase();
  const rest = t.replace(new RegExp(DEPOSIT_RE.source, "g"), " ").replace(/\d{1,2}\/\d{1,2}(\/\d{2,4})?/g, " ");
  const prices = [...rest.matchAll(/(\d{1,3}(?:,\d{3})+|\d{3,6})/g)].map(m => Number(m[1].replace(/,/g, "")))
    .filter(p => p >= 99 && p <= 300000);
  const service = SERVICES.find(([re]) => re.test(low))?.[1] ?? (t.trim() ? "other" : "");
  return { service, price: prices.length ? Math.max(...prices) : null, deposit: money(DEPOSIT_RE, t) };
}

function fillVisit(cell: ExcelJS.Cell): SheetBooking["visit"] {
  const f = cell.fill as ExcelJS.FillPattern | undefined;
  if (f?.type !== "pattern" || f.pattern !== "solid") return "";
  return COLOR[(f.fgColor?.argb ?? "").toUpperCase()] ?? "";
}

/** A cell that only mirrors the top-left cell of a merge (would duplicate a booking). */
const isMergeSlave = (c: ExcelJS.Cell) => c.isMerged && c.master.address !== c.address;

function readMonthly(ws: ExcelJS.Worksheet, defaultYearBE: number): SheetBooking[] {
  const mo = monthOf(ws.name, defaultYearBE);
  if (!mo) return [];
  const width = ws.columnCount;
  const h1: string[] = [], h2: string[] = [];
  for (let c = 1; c <= width; c++) {
    const top = ws.getCell(1, c);
    h1[c] = isMergeSlave(top) ? "" : text(top.value).trim();
    h2[c] = text(ws.getCell(2, c).value).trim();
  }
  const timeCol = h1.findIndex(v => v?.startsWith("เวลา"));
  const starts: [number, SheetBooking["grp"]][] = [];
  for (let c = 2; c <= width; c++) {
    const g = h1[c] && !h1[c].startsWith("เวลา") ? GROUPS.find(([k]) => h1[c].includes(k))?.[1] : undefined;
    if (g) starts.push([c, g]);
  }
  const groups = starts.map(([c, g], i) => {
    const end = i + 1 < starts.length ? starts[i + 1][0] - 1 : width;
    const cols: Record<string, number> = {};
    for (let x = c; x <= end; x++) if (h2[x] && !(h2[x] in cols)) cols[h2[x]] = x;
    return { g, cols };
  });

  const out: SheetBooking[] = [];
  let day: number | null = null, slot = "";
  for (let r = 3; r <= ws.rowCount; r++) {
    const a = text(ws.getCell(r, 1).value);
    const dm = a.match(/(\d{1,2})/);
    if (a && dm) { day = Number(dm[1]); slot = ""; }
    if (timeCol > 0) { const t = text(ws.getCell(r, timeCol).value).trim(); if (t) slot = t; }
    for (const { g, cols } of groups) {
      const nameCol = cols["รายชื่อลูกค้า"];
      if (!nameCol) continue;
      const nameCell = ws.getCell(r, nameCol);
      if (isMergeSlave(nameCell) || !text(nameCell.value).trim()) continue;
      const get = (k: string) => (cols[k] ? text(ws.getCell(r, cols[k]).value).trim() : "");
      const dated = g === "treatment" || g === "procedure";
      const program = parseProgram(get("โปรแกรม"));
      const visit = Object.values(cols).map(c => fillVisit(ws.getCell(r, c))).find(Boolean) ?? "";
      out.push({
        tab: ws.name, row: r, yearMonth: ym(mo.yearBE, mo.month),
        apptDate: dated && day ? ymd(mo.yearBE, mo.month, day) : null, slot: dated ? slot : "", grp: g,
        ...program, deposit: program.deposit ?? money(DEPOSIT_RE, get("หมายเหตุ")),
        customer: customerStatus(get("สถานะลูกค้า")) || (get("หมายเหตุ").includes("ใหม่") ? "new" : ""),
        visit, admin: get("แอดมิน").slice(0, 20),
        phone: get("เบอร์โทร") || get("เบอร์"), fbName: get("FB"),
      });
    }
  }
  return out;
}

function readDaily(ws: ExcelJS.Worksheet, yearBE: number, month: number): SheetBooking[] {
  const m = ws.name.trim().match(/^(\d{1,2})([TM])$/);
  if (!m) return [];
  const grp = m[2] === "T" ? "treatment" : "procedure";
  const cols: Record<string, number> = {};
  for (let c = 1; c <= ws.columnCount; c++) {
    const h = text(ws.getCell(2, c).value).trim();
    if (h && !(h in cols)) cols[h] = c;
  }
  const nameCol = cols["รายชื่อลูกค้า"];
  if (!nameCol) return [];
  const out: SheetBooking[] = [];
  let slot = "";
  for (let r = 3; r <= ws.rowCount; r++) {
    const t = text(ws.getCell(r, cols["เวลา"] ?? 1).value).trim();
    if (t) slot = t;
    const nameCell = ws.getCell(r, nameCol);
    if (isMergeSlave(nameCell) || !text(nameCell.value).trim()) continue;
    const get = (k: string) => (cols[k] ? text(ws.getCell(r, cols[k]).value).trim() : "");
    const program = parseProgram(get("คอร์ส"));
    out.push({
      tab: ws.name, row: r, yearMonth: ym(yearBE, month), apptDate: ymd(yearBE, month, Number(m[1])), slot, grp,
      ...program, deposit: program.deposit ?? money(DEPOSIT_RE, get("หมายเหตุ")),
      customer: customerStatus(get("สถานะลูกค้า")),
      visit: fillVisit(nameCell) || (get("เข้าพบแล้ว").includes("เลื่อน") ? "postponed" : ""),
      admin: get("ผู้แนะนำ").slice(0, 20),
      phone: get("เบอร์โทร") || get("เบอร์"), fbName: get("FB"),
    });
  }
  return out;
}

/**
 * Parses every tab it recognises. Daily-layout files carry no month in their
 * tab names, so `month` (Gregorian "YYYY-MM") must be given for them.
 */
export async function readQueueSheet(buf: ArrayBuffer, opts: { month?: string } = {}): Promise<{ layout: "monthly" | "daily"; rows: SheetBooking[] }> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf);
  const daily = wb.worksheets.filter(ws => /^\d{1,2}[TM]$/.test(ws.name.trim())).length >= 2;
  if (daily) {
    if (!opts.month || !/^\d{4}-\d{2}$/.test(opts.month)) throw new Error("ไฟล์แบบแท็บรายวัน ต้องระบุเดือนของไฟล์");
    const [y, mo] = opts.month.split("-").map(Number);
    return { layout: "daily", rows: wb.worksheets.flatMap(ws => readDaily(ws, y + 543, mo)) };
  }
  const defaultYearBE = new Date().getFullYear() + 543;
  return {
    layout: "monthly",
    rows: wb.worksheets.filter(ws => !SKIP_TAB.test(ws.name)).flatMap(ws => readMonthly(ws, defaultYearBE)),
  };
}
