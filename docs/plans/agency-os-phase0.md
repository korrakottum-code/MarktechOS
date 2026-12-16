# Agency OS · Phase 0 บน MarktechOS

แพลนเต็ม: [agency-os.md](agency-os.md) · คลินิกนำร่อง: **NV ศรีสะเกษ**

Phase 0 คือพิสูจน์ว่าดึงข้อมูลจาก Meta, Pancake, ชีตคิว และบิลได้จริง แล้วเก็บเป็น **เส้นทางลูกค้า (journey events)** ลง Supabase
MarktechOS มีส่วนแรกอยู่แล้วหลายส่วน งานที่เหลือจึงเป็นการต่อยอด ไม่ใช่เริ่มใหม่

## มีอยู่แล้วใน repo

| ส่วน | อยู่ที่ |
|---|---|
| Meta ads sync รายวัน (ระดับแคมเปญและแอด: spend, inbox, lead, CTR) | `AdsMetricDaily`, `AdsContentDaily`, `/api/cron/sync-ads`, `sync-ads-backfill` |
| Pancake chat sync พร้อม **Ad ID / ชื่อแอด** ต่อแชท | `ChatEpisode`, `ChatSyncState`, `src/lib/server/chat-sync.ts`, `/api/cron/sync-chats` |
| ผลของแชท: ปิดได้ไหม, คิว, ให้เบอร์ไหม, ลูกค้าใหม่/เก่า | `ChatEpisode.closed / queues / phoneGiven / isNew`, `src/lib/chat-close.ts` |
| แอด → บริการ/ราคา | `AdServiceMap`, `AdCreativeText`, `src/lib/ad-name.ts` |
| เวลาตอบแชท | หน้า `/pancake` |

## ช่องว่างที่ต้องทำสำหรับ Journey Engine

1. **ตาราง event ต่อลูกค้า** (`journey_event`): ตอนนี้ `ChatEpisode` เก็บผลสรุปต่อแชท ยังไม่เก็บลำดับเหตุการณ์
   (ทัก → ถามราคา → แอดมินตอบกี่นาที → เงียบ → ติดตาม → มัดจำ → จอง → มา → ซื้อ → ซื้อซ้ำ)
2. **Customer ID กลาง**: ตอนนี้ใช้ `convHash` (hash ของ conversation id) ต้องมีตาราง `customer` ที่ผูก conversation หลายอันกับคิวและบิล
   พร้อมระดับความมั่นใจ `verified / probable / unknown`
3. **ชีตคิวและบิลของ NV ศรีสะเกษ**: ยังไม่มีการดึง ต้องเช็กว่ามีคอลัมน์ที่จับคู่ได้ (เบอร์, ชื่อ, ชื่อ Facebook)
4. **PDPA**: repo ตั้งใจไม่เก็บชื่อ เบอร์ หรือข้อความ (ดูคอมเมนต์ใน `ChatEpisode`) การจับคู่กับบิลต้องใช้เบอร์
   ทางเลือกคือเก็บ **hash ของเบอร์** (normalize แล้ว sha256 + salt) แทนเบอร์จริง และต้องมีข้อตกลงกับคลินิกก่อน
5. **AI อ่านข้อกังวล/คำถามในแชท**: ทำหลังข้อ 1–3 เก็บเป็น tag (เช่น `price`, `side_effect`, `budget`) ไม่เก็บข้อความเต็ม

## Checklist

- [ ] เช็ก Pancake API ของเพจ NV ศรีสะเกษ ว่าให้ข้อความรายข้อความพร้อมเวลาและผู้ตอบ ย้อนหลังได้กี่วัน
- [ ] ได้ลิงก์ชีตคิวและบิลของ NV ศรีสะเกษ แล้วกำหนดคอลัมน์มาตรฐาน (จอง, มัดจำ, จ่ายจริง, คืนเงิน; เลื่อนคิวไม่นับเป็นลูกค้าใหม่)
- [ ] ออกแบบตาราง `customer`, `customer_identity`, `journey_event` (Prisma migration)
- [ ] ดึงแชท NV ศรีสะเกษย้อนหลังเป็น event
- [ ] ดึงคิวและบิลเป็น event และจับคู่กับลูกค้า
- [ ] ตรวจด้วยมือ 50 คนแรก: `verified` ต้องถูก > 98%
- [ ] รายงานค่าแอดเทียบยอดขายจริงของ NV ศรีสะเกษ เทียบกับตัวเลขที่ทีมทำด้วยมือ
- [ ] ตกลงเรื่อง PDPA และสิทธิ์ใช้ข้อมูลกับคลินิก
