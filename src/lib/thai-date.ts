// One way to write a date on every page: "19 ธ.ค. 2569", or "19 ธ.ค." without
// the year. Takes "YYYY-MM-DD" (the form the APIs use) or a Date.
const TH_MONTHS = ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."];

function parts(d: string | Date): [number, number, number] {
  if (d instanceof Date) return [d.getFullYear(), d.getMonth() + 1, d.getDate()];
  const [y, m, day] = d.slice(0, 10).split("-").map(Number);
  return [y, m, day];
}

/** "19 ธ.ค. 2569" */
export function thDate(d: string | Date): string {
  const [y, m, day] = parts(d);
  if (!y || !m || !day) return String(d);
  return `${day} ${TH_MONTHS[m - 1]} ${y + 543}`;
}

/** "19 ธ.ค." */
export function thDay(d: string | Date): string {
  const [, m, day] = parts(d);
  if (!m || !day) return String(d);
  return `${day} ${TH_MONTHS[m - 1]}`;
}

/** "6–12 ธ.ค. 2569", or "28 พ.ย. – 4 ธ.ค. 2569" across months. */
export function thRange(from: string | Date, to: string | Date): string {
  const [y1, m1, d1] = parts(from), [y2, m2, d2] = parts(to);
  if (y1 === y2 && m1 === m2) return `${d1}–${d2} ${TH_MONTHS[m2 - 1]} ${y2 + 543}`;
  if (y1 === y2) return `${d1} ${TH_MONTHS[m1 - 1]} – ${d2} ${TH_MONTHS[m2 - 1]} ${y2 + 543}`;
  return `${thDate(from)} – ${thDate(to)}`;
}
