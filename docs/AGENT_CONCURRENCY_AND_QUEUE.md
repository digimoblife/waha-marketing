# Rancangan Teknis: Slot Pemrosesan Agent, Antrean Tunggu (Waiting List) & Jeda Pesan Keluar

| | |
| :--- | :--- |
| **Status** | Draf rancangan — belum diimplementasikan |
| **Tanggal** | 29 November 2026 |
| **Cakupan** | `src/lib/agent/debouncer.ts`, `src/lib/agent/orchestrator.ts`, `src/app/api/webhook/route.ts`, `src/lib/waha.ts`, `src/lib/broadcast-worker.ts`, `src/instrumentation.ts`, `prisma/schema.prisma`, `src/lib/settings.ts`, halaman `/settings` & `/overview` |
| **Dokumen terkait** | [ARCHITECTURE.md](./ARCHITECTURE.md), [SECURITY_AND_GUARDRAILS.md](./SECURITY_AND_GUARDRAILS.md), [DATA_MODEL_AND_MEMORY.md](./DATA_MODEL_AND_MEMORY.md) |

---

## 1. Latar Belakang

Ide awal: menjalankan beberapa *agent* sekaligus dengan jumlah maksimal tertentu, dan memasukkan user tambahan ke *waiting list* saat semua agent sibuk.

Hasil peninjauan kode menunjukkan **kondisi saat ini justru kebalikannya**: tidak ada "satu agent" yang melayani bergiliran. Setiap chat diproses paralel tanpa batas, sehingga saat ramai sistem berisiko kehabisan kuota Gemini dan menekan WAHA secara berlebihan. Karena itu rancangan ini memakai istilah **Slot AI** (bukan *multi-agent*): persona tetap satu (`agentName`, default "Rani"), yang dibatasi adalah jumlah giliran AI (*turn*) yang boleh berjalan bersamaan.

### 1.1 Temuan pada kode saat ini

| # | Temuan | Lokasi | Dampak |
| :--- | :--- | :--- | :--- |
| T1 | Konkurensi tak terbatas. Setiap bucket debounce yang habis waktunya langsung memanggil `processFlushedAgentTurn` tanpa pembatas global. | `debouncer.ts` → `flushChatBucket` | 50 chat serentak = 50 turn paralel, masing-masing hingga 5 panggilan Gemini (`maxToolRounds = 4`). Lonjakan 429 → rantai fallback ikut habis → balasan gagal. |
| T2 | Tidak ada kunci per-chat. `flushChatBucket` menghapus bucket **sebelum** handler selesai; pesan susulan saat AI sedang berpikir membuat bucket baru yang bisa ter-flush paralel. | `debouncer.ts` | Dua turn untuk chat yang sama berjalan bersamaan → balasan dobel, urutan terbalik, potensi tiket ganda, dan `aiTurnCountToday` terpakai dua kali. *(Dugaan kuat dari pembacaan kode, perlu dibuktikan dengan tes.)* |
| T3 | Antrean hanya di memori (`globalThis.agentDebounceBuckets`). | `debouncer.ts` | Restart/deploy di VPS menghilangkan pesan yang sedang menunggu jendela debounce; tidak ada pemulihan seperti `resumeRunningBroadcasts`. |
| T4 | Simulasi mengetik ikut menahan waktu turn (0,9–1,4 dtk *seen* + 1,6–4,5 dtk *typing* per balasan). | `waha.ts` → `deliverHumanLikeReply` | Jika slot dihitung untuk seluruh turn, slot "terbuang" menunggu jeda kosmetik, bukan menunggu Gemini. |
| T5 | Kuota hanya per chat (`maxDailyAiTurnsPerChat`). | `orchestrator.ts` → `checkAndIncrementDailyAiTurn` | Tidak ada perlindungan kapasitas di tingkat sistem. |
| T6 | Pemeriksaan ulang *bot gate* sudah ada di awal turn dan tepat sebelum kirim. | `processFlushedAgentTurn`, `isAgentStillAllowedToReply` | **Sudah baik** dan wajib dipertahankan; antrean memperpanjang jeda antara pesan masuk dan diproses, sehingga pemeriksaan ini makin penting. |
| T7 | Tidak ada jarak minimal antar pesan keluar **lintas chat**, dan jeda broadcast tidak berkoordinasi dengan balasan CS. | `waha.ts`, `broadcast-worker.ts` | Semburan pesan dari satu nomor dalam hitungan detik saat ramai → risiko nomor ditandai spam. |

---

## 2. Tujuan & Batasan

### 2.1 Tujuan
1. **G1** — Membatasi jumlah turn AI yang berjalan bersamaan ke angka `maxConcurrentTurns` yang bisa diatur Admin.
2. **G2** — Menjamin **satu turn per chat dalam satu waktu**; pesan susulan digabung ke giliran berikutnya, tidak memicu turn paralel.
3. **G3** — Tidak ada pesan masuk yang hilang karena antrean penuh, kuota Gemini sementara habis, atau restart server (Fase 2).
4. **G4** — User yang menunggu terlalu lama dialihkan ke operator manusia, bukan dibiarkan tanpa kabar.
5. **G5** — Kapasitas terukur: panjang antrean, waktu tunggu, durasi turn, dan tingkat 429 terlihat di `/overview`.
6. **G6** — Nomor WA terlindungi dari penandaan spam: semua pesan otomatis (CS dan broadcast) keluar lewat satu jalur kirim berjarak minimal 5 detik, dan keamanan nomor didahulukan di atas kecepatan balas.

### 2.2 Di luar cakupan (*non-goals*)
- Beberapa persona/agent dengan kepribadian berbeda.
- Menjalankan lebih dari satu instance Node secara horizontal (rancangan Fase 2 sudah aman untuk itu, tetapi tidak menjadi target uji).
- Mengubah logika jawaban, prompt, atau guardrail di orchestrator.
- Antrean untuk operator manusia (penugasan *round-robin* yang sudah ada tetap berjalan terpisah).

---

## 3. Konsep Inti

### 3.1 Tahapan satu giliran (*turn*)

```
 pesan masuk ─► COLLECTING ─(debounce habis)─► QUEUED ─(slot bebas)─► THINKING ─► DELIVERING ─► DONE
                   ▲  │                          │                       │             │
   pesan susulan ──┘  │                          │                       │             └─► (pesan susulan menunggu
                      └──── OFF / TAKEOVER ──────┴───────────────────────┴──► CANCELLED      di job berikutnya)
                                                                         └─► FAILED / ESCALATED
```

| Tahap | Arti | Memegang Slot AI? | Memegang kunci chat? |
| :--- | :--- | :---: | :---: |
| `COLLECTING` | Jendela debounce masih terbuka; pesan susulan digabung ke sini. | Tidak | Tidak |
| `QUEUED` | Siap diproses, menunggu slot. | Tidak | Ya (chat ini tidak boleh punya job lain di depannya) |
| `THINKING` | Memanggil Gemini, retrieval, dan tools. | **Ya** | Ya |
| `DELIVERING` | Simulasi *seen*/*typing* dan kirim lewat WAHA. | **Tidak** — slot dilepas (T4) | Ya |
| `DONE` / `CANCELLED` / `FAILED` / `ESCALATED` | Status akhir. | Tidak | Tidak |

**Prinsip utama:** Slot AI hanya membatasi tahap yang memakan kuota Gemini. Kunci chat menjaga urutan dari antre sampai pesan benar-benar terkirim.

### 3.2 Aturan penggabungan (*coalescing*)
- Satu chat maksimal punya **satu job terbuka** (`COLLECTING` atau `QUEUED`) dan **satu job aktif** (`THINKING` atau `DELIVERING`).
- Pesan baru saat chat punya job `COLLECTING` → ditambahkan ke job itu dan tenggat debounce digeser (perilaku *sliding window* saat ini dipertahankan).
- Pesan baru saat job sudah `QUEUED` → tetap ditambahkan ke job yang sama (tenggat tidak digeser, supaya user tidak kehilangan posisi antrean).
- Pesan baru saat chat sedang `THINKING`/`DELIVERING` → dibuat job baru `COLLECTING`. Job ini baru boleh diproses setelah job aktif selesai, dan akan membawa konteks balasan sebelumnya karena orchestrator membaca riwayat chat dari DB.

### 3.3 Urutan antrean
Urutan default adalah FIFO berdasarkan `readyAt`, dengan prioritas sederhana (angka kecil diproses lebih dulu):

| Prioritas | Kondisi | Alasan |
| :---: | :--- | :--- |
| 0 | Chat berstatus `STEP_BY_STEP` atau `WAITING_TECH` (percakapan sedang berjalan) | Memutus panduan di tengah jalan terasa paling buruk bagi user. |
| 1 | Chat lain yang sudah pernah dibalas AI dalam 30 menit terakhir | Menjaga kesinambungan percakapan. |
| 2 | Chat baru | Default. |

Untuk mencegah *starvation*, job yang sudah menunggu lebih dari `maxQueueWaitSec / 2` otomatis naik ke prioritas 0.

> Catatan: jalur refund/sengketa dana tetap ditangani orchestrator seperti sekarang (eskalasi tanpa janji). Rancangan ini tidak membuat jalur pintas yang mendahului pemeriksaan guardrail.

---

## 4. Fase 1 — Pembatas di Memori (cepat, dampak besar)

Target: menutup T1, T2, T4, dan T5 tanpa perubahan skema database. Aman selama aplikasi berjalan sebagai **satu proses Node** (kondisi VPS saat ini: `next start`).

### 4.1 Komponen

**a. `ChatLane` (kunci per chat)** — di `debouncer.ts` atau modul baru `src/lib/agent/turn-scheduler.ts`.
- Map `chatId → { active: boolean, pending: PendingChatBucket | null }`.
- `flushChatBucket` tidak lagi langsung memanggil handler. Hasil flush dimasukkan ke `pending` milik lane.
- Jika lane `active`, pesan berikutnya menumpuk di `pending` (digabung, lihat 3.2) dan dijalankan setelah job aktif selesai.

**b. `AiSlotSemaphore` (batas global)**
- Penghitung `inUse` dan antrean tunggu berprioritas (3.3).
- `acquire()` dipanggil tepat sebelum tahap `THINKING`, dan `release()` dipanggil saat orchestrator masuk tahap `DELIVERING` atau saat terjadi error (wajib di blok `finally`).
- Butuh *hook* kecil di orchestrator: memisahkan "selesai memanggil model" dari "mulai kirim". Cara paling sederhana adalah memberi callback `onModelPhaseDone()` ke `processFlushedAgentTurn` yang dipanggil sebelum `deliverAndRecordAgentMessage`.

**c. `GeminiRateLimiter` (token bucket)**
- Kapasitas `geminiRpmLimit` token per menit; **setiap** `generateContent` (termasuk tiap putaran tool, panggilan lite, dan embedding) mengambil satu token.
- Jika token habis, panggilan menunggu (bukan gagal) hingga batas `turnModelBudgetMs`.
- Saat menerima 429/`RESOURCE_EXHAUSTED`: limiter masuk mode *cool-down* global selama 10–30 detik (*exponential backoff* dengan *jitter*) supaya turn lain tidak ikut menabrak limit. Rantai fallback model yang sudah ada tetap dipakai.

### 4.2 Pembatalan
Semua jalur yang sekarang memanggil `cancelDebouncedChat` / `cancelAllDebouncedChats` juga harus membersihkan antrean:

| Pemicu | Lokasi | Tindakan baru |
| :--- | :--- | :--- |
| Operator kirim pesan manual | `src/app/api/messages/route.ts:160` | Hapus `pending` lane & keluarkan dari antrean slot. |
| Ubah status/aksi massal chat | `src/app/api/chats/route.ts:151`, `:196` | Sama. |
| Ubah `agentMode` | `src/app/api/chats/[id]/agent-mode/route.ts:29` | Sama. |
| Master Switch → `OFF` | `src/app/api/admin/agent/settings/route.ts:74` | Kosongkan seluruh antrean **tanpa** memanggil LLM. |

Turn yang sudah `THINKING` tidak di-*abort* paksa; pemeriksaan gate di `deliverAndRecordAgentMessage` (T6) sudah mencegah balasan terkirim.

### 4.3 Keterbatasan Fase 1
- Antrean masih hilang saat restart (T3 belum tertutup).
- Tidak aman bila nanti dijalankan lebih dari satu proses (mis. PM2 *cluster mode*), karena tiap proses punya semaphore sendiri.

---

## 5. Fase 2 — Antrean Persisten di PostgreSQL

Target: menutup T3 dan G3. Debouncer berbasis `setTimeout` digantikan job di database; **tanpa Redis**, karena `SELECT … FOR UPDATE SKIP LOCKED` di PostgreSQL sudah cukup untuk beban ini dan tidak menambah layanan di VPS.

### 5.1 Model data (usulan)

```prisma
model AgentTurnJob {
  id             String    @id @default(cuid())
  chatId         String
  chat           Chat      @relation(fields: [chatId], references: [id], onDelete: Cascade)
  status         String    @default("COLLECTING") // COLLECTING | QUEUED | THINKING | DELIVERING | DONE | CANCELLED | FAILED | ESCALATED
  priority       Int       @default(2)
  messageIds     String[]  // referensi ke Message.id — teks TIDAK disalin ke job
  senderPhone    String
  openKey        String?   @unique // = chatId saat COLLECTING/QUEUED, NULL setelahnya → maks. 1 job terbuka per chat
  readyAt        DateTime  // tenggat debounce; worker hanya mengambil job dengan readyAt <= now()
  enqueuedAt     DateTime? // saat masuk QUEUED (dasar hitung waktu tunggu)
  startedAt      DateTime?
  finishedAt     DateTime?
  lockedBy       String?   // id proses worker
  lockedUntil    DateTime? // lease; diperpanjang lewat heartbeat
  attempts       Int       @default(0)
  holdingSentAt  DateTime? // pesan "mohon ditunggu" sudah dikirim
  lastError      String?
  createdAt      DateTime  @default(now())
  updatedAt      DateTime  @updatedAt

  @@index([status, priority, readyAt])
  @@index([chatId, status])
  @@index([lockedUntil])
}
```

Catatan desain:
- **`openKey` unik dan nullable** menjaga aturan "satu job terbuka per chat" tanpa *partial index* SQL mentah (PostgreSQL mengizinkan banyak `NULL` pada kolom unik).
- **Hanya menyimpan `messageIds`**. Isi pesan dibaca ulang dari tabel `Message` saat diproses, sehingga tidak ada salinan data pribadi kedua dan tidak ada data yang mengalir ke tabel lintas-user (sesuai AGENTS.md §3.5).
- Job berstatus akhir dibersihkan otomatis setelah 7 hari.

### 5.2 Alur

1. **Webhook** (`route.ts`, blok 3b): ganti `enqueueDebouncedMessage` dengan *upsert* job berdasarkan `openKey = chatId`:
   - belum ada → buat `COLLECTING` dengan `readyAt = now + debounceMs`;
   - sudah `COLLECTING` → tambahkan `msgId` dan geser `readyAt`;
   - sudah `QUEUED` → tambahkan `msgId` saja.
   Setelah itu kirim sinyal ke worker di proses yang sama (event emitter) supaya tidak perlu menunggu siklus polling.
2. **Worker loop** (dimulai dari `src/instrumentation.ts`, mengikuti pola `resumeRunningBroadcasts`):
   - Setiap ±500 ms atau saat menerima sinyal: jika `inUse < maxConcurrentTurns`, klaim satu job dalam transaksi:
     ```sql
     SELECT id FROM "AgentTurnJob"
     WHERE status IN ('COLLECTING','QUEUED') AND "readyAt" <= now()
       AND NOT EXISTS (SELECT 1 FROM "AgentTurnJob" a
                       WHERE a."chatId" = "AgentTurnJob"."chatId"
                         AND a.status IN ('THINKING','DELIVERING'))
     ORDER BY priority, "readyAt"
     LIMIT 1
     FOR UPDATE SKIP LOCKED;
     ```
     lalu ubah ke `THINKING`, set `openKey = NULL`, `lockedBy`, `lockedUntil = now + 60 dtk`, dan `attempts + 1`.
   - Job `COLLECTING` yang `readyAt`-nya lewat tetapi belum ada slot diubah ke `QUEUED` dan `enqueuedAt` dicatat.
3. **Eksekusi**: susun `FlushedChatTurn` dari `messageIds` (dengan logika `buildFlushedPayload` yang sama), lalu panggil `processFlushedAgentTurn`. Heartbeat memperpanjang `lockedUntil` setiap 20 detik. Saat orchestrator masuk tahap kirim, status diubah ke `DELIVERING` dan slot dilepas.
4. **Selesai**: `DONE`, atau `FAILED` dengan `lastError`.

### 5.3 Pemulihan & kegagalan
- **Restart server**: saat startup, job `THINKING`/`DELIVERING` dengan `lockedUntil < now` dikembalikan ke `QUEUED` jika `attempts < 2`. Jika tidak, job ditandai `ESCALATED` (lihat 6.2).
- **Risiko balasan dobel setelah crash di tahap `DELIVERING`**: sebelum mengulang, periksa apakah sudah ada `Message` keluar `isAiGenerated = true` di chat itu setelah `startedAt`. Jika ada, tandai `DONE` tanpa mengulang.
- **429 berkepanjangan**: job tidak langsung gagal. Job dikembalikan ke `QUEUED` dengan `readyAt` digeser sesuai *backoff* (job tetap mempertahankan `enqueuedAt` aslinya), sampai batas waktu tunggu (6.2).

---

## 6. Pengalaman User Saat Menunggu

### 6.1 Pesan penahan (*holding message*)
- Dikirim **paling banyak sekali per job** jika job sudah `QUEUED` lebih dari `holdingMessageAfterSec` (default 45 detik).
- Teks diatur Admin, default: *"Siap Kak, pesannya sudah kami terima. Mohon ditunggu sebentar ya, kami cek dulu 🙏"*. Teks ini tidak menyebut nomor antrean, estimasi waktu, nama penyedia internal, atau janji apa pun.
- Tetap melewati `evaluateBotGate` sebelum dikirim (saat `OFF` atau `HUMAN_TAKEOVER`, tidak dikirim).
- Tidak dihitung ke `aiTurnCountToday` dan tidak memanggil LLM.
- Dicatat sebagai `Message` keluar dengan penanda bot supaya operator melihatnya di `/inbox`.

- Prioritasnya di bawah balasan AI pada jalur kirim (§7.2), dan **tidak dikirim** bila balasan asli chat tersebut sudah jadi dan sedang menunggu giliran kirim. Ini mencegah pesan penahan menghabiskan kapasitas kirim saat beban tinggi.

### 6.2 Batas waktu tunggu & eskalasi
Waktu tunggu dihitung **sejak pesan terakhir user masuk sampai balasan terkirim**, mencakup antre slot AI dan antre jalur kirim (§7). Jika melewati `maxQueueWaitSec` (default 300 detik), atau job gagal setelah semua percobaan:
1. Job ditandai `ESCALATED`.
2. Log `WARN` kategori agent dibuat dan chat ditandai agar muncul di `/inbox` (status `FOLLOW_UP`; penugasan operator mengikuti `assignMode`).
3. `agentMode` **tidak** diubah otomatis ke `HUMAN_TAKEOVER`, supaya bot bisa melayani lagi pada pesan berikutnya ketika beban turun. *(Pertanyaan terbuka Q2.)*
4. Jika di luar jam kerja dan `awayEnabled`, kirim *away message* dengan aturan 24 jam yang sudah ada.

---

## 7. Jeda Pesan Keluar (Pelindung Nomor WA)

Prioritas bagian ini: **nomor WA aman dari penandaan spam lebih penting daripada kecepatan balas.** Jeda yang agak lama (default 5 detik) diterima sebagai harga yang wajar.

### 7.1 Masalah
- Jeda *seen*/*typing* yang ada sekarang (`deliverHumanLikeReply`) hanya berlaku **di dalam satu chat**. Jika 10 chat selesai diproses bersamaan, 10 pesan keluar dari nomor yang sama dalam hitungan detik.
- Broadcast punya jedanya sendiri (`delayMinSec` / `guardrail.minDelaySec`, `broadcast-worker.ts:265`), tetapi **tidak berkoordinasi** dengan balasan CS. Saat broadcast berjalan dan user ramai membalas, total pesan keluar tetap rapat.

### 7.2 Aturan: satu jalur kirim per nomor WA (`OutboundPacer`)
- Ada **satu pengatur jeda untuk setiap sesi WAHA (nomor)**. Semua pesan otomatis wajib mengambil "giliran kirim" darinya: balasan AI, pesan penahan, *away message*, dan broadcast.
- Jarak antar dua pesan otomatis minimal **`outboundMinGapSec` (default 5 detik) + acak 0–`outboundJitterSec` (default 3 detik)**. Jaraknya diacak supaya polanya tidak berdetak rata seperti mesin.
- **Urutan prioritas giliran kirim:** balasan AI → *away message* → pesan penahan → broadcast. Broadcast hanya mendapat giliran ketika tidak ada pesan CS yang menunggu, dan tetap memakai jeda minimalnya sendiri jika lebih besar.
- **Pesan manual operator dari `/inbox` tidak ditahan**, karena manusia sudah lambat secara alami. Waktu kirimnya tetap dicatat sebagai "kiriman terakhir", sehingga pesan otomatis berikutnya tetap berjarak dari pesan operator.
- Saat server mulai, waktu "kiriman terakhir" diambil dari `Message` keluar terbaru di database, supaya restart tidak menghasilkan semburan pesan.

### 7.3 Kerja sama dengan simulasi mengetik
Balasan AI memesan **waktu kirim** dari pacer terlebih dahulu, lalu indikator *seen*/*typing* dijadwalkan supaya selesai tepat pada waktu itu. User melihat "sedang mengetik…" sesaat sebelum pesan muncul, bukan indikator mengetik yang menggantung lama. Pemeriksaan gate tepat sebelum kirim (`beforeSend`) tetap berjalan, sehingga balasan yang menunggu giliran tetap batal bila operator mengambil alih atau saklar `OFF`.

### 7.4 Jeda ini juga menjaga Gemini (*backpressure*)
- Worker **tidak mengambil job baru** selama jumlah balasan yang sudah jadi tetapi belum terkirim mencapai `maxConcurrentTurns`.
- Dengan begitu Gemini hanya bekerja secepat nomor WA bisa mengirim. Tidak ada panggilan Gemini yang terbuang untuk balasan yang masih harus menunggu menit-menit lamanya, dan jawaban tidak basi sebelum terkirim karena konteks chat sudah berubah.
- Pada tahap `DELIVERING` (§3.1), waktu menunggu giliran kirim termasuk di dalamnya. Slot AI tetap dilepas, tetapi kunci chat tetap dipegang.

### 7.5 Dampak ke kecepatan balas
Jeda rata-rata = `outboundMinGapSec` + setengah `outboundJitterSec`. Dengan jitter default 0–3 detik:

| Jeda minimal | Rata-rata | Pesan/menit | Pesan/jam | 20 chat serentak: balasan terakhir | 40 chat serentak: balasan terakhir |
| :---: | :---: | :---: | :---: | :---: | :---: |
| 2 dtk | 3,5 dtk | ±17 | ±1.000 | ±70 dtk | ±140 dtk |
| 3 dtk | 4,5 dtk | ±13 | ±800 | ±90 dtk | ±180 dtk |
| **5 dtk (default)** | **6,5 dtk** | **±9** | **±550** | **±130 dtk** | **±260 dtk** |
| 8 dtk | 9,5 dtk | ±6 | ±380 | ±190 dtk | ±380 dtk → sebagian dieskalasi |

Angka di atas belum termasuk waktu AI berpikir. Pada jeda 5 detik, **kapasitas kirim (±9 pesan/menit) menjadi batas utama sistem**, bukan Gemini. Akibatnya:
- Slot AI lebih dari 2–3 tidak menambah kecepatan, sehingga default `maxConcurrentTurns` diturunkan menjadi **3**.
- Saat lonjakan besar (mis. tepat setelah broadcast), sebagian user akan menunggu 3–5 menit, dan yang melewati `maxQueueWaitSec` dialihkan ke operator (§6.2). Ini perilaku yang disengaja.

### 7.6 Pelindung tambahan
- **Batas per jam** (`outboundMaxPerHour`, default 300): jika total pesan otomatis dalam 60 menit terakhir mencapai batas, broadcast dijeda lebih dulu. Jika masih tercapai, balasan AI berhenti dan chat yang menunggu dialihkan ke operator.
- **Pemutus otomatis (*circuit breaker*)**: jika WAHA gagal mengirim berturut-turut sebanyak `guardrail.circuitBreakerErrors`, semua pesan otomatis dihentikan selama 10 menit, dicatat sebagai log `ERROR`, dan chat yang menunggu dialihkan ke operator. Gagal kirim beruntun sering menjadi tanda awal nomor dibatasi WhatsApp.

### 7.7 Batasan
Jeda **mengurangi** risiko penandaan spam, tetapi **tidak menjamin** nomor aman. Penilaian WhatsApp juga dipengaruhi oleh laporan/blokir dari penerima, umur nomor, pesan ke nomor yang belum pernah menghubungi, dan isi pesan yang sama dikirim berulang ke banyak orang. Balasan CS kepada user yang chat lebih dulu tergolong berisiko rendah. **Broadcast tetap sumber risiko terbesar**, sehingga pengaturan broadcast yang ada (`maxDailyMessages`, `maxRecipientsPerCampaign`, `minDelaySec`) tetap perlu dijaga konservatif.

---

## 8. Konfigurasi Baru

### 8.1 `agentConfig` (Slot AI & antrean)

| Kunci | Default | Batas validasi | Keterangan |
| :--- | :---: | :---: | :--- |
| `maxConcurrentTurns` | 3 | 1–20 | Jumlah Slot AI. Sekaligus batas balasan jadi yang boleh menunggu giliran kirim (§7.4). |
| `geminiRpmLimit` | 60 | 5–2000 | Isi sesuai tier akun Gemini (lihat AI Studio), sisakan ±20% cadangan. |
| `maxQueueWaitSec` | 300 | 60–1800 | Batas sebelum eskalasi. |
| `holdingMessageAfterSec` | 45 | 0 (mati)–300 | |
| `holdingMessageText` | (lihat 6.1) | 1–300 karakter | Teks disaring dengan daftar istilah terlarang yang sama dengan *output guard*. |

### 8.2 `guardrail` (jalur kirim nomor WA — berlaku untuk CS dan broadcast)

Pengaturan ini ditempatkan di `guardrail`, bukan `agentConfig`, karena berlaku untuk seluruh pesan otomatis dari nomor WA, termasuk broadcast. **Admin dapat mengubah ketiga nilai ini sendiri dari halaman `/settings`** (bagian Guardrail, di samping pengaturan jeda broadcast yang sudah ada) sejak Fase 1, tanpa perlu mengubah kode atau me-restart server. Di samping kolom isian ditampilkan perkiraan kapasitas, mis. *"±9 pesan/menit, ±550 pesan/jam"*, supaya Admin langsung melihat dampak angka yang dipilih.

| Kunci | Default | Batas validasi | Keterangan |
| :--- | :---: | :---: | :--- |
| `outboundMinGapSec` | 5 | 2–30 | Jarak minimal antar pesan otomatis. |
| `outboundJitterSec` | 3 | 0–10 | Tambahan jarak acak. |
| `outboundMaxPerHour` | 300 | 30–2000 | Batas total pesan otomatis per 60 menit. |

Semua nilai dinormalisasi di `getWorkspaceSettings` dengan pola `Math.max/Math.min` yang sudah dipakai untuk `debounceMs`. Perubahan nilai berlaku tanpa restart (dibaca ulang setiap siklus worker).

---

## 9. Menentukan Jumlah Slot

### 9.1 Rumus
Dengan **Little's Law**, slot yang dibutuhkan ≈ laju turn masuk × lama tahap `THINKING`:

```
N_butuh ≈ λ (turn/detik) × W_think (detik) × 1,5   ← cadangan untuk lonjakan
```

Slot tidak boleh melebihi kemampuan kuota:

```
N_maks ≈ geminiRpmLimit ÷ (rata-rata panggilan Gemini per turn × turn per menit per slot)
turn per menit per slot = 60 ÷ W_think
```

### 9.2 Contoh (ilustrasi, ganti dengan data ukur)

| Skenario | λ puncak | W_think | Panggilan/turn | N_butuh | Kebutuhan RPM |
| :--- | :---: | :---: | :---: | :---: | :---: |
| Normal | 10 turn/menit | 6 dtk | 2 | 1,5 → **2** | 20 |
| Ramai (pasca broadcast) | 40 turn/menit | 8 dtk | 2,5 | 8 → **8** | 100 |
| Lonjakan ekstrem | 120 turn/menit | 8 dtk | 2,5 | 24 → dibatasi kuota | 300 |

> **Penting:** tabel di atas hanya menghitung kebutuhan Gemini. Dengan jeda kirim default 5 detik (§7.5), sistem hanya bisa mengirim ±9 balasan/menit. Skenario "Ramai" dan "Lonjakan ekstrem" karena itu dibatasi oleh jalur kirim, bukan slot, dan slot 3 sudah cukup. Rumus slot di atas tetap berguna bila jeda kirim nanti diturunkan.

Pada skenario ketiga, antrean memang diharapkan terbentuk. Ini perilaku yang benar: lebih baik user menunggu 1–2 menit daripada semua turn gagal karena 429.

> **Catatan broadcast:** lonjakan terbesar kemungkinan datang tepat setelah kampanye broadcast terkirim. Jadwal broadcast dan `maxRecipientsPerCampaign` sebaiknya ikut diperhitungkan saat menetapkan N.

### 9.3 Prosedur pengukuran (Fase 0)
1. Tambahkan pencatatan per turn: `waitMs`, `thinkMs`, `deliverMs`, jumlah panggilan Gemini, model yang dipakai, dan apakah terjadi 429/fallback.
2. Tinjau log produksi selama 1–2 minggu, terutama di hari broadcast.
3. Uji beban di lingkungan staging dengan script yang mengirim webhook `message` palsu untuk 10, 30, dan 100 chat berbeda secara serentak:
   - dengan Gemini *mock* (latensi acak 2–8 detik) untuk menguji antrean tanpa biaya;
   - dengan Gemini asli dalam skala kecil untuk memvalidasi `geminiRpmLimit`;
   - WAHA diarahkan ke *mock* agar tidak mengirim pesan WA sungguhan.
4. Tetapkan default `maxConcurrentTurns` dari p95 `thinkMs` dan λ puncak yang terukur.

---

## 10. Observabilitas

**Panel baru di `/overview` — "Kapasitas Agent":**
- Slot terpakai / total (real-time).
- Panjang antrean saat ini dan terpanjang hari ini.
- Waktu tunggu p50 / p95 (hari ini).
- Durasi `THINKING` p50 / p95.
- Jumlah 429 dan fallback model (24 jam).
- Jumlah job `ESCALATED` dan `FAILED` (24 jam), dengan tautan ke chat terkait.
- Jalur kirim WA: pesan otomatis per jam vs `outboundMaxPerHour` (CS dan broadcast dipisah), panjang antrean kirim, dan status pemutus otomatis.

**Log (`createLog`):**
- `WARN` saat antrean melewati 2× `maxConcurrentTurns`, saat limiter masuk *cool-down*, saat job dieskalasi, dan saat pesan otomatis per jam mencapai 80% dari `outboundMaxPerHour`.
- `ERROR` saat pemutus otomatis jalur kirim aktif.
- Isi log hanya memuat `chatId`, `jobId`, dan angka; **tidak** memuat isi pesan.

Di Fase 1, angka-angka ini diambil dari state memori lewat endpoint admin. Di Fase 2, angka diambil dari tabel `AgentTurnJob`.

---

## 11. Kepatuhan terhadap Aturan Mutlak (AGENTS.md)

| Aturan | Cara rancangan ini mematuhinya |
| :--- | :--- |
| §4.2 Saklar `OFF` → tidak ada LLM | Worker memeriksa Master Switch sebelum klaim job; perubahan ke `OFF` mengosongkan antrean; pesan penahan juga melewati gate. |
| §4.2 `HUMAN_TAKEOVER` otomatis | Pesan manual operator membatalkan job terbuka chat tersebut; gate di tahap kirim tetap aktif. |
| §3.2 Kerahasiaan penyedia | Teks pesan penahan disaring dengan daftar istilah terlarang; log tidak memuat isi pesan. |
| §3.3 Verifikasi nomor pengirim | `senderPhone` tetap berasal dari JID WAHA di webhook, bukan dari teks. Tidak ada perubahan. |
| §3.5 Isolasi `CaseMemory` | Tabel job hanya menyimpan referensi `Message.id`, tanpa tulis ke tabel lintas-user. |
| §4.1 Portabilitas VPS | Tidak ada dependensi baru (tanpa Redis); hanya PostgreSQL yang sudah dipakai. |

---

## 12. Rencana Pengujian

**Unit (`tests/agent-turn-scheduler.test.ts`):**
1. Semaphore tidak pernah melebihi `maxConcurrentTurns` saat 50 turn dimasukkan serentak.
2. Dua flush untuk chat yang sama tidak pernah berjalan paralel; pesan susulan saat `THINKING` diproses sebagai turn berikutnya, berisi gabungan pesan (regresi T2).
3. Slot dilepas saat masuk `DELIVERING` dan saat orchestrator melempar error.
4. `OFF` mengosongkan antrean tanpa satu pun panggilan ke klien Gemini *mock*.
5. Takeover membatalkan job `QUEUED` chat terkait saja, bukan chat lain.
6. Urutan prioritas dan *anti-starvation* (3.3).
7. Pesan penahan terkirim tepat sekali dan tidak terkirim saat gate tertutup.
8. 429 memicu *cool-down* global dan job kembali ke antrean, tidak `FAILED`.

**Unit jalur kirim (`tests/outbound-pacer.test.ts`):**
9. Dua pesan otomatis tidak pernah terkirim berjarak kurang dari `outboundMinGapSec`, termasuk saat 20 chat dan broadcast berjalan bersamaan.
10. Urutan prioritas: balasan AI selalu mendahului broadcast; broadcast hanya dapat giliran saat antrean CS kosong.
11. Pesan manual operator tidak ditahan, tetapi menggeser jadwal pesan otomatis berikutnya.
12. Pesan penahan tidak dikirim bila balasan asli chat itu sudah menunggu giliran kirim.
13. *Backpressure*: worker berhenti mengambil job baru selama ada `maxConcurrentTurns` balasan jadi yang belum terkirim.
14. `outboundMaxPerHour` tercapai → broadcast dijeda lebih dulu, lalu balasan AI dihentikan dan dialihkan ke operator.
15. Gagal kirim beruntun → pemutus otomatis aktif, tidak ada pesan otomatis selama masa jeda.
16. Takeover atau `OFF` saat balasan menunggu giliran kirim → balasan tidak terkirim.

**Integrasi (Fase 2):**
17. Klaim paralel dari dua worker tidak pernah mengambil job yang sama (`SKIP LOCKED`).
18. Simulasi crash: job `THINKING` dengan lease kedaluwarsa dipulihkan; job `DELIVERING` yang balasannya sudah tercatat tidak dikirim ulang.
19. `openKey` menolak job terbuka kedua untuk chat yang sama.
20. Setelah restart, pesan otomatis pertama tetap berjarak dari `Message` keluar terakhir di database.

**Beban:** prosedur 9.3. Kriteria lulus: tidak ada pesan hilang, tidak ada balasan dobel, tidak ada dua pesan otomatis yang berjarak kurang dari `outboundMinGapSec`, dan chat yang melewati `maxQueueWaitSec` dialihkan ke operator (tidak diam saja).

Seluruh tes red-team dan eval yang ada (`agent-redteam-and-eval.test.ts`, `agent-security.test.ts`) wajib tetap lulus.

---

## 13. Tahapan Rilis

| Fase | Isi | Kriteria selesai |
| :--- | :--- | :--- |
| **0 — Ukur** | Metrik per turn, tinjau log, script uji beban. | Ada angka λ puncak, p95 `thinkMs`, dan rata-rata panggilan/turn. |
| **1 — Pembatas memori** | `ChatLane`, `AiSlotSemaphore`, `GeminiRateLimiter`, pemisahan tahap kirim, **`OutboundPacer` untuk CS dan broadcast** (jeda, prioritas, *backpressure*, batas per jam, pemutus otomatis), konfigurasi `maxConcurrentTurns`, `geminiRpmLimit`, dan `outbound*` **beserta isian pengaturan jeda di `/settings`**, tes 1–16. | T1, T2, T4, T5, T7 tertutup; uji beban "Ramai" lulus tanpa 429 berantai dan tanpa pesan otomatis yang berjarak < 5 detik. |
| **2 — Antrean persisten** | Model `AgentTurnJob`, worker di `instrumentation.ts`, pemulihan restart, pesan penahan, eskalasi, tes 17–20. | T3 tertutup; restart di tengah lonjakan tidak menghilangkan pesan. |
| **3 — Visibilitas** | Panel "Kapasitas Agent" di `/overview`, pengaturan di `/settings`. | Admin dapat melihat dan menyetel kapasitas tanpa membuka log server. |

Fase 1 bisa dirilis sendiri. Fase 2 tidak wajib selama VPS jarang restart, tetapi wajib sebelum menjalankan lebih dari satu proses Node.

---

## 14. Risiko

| Risiko | Mitigasi |
| :--- | :--- |
| Antrean menyembunyikan masalah kapasitas (user menunggu lama tanpa disadari Admin). | Log `WARN` dan panel `/overview` (§10); eskalasi otomatis (§6.2). |
| Pesan penahan dianggap spam oleh WhatsApp. | Maksimal sekali per job, hanya setelah 45 detik, dan bisa dimatikan. |
| Pemisahan tahap `THINKING`/`DELIVERING` menyentuh orchestrator yang sensitif. | Perubahan dibatasi pada satu callback; seluruh tes guardrail dijalankan ulang. |
| Polling worker menambah beban DB. | Interval 500 ms dengan indeks `(status, priority, readyAt)`; sinyal in-process mengurangi kebutuhan polling. |
| Nilai `geminiRpmLimit` salah isi. | Default konservatif; limiter juga bereaksi terhadap 429 nyata, tidak hanya angka konfigurasi. |
| Jeda 5 detik membuat user menunggu beberapa menit saat lonjakan (mis. setelah broadcast). | Disengaja demi keamanan nomor. Pesan penahan memberi kabar, eskalasi ke operator setelah `maxQueueWaitSec`, dan jadwal broadcast sebaiknya diatur di jam ketika operator siap membantu. |
| Broadcast menjadi sangat lambat karena selalu mengalah pada CS. | Broadcast tetap berjalan di sela antrean CS. Admin dapat melihat jumlah kirim CS vs broadcast di `/overview`. |
| Jeda dianggap jaminan nomor aman. | Dinyatakan tegas di §7.7: jeda mengurangi risiko, tidak menjamin. Pengaturan broadcast tetap dijaga konservatif. |

---

## 15. Pertanyaan Terbuka

- **Q1** — Jika user mengirim info tambahan saat AI masih `THINKING`, apakah turn yang berjalan sebaiknya dibatalkan dan diulang dengan pesan gabungan? Rancangan saat ini memilih menyelesaikan turn lalu memproses susulan, karena lebih murah dan lebih sederhana, dengan risiko jawaban pertama sedikit kurang lengkap.
- **Q2** — Saat eskalasi karena antrean penuh, apakah chat perlu dipindah ke `HUMAN_TAKEOVER`? Rancangan saat ini tidak memindahkan (§6.2).
- **Q3** — Apakah prioritas perlu mempertimbangkan status `VERIFIED_OWNER` (seller terdaftar didahulukan dari calon seller atau pembeli salah sambung)?
- **Q4** — Tier akun Gemini yang dipakai di produksi dan batas RPM/TPM resminya, untuk mengisi default `geminiRpmLimit`.
- **Q5** — Apakah ada rencana menjalankan lebih dari satu proses Node di VPS? Jika ya, Fase 2 perlu dimajukan.
- **Q6** — Apakah `outboundMaxPerHour` default 300 sesuai dengan volume broadcast + CS yang biasa terjadi? Angka ini perlu dicocokkan dengan data Fase 0.
- **Q7** — Saat broadcast berjalan dan antrean CS ramai, apakah broadcast cukup mengalah (perilaku saat ini), atau perlu dijeda otomatis sepenuhnya sampai antrean CS kosong?
