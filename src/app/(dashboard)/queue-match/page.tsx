"use client";

import { useEffect, useMemo, useState } from "react";
import { Info, Link2, Loader2, Upload } from "lucide-react";
import type { SheetBooking } from "@/lib/queue-sheet";

// ── Types (mirror /api/queue-match) ──────────────────────────────────────────
interface ClinicMatch {
  clinicKey: string; clinicName: string; pageIds: string[];
  bookings: number; withPhone: number;
  fromChatPhone: number; fromChatNameOnly: number; fromChatClosed: number; notFromChat: number;
  chatCloses: number; chatClosesConfirmed: number; chatClosesWithKeys: number;
}
interface MatchData {
  month: string;
  clinics: ClinicMatch[];
  contacts: { chats: number; pagesDone: number; pagesTotal: number } | null;
}
interface PageItem { pageId: string; pageName: string }

const pct = (a: number, b: number) => (b > 0 ? `${Math.round((a / b) * 100)}%` : "—");
const thisMonth = () => {
  const d = new Date(Date.now() + 7 * 3600_000);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
};

// ── Upload: the sheet is read in the browser; only booking fields go to the server ─
function UploadPanel({ pages, onDone }: { pages: PageItem[]; onDone: () => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [clinicName, setClinicName] = useState("");
  const [month, setMonth] = useState(thisMonth());
  const [pageIds, setPageIds] = useState<string[]>([]);
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<{ busy: boolean; msg: string; error?: boolean }>({ busy: false, msg: "" });

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return pages.filter(p => pageIds.includes(p.pageId) || (q && p.pageName.toLowerCase().includes(q))).slice(0, 30);
  }, [pages, query, pageIds]);

  const pickFile = (f: File | null) => {
    setFile(f);
    if (f && !clinicName) setClinicName(f.name.replace(/\.xlsx$/i, "").replace(/^ลงคิว\s*/, "").replace(/\s*(ธ\.?ค|ม\.?ค|พ\.?ย).*$/, "").trim());
  };

  const upload = async () => {
    if (!file || !clinicName.trim() || pageIds.length === 0) {
      setStatus({ busy: false, msg: "เลือกไฟล์ ใส่ชื่อคลินิก และเลือกเพจของคลินิกนี้ก่อน", error: true });
      return;
    }
    setStatus({ busy: true, msg: "กำลังอ่านไฟล์ในเครื่อง…" });
    try {
      const { readQueueSheet } = await import("@/lib/queue-sheet");
      const { layout, rows } = await readQueueSheet(await file.arrayBuffer(), { month });
      if (rows.length === 0) throw new Error("ไม่พบคิวในไฟล์นี้ (หัวคอลัมน์อาจไม่ตรงแม่แบบ)");
      setStatus({ busy: true, msg: `อ่านได้ ${rows.length.toLocaleString("en-US")} คิว (${layout === "daily" ? "แท็บรายวัน" : "แท็บรายเดือน"}) กำลังส่ง…` });
      const res = await fetch("/api/queue-import", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ clinicName: clinicName.trim(), pageIds, rows: rows as SheetBooking[] }),
      });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error || `HTTP ${res.status}`);
      setStatus({ busy: false, msg: `นำเข้าแล้ว ${j.bookings.toLocaleString("en-US")} คิว เดือน ${j.months.join(", ")}` });
      setFile(null);
      onDone();
    } catch (e) {
      setStatus({ busy: false, msg: e instanceof Error ? e.message : String(e), error: true });
    }
  };

  return (
    <div className="bg-navy-900 border border-border rounded-2xl p-5 space-y-3">
      <h3 className="text-base font-bold text-foreground flex items-center gap-2"><Upload size={16} className="text-gold-400" /> นำเข้าชีตคิว</h3>
      <p className="text-[13px] text-foreground-muted">
        ดาวน์โหลดชีตจาก Google Sheets เป็น .xlsx แล้วเลือกที่นี่ ไฟล์ถูกอ่านในเครื่องนี้ ส่งไปแค่ข้อมูลคิว
        ส่วนเบอร์และชื่อ FB ถูกแปลงเป็นรหัสที่ย้อนกลับไม่ได้ทันทีที่ถึงเซิร์ฟเวอร์ ไม่ถูกเก็บ
      </p>
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
        <label className="text-sm text-foreground-muted">ไฟล์ .xlsx
          <input type="file" accept=".xlsx" onChange={e => pickFile(e.target.files?.[0] ?? null)}
            className="mt-1 block w-full text-sm text-foreground file:mr-3 file:rounded-lg file:border-0 file:bg-navy-800 file:px-3 file:py-1.5 file:text-foreground" />
        </label>
        <label className="text-sm text-foreground-muted">ชื่อคลินิก
          <input value={clinicName} onChange={e => setClinicName(e.target.value)}
            className="mt-1 w-full rounded-lg border border-border bg-navy-800 px-3 py-1.5 text-sm text-foreground" />
        </label>
        <label className="text-sm text-foreground-muted">เดือนของไฟล์ (ใช้กับชีตแบบแท็บรายวัน)
          <input type="month" value={month} onChange={e => setMonth(e.target.value)}
            className="mt-1 w-full rounded-lg border border-border bg-navy-800 px-3 py-1.5 text-sm text-foreground" />
        </label>
      </div>
      <div>
        <p className="text-sm text-foreground-muted">เพจของคลินิกนี้ (ใช้หาแชทที่ตรงกัน)</p>
        <input value={query} onChange={e => setQuery(e.target.value)} placeholder="พิมพ์ชื่อเพจเพื่อค้นหา"
          className="mt-1 w-full lg:w-1/2 rounded-lg border border-border bg-navy-800 px-3 py-1.5 text-sm text-foreground" />
        <div className="mt-2 flex flex-wrap gap-2">
          {shown.map(p => {
            const on = pageIds.includes(p.pageId);
            return (
              <button key={p.pageId} onClick={() => setPageIds(on ? pageIds.filter(x => x !== p.pageId) : [...pageIds, p.pageId])}
                className={`px-3 py-1 rounded-full border text-[13px] max-w-[320px] truncate ${on ? "border-gold-400 text-gold-400 bg-gold-400/10" : "border-border text-foreground-muted hover:text-foreground"}`}>
                {p.pageName}
              </button>
            );
          })}
        </div>
      </div>
      <div className="flex items-center gap-3">
        <button onClick={upload} disabled={status.busy}
          className="px-4 py-2 rounded-xl bg-gold-400 text-navy-950 text-sm font-bold disabled:opacity-50">
          {status.busy ? <Loader2 size={14} className="animate-spin inline" /> : "นำเข้า"}
        </button>
        {status.msg && <p className={`text-sm ${status.error ? "text-rose-300" : "text-foreground-muted"}`}>{status.msg}</p>}
      </div>
    </div>
  );
}

export default function QueueMatchPage() {
  const [month, setMonth] = useState(thisMonth());
  const [reload, setReload] = useState(0);
  const [result, setResult] = useState<{ key: string; data: MatchData | null; error: string | null } | null>(null);
  const [pages, setPages] = useState<PageItem[]>([]);
  const key = `${month}|${reload}`;

  useEffect(() => {
    const ctrl = new AbortController();
    fetch("/api/pages", { signal: ctrl.signal }).then(r => r.json()).then(j => setPages(j.pages ?? [])).catch(() => {});
    return () => ctrl.abort();
  }, []);

  useEffect(() => {
    const ctrl = new AbortController();
    fetch(`/api/queue-match?month=${month}`, { signal: ctrl.signal })
      .then(async r => { const j = await r.json(); if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`); return j as MatchData; })
      .then(data => setResult({ key, data, error: null }))
      .catch(e => { if (e.name !== "AbortError") setResult({ key, data: null, error: e.message }); });
    return () => ctrl.abort();
  }, [key, month]);

  const data = result?.data ?? null;
  const loading = result?.key !== key;
  const total = useMemo(() => {
    const t = { bookings: 0, phone: 0, name: 0, closed: 0, closes: 0, confirmed: 0 };
    for (const c of data?.clinics ?? []) {
      t.bookings += c.bookings; t.phone += c.fromChatPhone; t.name += c.fromChatNameOnly;
      t.closed += c.fromChatClosed; t.closes += c.chatCloses; t.confirmed += c.chatClosesConfirmed;
    }
    return t;
  }, [data]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col lg:flex-row lg:items-end lg:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-foreground flex items-center gap-2"><Link2 size={20} className="text-gold-400" /> จับคู่คิวกับแชท</h1>
          <p className="text-sm text-foreground-muted mt-1">คิวในชีตคิวไหนมาจากแชทจริง และแชทที่ระบบนับว่าปิดได้ มีคิวจริงรองรับไหม</p>
        </div>
        <input type="month" value={month} onChange={e => setMonth(e.target.value)}
          className="rounded-lg border border-border bg-navy-800 px-3 py-1.5 text-sm text-foreground" />
      </div>

      <UploadPanel pages={pages} onDone={() => setReload(n => n + 1)} />

      {result?.error && <div className="p-4 rounded-xl border border-rose-500/30 bg-rose-500/10 text-base text-rose-300">{result.error}</div>}
      {loading && !data && <div className="flex items-center gap-2 text-foreground-muted text-base"><Loader2 size={16} className="animate-spin" /> กำลังโหลด…</div>}

      {data && (
        <div className={`space-y-4 ${loading ? "opacity-60" : ""}`}>
          {data.contacts && (
            <p className="text-[13px] text-foreground-muted">
              มีรหัสติดต่อจากแชทแล้ว {data.contacts.chats.toLocaleString("en-US")} แชท
              {data.contacts.pagesTotal > 0 && ` · ย้อนอ่านแชทเก่าเสร็จ ${data.contacts.pagesDone}/${data.contacts.pagesTotal} เพจ`}
              {" "}(ถ้ายังย้อนอ่านไม่เสร็จ ตัวเลข &quot;มาจากแชท&quot; จะต่ำกว่าความจริง)
            </p>
          )}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            {[
              { label: "คิวในชีต", value: total.bookings.toLocaleString("en-US"), sub: `${data.clinics.length} คลินิก` },
              { label: "มาจากแชท (เบอร์ตรง)", value: pct(total.phone, total.bookings), sub: `+${pct(total.name, total.bookings)} จากชื่อ FB` },
              { label: "แชทที่ระบบจับได้ว่าปิด", value: pct(total.closed, total.phone + total.name), sub: "ของคิวที่มาจากแชท" },
              { label: "ปิดในแชทแล้วมีคิวจริง", value: pct(total.confirmed, total.closes), sub: `${total.confirmed.toLocaleString("en-US")} จาก ${total.closes.toLocaleString("en-US")} แชทที่ปิด` },
            ].map(k => (
              <div key={k.label} className="rounded-2xl border border-border bg-navy-900 px-4 py-3">
                <p className="text-[13px] text-foreground-muted font-medium">{k.label}</p>
                <p className="text-2xl font-bold text-gold-400 leading-tight">{k.value}</p>
                <p className="text-[13px] text-foreground-muted">{k.sub}</p>
              </div>
            ))}
          </div>

          <div className="overflow-x-auto bg-navy-900 border border-border rounded-2xl">
            <table className="w-full text-left">
              <thead>
                <tr className="border-b border-border text-[13px] text-foreground-muted">
                  <th className="px-3 py-2.5 font-bold min-w-[180px]">คลินิก</th>
                  <th className="px-3 py-2.5 font-bold text-right">คิว</th>
                  <th className="px-3 py-2.5 font-bold text-right">มีเบอร์</th>
                  <th className="px-3 py-2.5 font-bold text-right">มาจากแชท (เบอร์)</th>
                  <th className="px-3 py-2.5 font-bold text-right">(ชื่อ FB)</th>
                  <th className="px-3 py-2.5 font-bold text-right">ระบบจับได้ว่าปิด</th>
                  <th className="px-3 py-2.5 font-bold text-right">ไม่พบแชท</th>
                  <th className="px-3 py-2.5 font-bold text-right">แชทที่ปิดเดือนนี้</th>
                  <th className="px-3 py-2.5 font-bold text-right">มีคิวจริง</th>
                </tr>
              </thead>
              <tbody>
                {data.clinics.map(c => {
                  const matched = c.fromChatPhone + c.fromChatNameOnly;
                  return (
                    <tr key={c.clinicKey} className="border-b border-border/50 text-sm">
                      <td className="px-3 py-2.5 font-semibold text-foreground">{c.clinicName}</td>
                      <td className="px-3 py-2.5 text-right">{c.bookings.toLocaleString("en-US")}</td>
                      <td className="px-3 py-2.5 text-right">{pct(c.withPhone, c.bookings)}</td>
                      <td className="px-3 py-2.5 text-right">{c.fromChatPhone} <span className="text-foreground-muted">({pct(c.fromChatPhone, c.bookings)})</span></td>
                      <td className="px-3 py-2.5 text-right">{c.fromChatNameOnly}</td>
                      <td className="px-3 py-2.5 text-right">{c.fromChatClosed} <span className="text-foreground-muted">({pct(c.fromChatClosed, matched)})</span></td>
                      <td className="px-3 py-2.5 text-right">{c.notFromChat}</td>
                      <td className="px-3 py-2.5 text-right">{c.chatCloses}</td>
                      <td className="px-3 py-2.5 text-right">{c.chatClosesConfirmed} <span className="text-foreground-muted">({pct(c.chatClosesConfirmed, c.chatCloses)})</span></td>
                    </tr>
                  );
                })}
                {data.clinics.length === 0 && (
                  <tr><td colSpan={9} className="px-3 py-6 text-center text-sm text-foreground-muted">ยังไม่มีชีตคิวของเดือนนี้ นำเข้าจากกล่องด้านบน</td></tr>
                )}
              </tbody>
            </table>
          </div>

          <div className="p-3 rounded-xl border border-border bg-navy-900 text-[13px] text-foreground-muted flex gap-2">
            <Info size={14} className="shrink-0 mt-0.5" />
            <div>
              <p>• จับคู่ด้วยเบอร์โทรก่อน (แน่นอน) แล้วค่อยใช้ชื่อ FB (น่าจะใช่) และนับเฉพาะแชทในเพจของคลินิกนั้น</p>
              <p>• &quot;ไม่พบแชท&quot; = ลูกค้า walk-in, โทรมา, LINE, ลูกค้าเก่า หรือแชทที่ไม่มีเบอร์และชื่อไม่ตรง</p>
              <p>• &quot;มีคิวจริง&quot; นับแชทที่ระบบบอกว่าปิด แล้วเจอลูกค้าคนเดียวกันในชีตคิวของคลินิกนั้น (เดือนไหนก็ได้)</p>
              <p>• ไม่เก็บเบอร์หรือชื่อลูกค้า เก็บแค่รหัสที่ย้อนกลับไม่ได้ ใช้รหัสเดียวกันนี้ต่อ POS หรือบิลได้ในอนาคต</p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
