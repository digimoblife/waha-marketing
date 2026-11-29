# Rancangan Teknis: Slot Pemrosesan Agent, Antrean Tunggu (Waiting List) & Jeda Pesan Keluar

| | |
| :--- | :--- |
| **Status** | Rancangan disetujui untuk dikerjakan per fase — progres di §16.1 |
| **Tanggal** | 29 November 2026 |
| **Cakupan** | `/inbox`, notifikasi admin, `src/lib/agent/debouncer.ts`, `src/lib/agent/orchestrator.ts`, `src/app/api/webhook/route.ts`, `src/lib/waha.ts`, `src/lib/broadcast-worker.ts`, `src/instrumentation.ts`, `prisma/schema.prisma`, `src/lib/settings.ts`, halaman `/settings` & `/overview` |
| **Dokumen terkait** | [ARCHITECTURE.md](./ARCHITECTURE.md), [SECURITY_AND_GUARDRAILS.md](./SECURITY_AND_GUARDRAILS.md), [DATA_MODEL_AND_MEMORY.md](./DATA_MODEL_AND_MEMORY.md) |

---

## 1. Latar Belakang

Ide awal: menjalankan beberapa *agent* sekaligus dengan jumlah maksimal tertentu, dan memasukkan user tambahan ke *waiting list* saat semua agent sibuk.

Hasil peninjauan kode menunjukkan **kondisi saat ini justru kebalikannya**: tidak ada "satu agent" yang melayani bergiliran. Setiap chat diproses paralel tanpa batas, sehingga saat ramai sistem berisiko kehabisan kuota Gemini dan menekan WAHA secara berlebihan. Karena itu rancangan ini memakai istilah **Slot AI** (bukan *multi-agent*): persona tetap satu (`agentName`, default "Rani"), yang dibatasi adalah jumlah giliran AI (*turn*) yang boleh berjalan bersamaan.

### 1.1 Temuan pada kode saat ini

| # | Temuan | Lokasi | Dampak |
| :--- | :--- | :--- | :--- |
| T1 | Konkurensi tak terbatas. Setiap bucket debounce yang habis waktunya langsung memanggil `processFlushedAgentTurn` tanpa pembatas global. | `debouncer.ts` → `flushChatBucket` | 50 chat serentak = 50 turn paralel, masing-masing hingga 5 panggilan Gemini (`maxToolRounds = 4`). Lonjakan 429 → rantai fallback ikut habis → balasan gagal. |
| T2 | Tidak ada kunci per-chat. `flushChatBucket` menghapus bucket **sebelum** handler selesai; pesan susulan saat AI sedang berpikir membuat bucket baru yang bisa ter-flush paralel. | `debouncer.ts` | Dua turn untuk chat yang sama dapat berjalan bersamaan → balasan dobel, urutan terbalik, potensi tiket ganda, dan `aiTurnCountToday` terpakai dua kali. Alur ini terkonfirmasi dari pembacaan kode; tetap wajib dibuktikan dengan tes regresi. |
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
3. **G3** — Pesan yang sudah diterima dan disimpan mendapat penanganan atau eskalasi meskipun terjadi antrean penuh, gangguan kuota sementara, atau restart (persistensi job pada Fase 2); kehilangan sebelum webhook diterima bergantung pada redelivery WAHA.
4. **G4** — User yang menunggu terlalu lama dialihkan ke operator manusia, bukan dibiarkan tanpa kabar.
5. **G5** — Kapasitas terukur: panjang antrean, waktu tunggu, durasi turn, dan tingkat 429 terlihat di `/overview`.
6. **G6** — Nomor WA terlindungi dari penandaan spam: semua pesan otomatis (CS dan broadcast) keluar lewat satu jalur kirim berjarak minimal 5 detik, dan keamanan nomor didahulukan di atas kecepatan balas.

### 2.2 Di luar cakupan (*non-goals*)
- Beberapa persona/agent dengan kepribadian berbeda.
- Menjalankan lebih dari satu instance Node secara horizontal (Fase 2 tetap menargetkan satu proses; keamanan multi-proses membutuhkan rancangan dan pengujian tambahan).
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

Target: menutup T1, T2, T4, dan T5 antrean di memori; data penanganan admin tetap persisten melalui skema database bila diperlukan. Aman selama aplikasi berjalan sebagai **satu proses Node** (kondisi VPS saat ini: `next start`).

### 4.1 Komponen

**a. `ChatLane` (kunci per chat)** — di `debouncer.ts` atau modul baru `src/lib/agent/turn-scheduler.ts`.
- Map `chatId → { active: boolean, pending: PendingChatBucket | null }`.
- `flushChatBucket` tidak lagi langsung memanggil handler. Hasil flush dimasukkan ke `pending` milik lane.
- Jika lane `active`, pesan berikutnya menumpuk di `pending` (digabung, lihat 3.2) dan dijalankan setelah job aktif selesai.

**b. `AiSlotSemaphore` (batas global)**
- Penghitung `inUse` dan antrean tunggu berprioritas (3.3).
- `acquire()` dipanggil tepat sebelum tahap `THINKING`, dan `release()` dipanggil saat orchestrator masuk tahap `DELIVERING` atau saat terjadi error (wajib di blok `finally`).
- Pisahkan tahap model dari pengiriman untuk **semua jalur**, termasuk respons cepat tanpa LLM. `processFlushedAgentTurn` mengembalikan hasil terstruktur `SENT | CANCELLED | RETRYABLE | FAILED | ESCALATED` beserta kode alasan aman; error tidak boleh tertelan sebagai keberhasilan. Pelepasan slot harus idempoten dan selalu terjadi pada error.

**c. `GeminiRateLimiter` (token bucket)**
- Kapasitas `geminiRpmLimit` token per menit; setiap pemanggilan API model dan embedding (`generateContent`, `embedContent`, termasuk tool round dan ringkasan latar belakang) mengambil satu token melalui lapisan bersama. Catat model dan jenis panggilan tanpa isi pesan; pekerjaan latar belakang tidak boleh mendahului respons chat. Batas global ini konservatif dan bukan jaminan terhadap kuota per model atau jenis API.
- Jika token habis, panggilan menunggu (bukan gagal) hingga batas `turnModelBudgetMs` (default 60.000 ms, rentang 5.000–180.000 ms), dan tidak melewati tenggat job. Panggilan non-turn memakai batas waktu eksplisit sendiri.
- Saat menerima 429/`RESOURCE_EXHAUSTED`: limiter masuk mode *cool-down* global selama 10–30 detik (*exponential backoff* dengan *jitter*) supaya turn lain tidak ikut menabrak limit. Rantai fallback model yang sudah ada tetap dipakai.

### 4.2 Pembatalan
Semua jalur yang sekarang memanggil `cancelDebouncedChat` / `cancelAllDebouncedChats` juga harus membersihkan antrean:

| Pemicu | Lokasi | Tindakan baru |
| :--- | :--- | :--- |
| Operator kirim pesan manual | `src/app/api/messages/route.ts:160` | Hapus `pending` lane dan keluarkan dari antrean slot; operator sudah menangani chat. |
| Ubah status/aksi massal chat | `src/app/api/chats/route.ts:151`, `:196` | Sama. |
| Ubah `agentMode` | `src/app/api/chats/[id]/agent-mode/route.ts:29` | Sama. |
| Master Switch → `OFF` | `src/app/api/admin/agent/settings/route.ts:74` | Batalkan pekerjaan otomatis dan simpan penanda bantuan admin hanya untuk giliran yang **sudah diterima Agent** sebelum saklar dimatikan (§6.3). Pesan yang masuk selama `OFF` adalah tugas operator: tetap masuk inbox tanpa pemanggilan LLM dan tanpa penanda. |

Turn yang sudah `THINKING` boleh selesai di latar belakang, tetapi hasilnya wajib dibuang jika gate tertutup, job dibatalkan atau dieskalasi, atau tenggat terlewati. Pemeriksaan gate saja tidak cukup; periksa juga status dan tenggat tepat sebelum mengirim.

### 4.3 Keterbatasan Fase 1
- Antrean masih hilang saat restart (T3 belum tertutup).
- Tidak aman bila nanti dijalankan lebih dari satu proses (mis. PM2 *cluster mode*), karena tiap proses punya semaphore sendiri.

---

## 5. Fase 2 — Antrean Persisten di PostgreSQL

Target: menutup T3 dan G3. Debouncer berbasis `setTimeout` digantikan job di database; **tanpa Redis**, karena `SELECT … FOR UPDATE SKIP LOCKED` di PostgreSQL sudah cukup untuk beban ini dan tidak menambah layanan di VPS.

### 5.1 Model data

```prisma
model AgentTurnJob {
  id             String    @id @default(cuid())
  chatId         String
  chat           Chat      @relation(fields: [chatId], references: [id], onDelete: Cascade)
  status         String    @default("COLLECTING") // COLLECTING | QUEUED | THINKING | DELIVERING | DONE | CANCELLED | FAILED | ESCALATED
  priority       Int       @default(2)
  chatSequence   Int       // urutan monoton dari penghitung Chat, dialokasikan secara atomik
  firstMessageAt DateTime
  lastMessageAt  DateTime
  deadlineAt     DateTime  // min(lastMessageAt + maxQueueWaitSec, firstMessageAt + 2 * maxQueueWaitSec)
  leaseToken     String?   // token unik setiap klaim, untuk fencing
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
  quotaAllowed   Boolean?  // satu penggunaan kuota harian per job, juga setelah restart
  unsafeToReplayAt DateTime? // tool mungkin telah melakukan perubahan
  deliveries     AgentDelivery[]
  lastError      String?
  createdAt      DateTime  @default(now())
  updatedAt      DateTime  @updatedAt

  @@index([status, priority, readyAt])
  @@unique([chatId, chatSequence])
  @@index([chatId, status])
  @@index([lockedUntil])
}
```

Catatan desain:
- **`openKey` unik dan nullable** menjaga aturan "satu job terbuka per chat" tanpa *partial index* SQL mentah (PostgreSQL mengizinkan banyak `NULL` pada kolom unik).
- **Hanya menyimpan `messageIds`**. Isi pesan dibaca ulang dari tabel `Message` saat diproses, sehingga tidak ada salinan data pribadi kedua dan tidak ada data yang mengalir ke tabel lintas-user (sesuai AGENTS.md §3.5).
- `openKey` hanya menunjukkan job yang menerima pesan baru, bukan kunci eksklusif chat. Job yang dipulihkan mempertahankan urutan awal tanpa mengambil `openKey` dari job susulan. Klaim wajib memilih job nonterminal tertua per chat; pembatalan dan eskalasi dikecualikan.
- Job berstatus akhir dibersihkan setelah 7 hari hanya jika tidak lagi diperlukan oleh penanganan admin atau rekonsiliasi pengiriman.

### 5.2 Alur

1. **Webhook** (`route.ts`): simpan pesan masuk dan job dalam transaksi yang sama. Job terbuka ditemukan melalui `openKey = chatId`:
   - belum ada → buat `COLLECTING` dengan `readyAt = now + debounceMs`;
   - sudah `COLLECTING` → tambahkan `msgId` dan geser `readyAt`;
   - sudah `QUEUED` → tambahkan `msgId` saja.
   Setelah itu kirim sinyal ke worker di proses yang sama (event emitter) supaya tidak perlu menunggu siklus polling.
2. **Worker loop** (dimulai dari `src/instrumentation.ts`, mengikuti pola `resumeRunningBroadcasts`):
   - Setiap ±500 ms atau saat menerima sinyal, jika kapasitas tersedia, klaim job nonterminal tertua dari tiap chat secara atomik. Kunci baris chat dalam transaksi sebelum memeriksa job aktif dan urutannya; gunakan `SKIP LOCKED` untuk memilih kandidat, bukan sebagai pengganti kunci chat. Ubah job menjadi `THINKING`, kosongkan `openKey` jika dimilikinya, dan tetapkan `lockedBy`, token lease baru, `lockedUntil = now + 60 dtk`, serta `attempts + 1`.
   - Semua heartbeat dan perubahan status oleh worker disyaratkan cocok dengan token lease, status aktif, dan lease yang belum kedaluwarsa. Worker lama yang kehilangan lease tidak boleh mengirim atau mengubah hasil. Batas slot tetap lokal: desain ini **belum mendukung lebih dari satu proses Node**.
   - Job `COLLECTING` yang `readyAt`-nya lewat tetapi belum ada slot diubah ke `QUEUED` dan `enqueuedAt` dicatat.
3. **Eksekusi**: susun `FlushedChatTurn` dari `messageIds` (dengan logika `buildFlushedPayload` yang sama), lalu panggil `processFlushedAgentTurn`. Heartbeat memperpanjang `lockedUntil` setiap 20 detik. Saat orchestrator masuk tahap kirim, status diubah ke `DELIVERING` dan slot dilepas.
4. **Selesai**: `DONE` setelah balasan terkonfirmasi, `CANCELLED` saat dibatalkan, atau `ESCALATED` dengan alasan aman saat perlu operator.

### 5.3 Pemulihan & kegagalan
- **Restart server**: proses pemulihan berjalan saat startup **dan berkala**, termasuk lease yang belum kedaluwarsa saat startup. Job `THINKING` yang aman diulang dipulihkan sesuai urutan chat jika `attempts < 2`; selain itu dieskalasi. Job susulan tetap menunggu dan mempertahankan `openKey`-nya.
- **Pengiriman tidak pasti**: simpan catatan pengiriman per job dan jenis (`AI_REPLY`, `HOLDING`, `AWAY`) dengan identitas upaya dan status `PENDING | SENDING | SENT | FAILED | UNKNOWN`; catatan disimpan di `AgentDelivery`. Worker menulis `SENDING` tepat sebelum memanggil WAHA dan menyimpan hasil beserta ID WAHA bila tersedia. Rekonsiliasi hanya berdasarkan identitas pengiriman yang dapat diverifikasi, bukan sembarang `Message` AI setelah `startedAt`. Jika WAHA mungkin sudah menerima pesan tetapi hasil tidak dapat dipastikan, tandai `UNKNOWN`, **jangan kirim ulang otomatis**, dan eskalasi ke admin (§6.3). Jaminan tepat sekali tidak diklaim tanpa idempotensi atau rekonsiliasi WAHA yang terbukti.
- **429 berkepanjangan**: job yang belum melewati tenggat dikembalikan untuk dicoba sesuai *backoff*, mempertahankan `enqueuedAt`, urutan chat, dan tenggat. Jika tenggat habis atau pemulihan tidak aman, eskalasi.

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
Simpan waktu pesan pertama dan terakhir per job. Tenggat adalah nilai yang lebih awal dari `lastMessageAt + maxQueueWaitSec` dan `firstMessageAt + 2 × maxQueueWaitSec`; pesan susulan boleh memperbarui waktu terakhir tanpa memperpanjang melewati batas absolut. Waktu mencakup antrean, THINKING, dan DELIVERING.

Jika tenggat habis, semua percobaan gagal, atau layanan tidak tersedia, tandai job `ESCALATED`, hentikan pekerjaan tertunda, dan buang hasil yang terlambat. Periksa status, tenggat, lease dan bot gate tepat sebelum kirim. Permintaan WAHA yang sudah terlanjur berjalan memiliki hasil tidak pasti dan ditangani sesuai §5.3. Catat alasan aman, tandai chat `FOLLOW_UP`, dan tangani notifikasi sesuai §6.3. `agentMode` tidak otomatis diubah. Penanda bantuan manusia hanya **pemberitahuan**: penanda membatalkan giliran yang mencakup pesan yang dieskalasi (pesan itu tidak dijawab terlambat), tetapi **tidak** menahan balasan otomatis untuk pesan berikutnya. Pesan baru tetap dijawab Agent dengan konteks riwayat chat, dan penanda tetap tampil sampai operator menangani atau menutupnya. Untuk menghentikan Agent di sebuah chat, operator memakai `HUMAN_TAKEOVER`. Balasan manual operator tetap memicu `HUMAN_TAKEOVER`. Away message di luar jam kerja hanya dikirim jika sesuai aturan 24 jam, gate, kapasitas pacer dan status layanan; tidak boleh menghambat eskalasi.

### 6.3 Agent tidak tersedia: pemberitahuan dan penanganan admin (wajib sejak Fase 1)

- **Bagian ini hanya berlaku saat Agent aktif** (master switch `ON_ALWAYS`, atau `ON_OUTSIDE_HOURS` di luar jam kerja). Saat master switch `OFF`, atau `ON_OUTSIDE_HOURS` di dalam jam kerja, **semua chat adalah tugas operator**: pesan masuk tidak diantrekan, tidak ditandai, dan ditangani lewat `/inbox` seperti biasa (belum dibaca, SLA, penugasan). Pengecualian: giliran yang sudah diterima Agent lalu tertutup gate (saklar dimatikan, atau jam kerja dimulai) tetap dieskalasi supaya tidak hilang diam-diam.
- Saat Agent aktif, ketidaktersediaan mencakup kegagalan Gemini atau WAHA, batas kuota/antrean, circuit breaker, error tak terduga, dan status pengiriman `UNKNOWN`. `HUMAN_TAKEOVER` yang sudah aktif tetap ditangani operator dan tidak membuat notifikasi error palsu.
- Saat pesan yang sudah diterima Agent tidak dapat ditangani, atau pekerjaannya gagal/terhenti, **segera** buat atau perbarui penanda bantuan manusia yang persisten per chat dan per kejadian, secara idempoten. Gunakan status `FOLLOW_UP`, alasan terstruktur, waktu pesan yang belum tertangani, dan penugasan sesuai `assignMode`; jangan menimpa assignee yang masih berlaku. Bila tidak ada operator aktif atau mode manual, biarkan belum ditugaskan dan tetap tampilkan ke seluruh admin/operator berwenang.
- Di `/inbox`, tampilkan daftar/filter **Perlu bantuan admin**, badge jumlah yang belum ditangani, alasan yang mudah dipahami, waktu tunggu, assignee, dan tautan langsung ke chat. Perbarui otomatis selama halaman terbuka; notifikasi dalam aplikasi harus persisten sampai diakui atau ditangani, termasuk setelah refresh/restart. Panel status global memperlihatkan layanan tidak tersedia dan alasan. Tidak bergantung hanya pada log atau panel Fase 3.
- Operator dapat membuka chat dan membalas langsung; pengiriman manual mengaktifkan `HUMAN_TAKEOVER` dan membatalkan pekerjaan otomatis terkait. Pengakuan notifikasi tidak berarti chat selesai: penanda baru selesai setelah operator menangani/menutupnya secara eksplisit. Pemulihan layanan tidak otomatis menghapus penanda atau mengirim balasan yang sudah dieskalasi, tetapi pesan baru setelah pemulihan tetap dijawab Agent (§6.2).
- Jika database atau seluruh aplikasi tidak tersedia, aplikasi tidak dapat menjamin pembuatan maupun tampilan notifikasi. Setelah pulih, rekonsiliasi pesan masuk yang sudah tersimpan tetapi belum ditangani dan buat penanda yang hilang; pemantauan eksternal diperlukan untuk mengetahui outage total ketika aplikasi mati. Pesan yang tidak pernah diterima/disimpan memerlukan mekanisme redelivery dari WAHA, yang harus diverifikasi terpisah.
- Implementasi boleh menambah tabel/kolom persisten untuk kejadian dan pengakuan notifikasi sejak Fase 1; jangan menyimpan isi pesan atau rahasia dalam metadata notifikasi. Pastikan akses hanya untuk pengguna workspace yang berwenang.

---

## 7. Jeda Pesan Keluar (Pelindung Nomor WA)

Prioritas bagian ini: **nomor WA aman dari penandaan spam lebih penting daripada kecepatan balas.** Jeda yang agak lama (default 5 detik) diterima sebagai harga yang wajar.

### 7.1 Masalah
- Jeda *seen*/*typing* yang ada sekarang (`deliverHumanLikeReply`) hanya berlaku **di dalam satu chat**. Jika 10 chat selesai diproses bersamaan, 10 pesan keluar dari nomor yang sama dalam hitungan detik.
- Broadcast punya jedanya sendiri (`delayMinSec` / `guardrail.minDelaySec`, `broadcast-worker.ts:265`), tetapi **tidak berkoordinasi** dengan balasan CS. Saat broadcast berjalan dan user ramai membalas, total pesan keluar tetap rapat.

### 7.2 Aturan: satu jalur kirim per nomor WA (`OutboundPacer`)
- Ada **satu pengatur jeda untuk setiap sesi WAHA (nomor)**. Semua pesan otomatis wajib mengambil "giliran kirim" darinya: balasan AI, pesan penahan, *away message*, broadcast, tindak lanjut issue yang dipicu admin, serta fallback dan retry pengiriman. Inventarisasi seluruh pemanggilan WAHA agar tidak ada jalur otomatis yang melewati pacer.
- Jarak antar dua pesan otomatis minimal **`outboundMinGapSec` (default 5 detik) + acak 0–`outboundJitterSec` (default 3 detik)**. Jaraknya diacak supaya polanya tidak berdetak rata seperti mesin.
- **Urutan prioritas giliran kirim:** balasan AI → *away message* → pesan penahan → broadcast. Broadcast hanya mendapat giliran ketika tidak ada pesan CS yang menunggu, dan tetap memakai jeda minimalnya sendiri jika lebih besar.
- **Pesan manual operator dari `/inbox` tidak ditahan**, karena manusia sudah lambat secara alami. Waktu kirimnya tetap dicatat sebagai "kiriman terakhir"; jika giliran otomatis sudah dijadwalkan, hitung ulang sebelum pengiriman. Pesan manual tidak dijamin berjarak dari pesan yang sudah dalam proses kirim.
- Saat server mulai, waktu "kiriman terakhir" diambil dari `Message` keluar terbaru di database, supaya restart tidak menghasilkan semburan pesan.

### 7.3 Kerja sama dengan simulasi mengetik
Pacer memilih prioritas saat giliran berikutnya benar-benar tersedia; reservasi yang masih menunggu dapat dijadwalkan ulang jika pesan prioritas lebih tinggi atau pesan manual masuk. Indikator *seen*/*typing* dijadwalkan mendekati waktu kirim dan dihentikan bila jadwal berubah atau dibatalkan. User melihat "sedang mengetik…" sesaat sebelum pesan muncul, bukan indikator mengetik yang menggantung lama. Pemeriksaan gate tepat sebelum kirim (`beforeSend`) tetap berjalan, sehingga balasan yang menunggu giliran tetap batal bila operator mengambil alih atau saklar `OFF`.

### 7.4 Jeda ini juga menjaga Gemini (*backpressure*)
- Reservasi kapasitas pengiriman dilakukan atomik sebelum memulai THINKING: jumlah turn yang sedang berpikir ditambah balasan jadi yang belum terkirim tidak boleh melebihi `maxConcurrentTurns`. Reservasi dilepas pada kirim, pembatalan, atau error.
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

Angka tabel adalah ilustrasi **batas dari jeda saja**, saat kuota jam masih tersedia; belum termasuk AI, broadcast, pesan lain, atau kuota yang sudah terpakai. Dengan default `outboundMaxPerHour = 300`, kapasitas berkelanjutan gabungan maksimal **300/jam (rata-rata 5/menit)**, lebih rendah dari ±550/jam akibat jeda. Kapasitas dibagi semua pesan otomatis; waktu aktual untuk 20/40 chat bisa lebih lama atau melewati tenggat. Akibatnya:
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
| `turnModelBudgetMs` | 60000 | 5000–180000 | Batas total menunggu dan memanggil model per turn, tetap dibatasi tenggat job. |
| `holdingMessageText` | (lihat 6.1) | 1–300 karakter | Teks disaring dengan daftar istilah terlarang yang sama dengan *output guard*. |

### 8.2 `guardrail` (jalur kirim nomor WA — berlaku untuk CS dan broadcast)

Pengaturan ini ditempatkan di `guardrail`, bukan `agentConfig`, karena berlaku untuk seluruh pesan otomatis dari nomor WA, termasuk broadcast. **Admin dapat mengubah ketiga nilai ini sendiri dari halaman `/settings`** (bagian Guardrail, di samping pengaturan jeda broadcast yang sudah ada) sejak Fase 1, tanpa perlu mengubah kode atau me-restart server. Di samping kolom isian ditampilkan perkiraan kapasitas, mis. *"maksimal 300 pesan otomatis/jam; kapasitas dibagi dengan broadcast"*, supaya Admin langsung melihat dampak angka yang dipilih.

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

> **Penting:** tabel di atas hanya menghitung kebutuhan Gemini. Dengan default §7.5, jeda saja memungkinkan ±9 pesan/menit, tetapi batas 300/jam membatasi rata-rata berkelanjutan menjadi 5 pesan/menit untuk semua pesan otomatis. Skenario "Ramai" dan "Lonjakan ekstrem" karena itu dibatasi oleh jalur kirim, bukan slot, dan slot 3 sudah cukup. Rumus slot di atas tetap berguna bila jeda kirim nanti diturunkan.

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

Jalankan `npm run agent:load` dari root repositori untuk skenario 10, 30, dan 100 chat, atau `npm run agent:load -- 30` untuk satu skenario. Script memakai handler webhook, worker PostgreSQL, orchestrator, dan klien pengiriman aplikasi. Sediakan PostgreSQL + pgvector lokal di port 5433 atau set `TEST_POSTGRES_BASE_URL` ke server uji. Script membuat dan menghapus database uji yang terisolasi. Gemini tiruan merespons dalam 2–8 detik dan memicu satu 429 per proses untuk menguji fallback. WAHA tiruan tidak mengirim WhatsApp dan jeda seen/typing dinonaktifkan saat simulasi. Ringkasan menampilkan jumlah balasan, p50/p95 per tahap, jarak kirim terkecil, jumlah panggilan Gemini, 429, dan percobaan fallback. Simulasi memakai 3 slot, jeda minimum 2 detik tanpa jitter, dan batas RPM yang dinaikkan agar hasil mengukur antrean dan jalur kirim. Uji terpisah memeriksa batas Gemini, tenggat, pemutus kirim, dan eskalasi.

Log `AGENT` dengan `details.event = agent_turn_metrics` memuat identitas chat dan turn, hasil, dan tiga durasi. `waitMs` diukur dari pesan terakhir masuk debouncer sampai orchestrator mulai. `thinkMs` mencakup gate, penyusunan konteks, dan model hingga tahap pengiriman dimulai atau turn berhenti. `deliverMs` mencakup gate akhir, simulasi mengetik, WAHA, dan pencatatan hasil jika tahap kirim dimulai. Hitungan Gemini mengelompokkan pemanggilan selama turn berdasarkan model dan operasi, termasuk pembuatan cache dan embedding bila dipakai. Pekerjaan latar belakang seperti ringkasan memori tidak masuk hitungan turn. Log metrik tidak menyimpan isi pesan, prompt, respons, atau detail error.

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

Panel membaca `/api/admin/agent/capacity` setiap 5 detik saat tab terlihat. Slot, jumlah antrean, dan riwayat eskalasi berasal dari tabel `AgentTurnJob`. Puncak antrean diambil dari pengamatan worker dan disimpan agar tetap tersedia setelah restart. Puncak harian serta p50/p95 mengikuti kalender WIB. Persentil memakai sampel per percobaan turn. Gemini dan riwayat eskalasi memakai jendela 24 jam terakhir. Hitungan WhatsApp memakai satu jam bergulir. Pemakaian kuota mencakup percobaan pengiriman, sedangkan rincian CS dan broadcast menunjukkan pesan yang berhasil dicatat.

Peringatan antrean dan kuota dicatat saat melewati ambang. Gangguan Gemini dicatat saat jeda limiter dimulai. Panel dapat menampilkan waktu pemutakhiran terakhir ketika data gagal dimuat kembali.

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
7. Pesan penahan terkirim paling banyak sekali saat hasil dapat dipastikan dan tidak terkirim saat gate tertutup; hasil tidak pasti tidak dikirim ulang otomatis.
8. 429 memicu *cool-down* global dan job kembali ke antrean, tidak `FAILED`.

**Unit jalur kirim (`tests/outbound-pacer.test.ts`):**
9. Dua pesan otomatis tidak pernah terkirim berjarak kurang dari `outboundMinGapSec`, termasuk saat 20 chat dan broadcast berjalan bersamaan.
10. Urutan prioritas: balasan AI selalu mendahului broadcast; broadcast hanya dapat giliran saat antrean CS kosong.
11. Pesan manual operator tidak ditahan, tetapi menggeser jadwal pesan otomatis berikutnya.
12. Pesan penahan tidak dikirim bila balasan asli chat itu sudah menunggu giliran kirim.
13. *Backpressure*: jumlah reservasi THINKING dan balasan jadi yang menunggu tidak melebihi `maxConcurrentTurns` meskipun beberapa turn selesai bersamaan.
14. `outboundMaxPerHour` tercapai → broadcast dijeda lebih dulu, lalu balasan AI dihentikan dan dialihkan ke operator.
15. Gagal kirim beruntun → pemutus otomatis aktif, tidak ada pesan otomatis selama masa jeda.
16. Takeover atau `OFF` saat balasan menunggu giliran kirim → balasan tidak terkirim.

**Integrasi (Fase 2):**
17. Klaim paralel dari dua worker tidak pernah mengambil job yang sama (`SKIP LOCKED`).
18. Simulasi crash: job `THINKING` dengan lease kedaluwarsa dipulihkan; job `DELIVERING` yang balasannya sudah tercatat tidak dikirim ulang.
19. `openKey` menolak job terbuka kedua untuk chat yang sama.
20. Setelah restart, pesan otomatis pertama tetap berjarak dari `Message` keluar terakhir di database.

**Beban:** prosedur 9.3. Kriteria lulus: pesan yang diterima tersimpan dan mendapat hasil atau eskalasi; tidak ada kirim ulang otomatis pada hasil tidak pasti; tidak ada dua pesan otomatis yang berjarak kurang dari `outboundMinGapSec`, dan chat yang melewati `maxQueueWaitSec` dialihkan ke operator (tidak diam saja).

**Tes tambahan Fase 1:** pesan yang masuk saat `OFF`/di luar jadwal Agent tidak diantrekan dan tidak ditandai, sedangkan giliran yang sudah diterima lalu tertutup gate tetap dieskalasi; penanda bantuan tidak menahan jawaban untuk pesan berikutnya. 429, error Gemini/WAHA dan pemutus membuat penanda persisten di inbox dengan alasan; idempoten, terlihat tanpa assignee, bertahan setelah restart, dan operator dapat mengambil alih. Pulihnya layanan tidak menghapus penanda. Tenggat saat THINKING/DELIVERING mencegah kirim terlambat; pesan manual menggeser jadwal; semua jalur otomatis dan fallback melalui pacer; batas kapasitas memperhitungkan pemakaian jam sebelumnya. Uji pula kegagalan penyimpanan penanda dan rekonsiliasi setelah database pulih.

**Tes tambahan Fase 2:** crash setelah WAHA menerima pesan namun sebelum pencatatan menghasilkan `UNKNOWN` dan eskalasi tanpa retry; pesan penahan tidak dianggap balasan utama; job lama pulih sebelum job susulan tanpa konflik `openKey`; worker dengan lease kedaluwarsa tidak dapat mengubah status atau mengirim; pemulihan berkala menangani lease yang kedaluwarsa setelah startup.

Seluruh tes red-team dan eval yang ada (`agent-redteam-and-eval.test.ts`, `agent-security.test.ts`) wajib tetap lulus.

---

## 13. Tahapan Rilis

| Fase | Isi | Kriteria selesai |
| :--- | :--- | :--- |
| **0 — Ukur** | Pencatatan metrik per turn (§9.3 langkah 1) dan script uji beban dengan Gemini & WAHA *mock* (§9.3 langkah 3). Peninjauan log produksi 1–2 minggu dilakukan pemilik produk, bukan bagian pekerjaan kode. | Metrik tercatat di log tanpa isi pesan; script uji beban bisa dijalankan untuk 10/30/100 chat dan menghasilkan ringkasan angka. |
| **1 — Pembatas memori** | Notifikasi persisten dan alur penanganan admin §6.3, termasuk migrasi skema bila diperlukan; `ChatLane`, `AiSlotSemaphore`, `GeminiRateLimiter`, pemisahan tahap kirim, **`OutboundPacer` untuk CS dan broadcast** (jeda, prioritas, *backpressure*, batas per jam, pemutus otomatis), pesan penahan dan eskalasi versi memori (§6), seluruh konfigurasi §8 **beserta isian pengaturannya di `/settings`**, endpoint admin *read-only* untuk angka kapasitas dari memori, tes 1–16. | Admin dapat mengetahui dan menangani chat saat agent tidak tersedia; T1, T2, T4, T5, T7 tertutup; uji beban "Ramai" lulus tanpa 429 berantai dan tanpa pesan otomatis yang berjarak < `outboundMinGapSec`. |
| **2 — Antrean persisten** | Model `AgentTurnJob`, worker di `instrumentation.ts` menggantikan debouncer `setTimeout`, pemulihan restart, pesan penahan & eskalasi dipindah ke basis job, tes 17–20. | T3 tertutup; restart di tengah lonjakan tidak menghilangkan pesan. |
| **3 — Visibilitas** | Panel "Kapasitas Agent" di `/overview` (§10) dan log `WARN`/`ERROR` terkait. | Admin dapat melihat kondisi kapasitas tanpa membuka log server. |

Fase 1 bisa dirilis sendiri dengan keterbatasan antrean memori yang jelas. Fase 2 dikerjakan setelah Fase 1 stabil; keduanya hanya didukung untuk satu proses Node. Multi-proses memerlukan desain slot global, pacer, lease dan uji integrasi tersendiri.

---

### Catatan operasional Fase 1

- Terapkan perubahan skema Prisma melalui prosedur database proyek sebelum menjalankan versi Fase 1. Metadata penanganan tersimpan di chat dan jenis pengiriman otomatis disimpan di pesan.
- Pacing berlaku untuk satu sesi WAHA aktif yang dipakai workspace. Pemilihan pesan dilakukan saat jalur tersedia, kemudian simulasi mengetik berjalan sebelum pemeriksaan terakhir. Pengiriman manual yang dimulai saat itu menggeser jadwal otomatis berikutnya.
- Batas Gemini memakai jendela bergulir 60 detik. Percobaan ulang setelah 429 hanya memulai ulang turn yang belum menjalankan tool, agar perubahan yang dilakukan tool tidak terulang.
- Pemulihan Fase 1 menandai pekerjaan yang belum tertangani agar terlihat oleh admin. Pemulihan giliran AI setelah restart masuk Fase 2.
- Batas atau pemutus pengiriman menjeda broadcast. Operator dapat melanjutkan kampanye setelah kondisi pulih. Balasan manual tetap tersedia selama WAHA dapat dijangkau.

Hasil simulasi mock Fase 1 dengan jeda minimum 2 detik:

| Chat serentak | Balasan | Waktu tunggu p50 / p95 | Jarak kirim terkecil |
| ---: | ---: | ---: | ---: |
| 10 | 10 | 13,8 / 32,2 dtk | 2.002 ms |
| 30 | 30 | 43,4 / 73,7 dtk | 2.001 ms |
| 100 | 100 | 117,6 / 213,3 dtk | 2.001 ms |

Setiap skenario memulihkan satu 429 simulasi melalui fallback. Angka waktu tunggu mengukur antrean sebelum pemrosesan dan berlaku untuk konfigurasi simulasi.

### Catatan operasional Fase 2

- Terapkan skema Prisma sebelum menjalankan versi ini. Worker aktif pada satu proses aplikasi, termasuk bila server dimulai ulang. Giliran lama di memori dari Fase 1 tidak dapat ditransfer ke PostgreSQL. Untuk transisi, beri waktu antrean lama selesai dan periksa inbox untuk pesan yang perlu bantuan admin.
- Simpan pesan dan referensi job dalam satu transaksi. Job memuat ID dan metadata operasional. Isi pesan tetap di tabel `Message`.
- Lease berlaku 60 detik dan diperbarui setiap 20 detik. Jika terjadi crash sebelum kirim, worker dapat mengambil ulang job yang belum menjalankan tool dan belum mencapai batas percobaan. Balasan terkonfirmasi menyelesaikan job. Pengiriman yang tidak pasti masuk ke bantuan admin dan tidak dicoba ulang otomatis. Penggabungan chat lama yang masih memiliki job ditunda agar referensi pesannya tetap tersedia.
- Simulasi 10, 30, dan 100 chat menghasilkan 140 balasan. Waktu tunggu p50/p95 berturut-turut 13,5/31,8 detik, 40,7/71,5 detik, dan 118,6/213,2 detik. Jarak kirim terpendek 2.009 ms dengan konfigurasi minimum 2 detik.

### Catatan operasional Fase 3

- Panel Kapasitas Agent tersedia untuk admin di `/overview`, dengan tautan ke chat dari riwayat eskalasi. Fase ini tidak memerlukan perubahan skema.
- Pemeriksaan kesiapan job memakai waktu PostgreSQL yang sama setelah kandidat dipilih. Selisih kecil jam antara aplikasi dan database tidak lagi membuat job siap ditolak saat diklaim.
- Simulasi 10, 30, dan 100 chat menghasilkan 140 balasan. Waktu tunggu p50/p95 berturut-turut 12,9/32,8 detik, 40,3/70,2 detik, dan 122,5/219,7 detik. Jarak kirim terpendek 2.010 ms dengan konfigurasi minimum 2 detik.

## 14. Risiko

| Risiko | Mitigasi |
| :--- | :--- |
| Antrean menyembunyikan masalah kapasitas (user menunggu lama tanpa disadari Admin). | Log `WARN` dan panel `/overview` (§10); eskalasi otomatis (§6.2). |
| Pesan penahan dianggap spam oleh WhatsApp. | Maksimal sekali per job, hanya setelah 45 detik, dan bisa dimatikan. |
| Pemisahan tahap `THINKING`/`DELIVERING` menyentuh orchestrator yang sensitif. | Batasi perubahan pada kontrak hasil, transisi, pembatalan dan gate; jalankan ulang seluruh tes guardrail. |
| Polling worker menambah beban DB. | Interval 500 ms dengan indeks `(status, priority, readyAt)`; sinyal in-process mengurangi kebutuhan polling. |
| Nilai `geminiRpmLimit` salah isi. | Default konservatif; limiter juga bereaksi terhadap 429 nyata, tidak hanya angka konfigurasi. |
| Jeda 5 detik membuat user menunggu beberapa menit saat lonjakan (mis. setelah broadcast). | Disengaja demi keamanan nomor. Pesan penahan memberi kabar, eskalasi ke operator setelah `maxQueueWaitSec`, dan jadwal broadcast sebaiknya diatur di jam ketika operator siap membantu. |
| Broadcast menjadi sangat lambat karena selalu mengalah pada CS. | Broadcast tetap berjalan di sela antrean CS. Admin dapat melihat jumlah kirim CS vs broadcast di `/overview`. |
| Jeda dianggap jaminan nomor aman. | Dinyatakan tegas di §7.7: jeda mengurangi risiko, tidak menjamin. Pengaturan broadcast tetap dijaga konservatif. |

---

## 15. Keputusan Desain

Keputusan berikut berlaku untuk implementasi. Pemilik produk dapat mengubahnya dengan memperbarui bagian ini sebelum fase terkait dikerjakan. Pelaksana **tidak** mengubahnya sendiri.

| # | Pertanyaan | Keputusan saat ini |
| :---: | :--- | :--- |
| Q1 | Pesan susulan saat AI masih `THINKING`: batalkan dan ulang, atau selesaikan dulu? | **Selesaikan turn yang berjalan**, lalu proses susulan sebagai turn berikutnya (§3.2). |
| Q2 | Eskalasi karena antrean: pindah ke `HUMAN_TAKEOVER`? | **Tidak.** `agentMode` tetap; chat ditandai `FOLLOW_UP` sebagai pemberitahuan. Pesan yang dieskalasi tidak dijawab terlambat, tetapi bot tetap menjawab pesan berikutnya (§6.2–6.3). Saat master switch `OFF` atau di luar jadwal Agent, semua chat adalah tugas operator dan tidak ditandai. |
| Q3 | Prioritas berdasarkan `VERIFIED_OWNER`? | **Tidak.** Prioritas hanya mengikuti §3.3. |
| Q4 | Batas RPM Gemini produksi. | Default **`geminiRpmLimit` = 60** sampai tier akun dikonfirmasi; Admin dapat mengubah di `/settings`. |
| Q5 | Lebih dari satu proses Node di VPS? | **Tidak**, satu proses. Fase 2 tetap dikerjakan setelah Fase 1. |
| Q6 | Default `outboundMaxPerHour`. | **300**, ditinjau ulang setelah data Fase 0 tersedia. |
| Q8 | Chat `HUMAN_TAKEOVER` saat shift operator berakhir dan Agent dinyalakan. | **Manual.** Agent tidak mengambil alih chat operator secara otomatis dan tidak pernah memulai chat. Sebelum shift berakhir, operator memindahkan chat yang masih menunggu balasan user ke mode AI aktif lewat tombol mode AI di `/inbox` (bisa massal). Admin tetap mengontrol kapan Agent boleh masuk dan kapan harus *stand by*. |
| Q7 | Broadcast saat antrean CS ramai. | **Mengalah** (hanya dapat giliran saat antrean CS kosong), tidak dijeda total. |

---

## 16. Panduan Pelaksanaan per Fase

Bagian ini ditujukan bagi pelaksana (pengembang atau agen AI). Dokumen ini dibaca bersama AGENTS.md dan dokumen terkait; aturan keamanan serta instruksi pengguna yang berlaku tetap diutamakan.

### 16.1 Status fase

| Fase | Status | Branch / PR | Catatan |
| :--- | :--- | :--- | :--- |
| 0 — Ukur | Selesai | `feat/agent-queue-fase-0` | Metrik per turn, simulasi mock 10/30/100, dan 60 tes termasuk integrasi PostgreSQL + pgvector lulus. |
| 1 — Pembatas memori | Selesai | `feat/agent-queue-fase-1` | 75 tes lulus, termasuk PostgreSQL + pgvector. Simulasi 10/30/100 lulus. |
| 2 — Antrean persisten | Selesai | `feat/agent-queue-fase-2` | 81 tes lulus. Pemulihan pada proses Node baru, klaim paralel, dan simulasi 10/30/100 lulus. |
| 3 — Visibilitas | Selesai | `feat/agent-queue-fase-3` | Panel, log operasional, 84 tes, dan simulasi 10/30/100 lulus. |

Setiap PR fase **wajib memperbarui baris fasenya** di tabel ini (status `Selesai`, nama branch/PR, dan catatan singkat termasuk penyimpangan dari rancangan).

### 16.2 Aturan umum
1. **Kerjakan tepat satu fase per tugas**, yaitu fase yang diminta. Cakupan fase diambil dari baris §13 dan bagian rancangan yang dirujuknya. Jangan mencicil pekerjaan fase berikutnya.
2. **Periksa prasyarat:** fase sebelumnya harus berstatus `Selesai` di §16.1 dan kodenya sudah ada di branch dasar. Jika belum, berhenti dan laporkan.
3. **Baca lebih dulu:** `AGENTS.md`, seluruh dokumen ini, [ARCHITECTURE.md](./ARCHITECTURE.md), [SECURITY_AND_GUARDRAILS.md](./SECURITY_AND_GUARDRAILS.md), [TESTING_AND_EVALUATION.md](./TESTING_AND_EVALUATION.md), dan skill `.agents/skills/develop-agentic-cs/SKILL.md` serta `.agents/skills/eval-and-redteam-agent/SKILL.md`. Setelah itu baca kode yang tercantum di baris **Cakupan** pada kepala dokumen ini yang relevan dengan fase tersebut.
4. **Ikuti keputusan di §15.** Jangan mengubah prompt, persona, guardrail, atau logika jawaban orchestrator. Perubahan orchestrator dibatasi pada kontrak hasil, pemisahan tahap, pembatalan, dan pemeriksaan gate/tenggat seperti §4.1b dan §6.
5. **Patuhi AGENTS.md dan §11.** Gate saklar dan `agentMode` tetap diperiksa saat ambil antrean dan tepat sebelum kirim. Saat `OFF`, tidak boleh ada panggilan LLM. Log tidak memuat isi pesan.
6. **Tanpa dependensi atau layanan baru** (tanpa Redis).
7. **Berhenti dan laporkan sebelum memutuskan sendiri** jika rancangan bertentangan dengan kode yang ada, dugaan temuan di §1.1 (mis. T2) ternyata tidak terbukti, atau ada kebutuhan yang tidak tercakup rancangan.
8. **Git:** buat branch baru dari `main` dengan nama `feat/agent-queue-fase-<n>`. Satu PR per fase. Jangan commit `.env`, `waha_sessions/`, `*.db`, `public/uploads/*`.

### 16.3 Verifikasi wajib sebelum selesai
1. Tulis tes yang ditetapkan untuk fase tersebut di §12 (Fase 1: tes 1–16; Fase 2: tes 17–20). Sertakan juga tes tambahan sesuai fase di §12. Untuk T2, sertakan tes regresi yang gagal sebelum perbaikan.
2. Jalankan dan pastikan lulus: `npm run lint`, `npx tsc --noEmit`, `npm test` (termasuk tes red-team dan eval yang sudah ada), dan `npm run build`. Jika fase mengubah skema: `npx prisma generate` dan uji `npx prisma db push` di database lokal.
3. Mulai Fase 1, jalankan script uji beban Fase 0 dengan *mock* untuk 10, 30, dan 100 chat, lalu periksa kriteria di §12 bagian **Beban** serta kriteria selesai fase di §13.

### 16.4 Laporan akhir
Laporan akhir (di deskripsi PR) memuat:
- daftar file yang diubah dan ringkasan per komponen;
- hasil semua perintah verifikasi apa adanya, termasuk yang gagal;
- hasil uji beban (bila berlaku), termasuk p50/p95 waktu tunggu;
- penyimpangan dari rancangan beserta alasannya;
- pembaruan baris §16.1.
