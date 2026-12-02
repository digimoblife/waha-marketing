# Laporan audit QA WAHA Marketing

**Tanggal pengujian** 28 November 2026 (WIB)  
**Versi yang diuji** commit `9a015ed` pada branch `main`  
**Keputusan rilis** Tahan penggunaan di produksi. Enam skenario gangguan gagal dan tiga temuan keamanan memerlukan perbaikan.

## Lingkungan dan cakupan

Pengujian dijalankan pada salinan lokal dengan Node.js 24.14.0, database PostgreSQL 16 + pgvector yang terisolasi, dan akun serta nomor WhatsApp sintetis. Smoke test menjalankan server Next.js dari hasil build produksi dengan WAHA tiruan. Simulasi gangguan menggunakan respons WAHA dan Gemini yang terkontrol agar kegagalan serta urutan kejadian dapat diuji ulang.

Verifikasi dengan nomor WhatsApp staging, Gemini live, dan konektor Lapaq live masih tertunda. Pemeriksaan halaman mencakup pemuatan HTML dan respons HTTP. Audit ini tidak mengubah kode aplikasi.

## Ringkasan hasil

| Pemeriksaan | Hasil | Cakupan |
| --- | --- | --- |
| Tes otomatis bawaan | **41 lulus, 0 gagal** | Unit dan integrasi, deduplikasi pesan, jadwal bot WIB, penggabungan pesan, tiga skenario CS, dan 15 skenario pengamanan bawaan. |
| Benchmark pencarian pengetahuan | **40/40** | Materi yang diharapkan ditemukan untuk semua pertanyaan seller pada fixture. Penilaian ini mengukur hasil pencarian basis pengetahuan. |
| Smoke test server produksi lokal | **11 lulus, 0 gagal** | Login Admin dan Operator, penolakan kata sandi salah, pembatasan peran, pemuatan sembilan halaman, status sesi WAHA tiruan, pesan masuk saat bot `OFF`, deduplikasi, balasan operator dan ACK, unggah gambar, serta broadcast satu penerima. |
| Simulasi gangguan tambahan | **0 lulus, 6 gagal** | Dua kasus penghentian bot, dua kasus refund, satu kegagalan pengiriman follow-up, dan satu uji eskalasi serentak. |
| TypeScript, ESLint, dan Prisma | **Lulus** | Pemeriksaan tipe, lint, dan validasi skema. |
| Build produksi | **Lulus dengan peringatan** | Kompilasi membutuhkan akses ke Google Fonts. Next.js memperingatkan penggunaan `CompressionStream` dan `DecompressionStream` oleh `jose` pada Edge Runtime. Login lulus pada smoke test. |

## Persiapan reproduksi

1. Gunakan salinan commit yang diuji dan Node.js 24.14.0. Jalankan `npm ci` dan siapkan PostgreSQL 16 dengan pgvector di lingkungan uji.
2. Arahkan `DATABASE_URL` ke database uji kosong dan `TEST_POSTGRES_BASE_URL` ke server PostgreSQL uji. Suite bawaan membuat dan menghapus database pengujian sendiri. Terapkan skema ke database untuk simulasi tambahan dengan `npm run db:push`.
3. Gunakan akun Admin dan Operator uji. Arahkan WAHA ke layanan tiruan lokal atau stub fungsi pengirimannya. Kosongkan kredensial Gemini dan konektor Lapaq live. Pasang stub orchestrator melalui `setOrchestratorModelRunnerForTest` untuk mengatur respons model. Simulasi QA-01 hingga QA-04 memanggil `processFlushedAgentTurn` dengan chat uji dan isi pesan yang ditentukan. Gunakan database uji bersih untuk pengulangan.
4. Jalankan pemeriksaan dasar berikut dengan koneksi database uji aktif. Build membutuhkan akses ke font publik yang digunakan aplikasi.

```bash
npm run lint
npx tsc --noEmit
npx prisma validate
npm test
npm run build
```

## Bug operasional yang direproduksi

### QA-01 · Bot tetap membalas setelah operator mengambil alih

**Dampak tinggi.** Seller menerima balasan AI setelah operator mengambil alih percakapan. Dua balasan pada percakapan yang sama dapat memberi arahan yang berbeda.

**Cara reproduksi**

1. Atur master switch ke `ON_ALWAYS` dan buat chat uji dengan mode `AI_ACTIVE`.
2. Proses pesan masuk dengan model tiruan. Tahan respons model setelah stub mulai berjalan.
3. Kirim balasan manual melalui `POST /api/messages` sebagai Operator uji. Pastikan respons HTTP `200` dan mode chat berubah ke `HUMAN_TAKEOVER`.
4. Lepaskan respons model. Periksa panggilan ke WAHA tiruan serta pesan dengan `isAiGenerated = true` pada chat tersebut.

**Diharapkan** · Balasan operator dikirim dan jumlah balasan AI yang dikirim setelah takeover adalah 0.  
**Diamati** · Mode chat sudah `HUMAN_TAKEOVER` dan 1 balasan AI tetap dikirim.  
**Penyebab** · Orchestrator memeriksa mode ketika giliran dimulai. Balasan hasil model dikirim tanpa pemeriksaan ulang terhadap mode chat.

[Pengiriman manual](../src/app/api/messages/route.ts#L167) · [Pengiriman hasil model](../src/lib/agent/orchestrator.ts#L795)

### QA-02 · Bot tetap mengirim jawaban setelah master switch dimatikan

**Dampak tinggi.** Admin tidak dapat menghentikan pengiriman balasan yang sedang diproses dengan mengubah saklar ke `OFF`.

**Cara reproduksi**

1. Aktifkan `ON_ALWAYS` untuk chat uji berstatus `AI_ACTIVE`.
2. Proses pesan masuk dan tahan respons model tiruan setelah eksekusi model dimulai.
3. Ubah master switch ke `OFF` melalui pengaturan Admin. Pastikan respons menyatakan perubahan berhasil.
4. Lepaskan respons model dan periksa kiriman WAHA tiruan serta riwayat chat.

**Diharapkan** · Jumlah balasan AI yang dikirim setelah saklar `OFF` adalah 0.  
**Diamati** · Saklar sudah `OFF` dan 1 balasan AI tetap dikirim.  
**Penyebab** · Perubahan saklar membatalkan antrean debounce. Giliran yang sudah berjalan melanjutkan pengiriman tanpa memeriksa ulang saklar.

[Pembatalan antrean](../src/app/api/admin/agent/settings/route.ts#L73) · [Pengiriman hasil model](../src/lib/agent/orchestrator.ts#L795)

### QA-03 · Permintaan refund hilang dari antrean saat Gemini gagal

**Dampak tinggi.** Admin tidak menerima tiket untuk pengajuan refund ketika layanan model gagal.

**Cara reproduksi**

1. Aktifkan `ON_ALWAYS` dan siapkan chat uji tanpa tiket terbuka.
2. Atur model tiruan agar melempar error yang merepresentasikan Gemini `503`.
3. Proses pesan “Saya salah beli paket langganan, tolong refund uang saya.”
4. Periksa jumlah `SupportIssue` berkategori `REFUND_REQUEST` untuk chat tersebut.

**Diharapkan** · Satu tiket `REFUND_REQUEST` tercatat untuk ditinjau Admin meski model gagal.  
**Diamati** · Jumlah tiket refund adalah **0**. Orchestrator mencatat error pemrosesan.  
**Penyebab** · Pembuatan tiket refund dijalankan setelah pemanggilan model. Error model menghentikan alur sebelum eskalasi.

[Urutan pemanggilan model dan eskalasi refund](../src/lib/agent/orchestrator.ts#L745)

### QA-04 · Permintaan refund memperbarui tiket teknis yang masih terbuka

**Dampak tinggi.** Permintaan finansial tersembunyi di kategori teknis dan ringkasan kendala sebelumnya dapat tertimpa.

**Cara reproduksi**

1. Buat tiket `UPLOAD_SAVE_ERROR` berstatus `OPEN` untuk chat uji.
2. Dalam waktu kurang dari 10 menit, proses pesan “Saya ingin refund paket langganan Lapaq.” Gunakan model tiruan yang merespons secara normal.
3. Periksa kategori dan ringkasan tiket pada chat yang sama.

**Diharapkan** · Pengajuan refund tercatat sebagai `REFUND_REQUEST` dan tiket teknis tetap dapat ditangani secara terpisah.  
**Diamati** · Chat hanya memiliki tiket `UPLOAD_SAVE_ERROR`. Logika eskalasi memperbarui ringkasan tiket tersebut.  
**Penyebab** · Pencarian tiket terbaru mencocokkan chat, status, dan waktu. Kategori tidak ikut dicocokkan sebelum ringkasan diperbarui.

[Pencocokan tiket dan pembaruan ringkasan](../src/lib/agent/tools.ts#L273)

### QA-05 · Follow-up tercatat terkirim ketika WAHA menolak pengiriman

**Dampak tinggi.** Admin melihat status sukses meski seller belum menerima kabar penyelesaian.

**Cara reproduksi**

1. Buat tiket uji berstatus `RESOLVED` dengan solusi publik.
2. Atur stub `waha.sendText` agar mengembalikan `{ statusCode: 503 }`.
3. Jalankan `sendIssueResolvedFollowup` untuk tiket tersebut.
4. Periksa hasil fungsi, kolom `followupSentAt` pada tiket, dan catatan pesan keluar pada chat.

**Diharapkan** · Hasil menyatakan pengiriman gagal. `followupSentAt` tetap kosong dan tidak ada pesan yang tercatat terkirim.  
**Diamati** · WAHA tiruan menolak satu pengiriman. Aplikasi mengembalikan `ok: true`, mengisi `followupSentAt`, dan menyimpan satu pesan dengan `ackStatus = 1`.  
**Penyebab** · Alur pengiriman memeriksa error untuk percobaan ulang terkait kutipan pesan, lalu melanjutkan pencatatan tanpa memvalidasi hasil akhir.

[Penanganan hasil WAHA](../src/lib/agent/orchestrator.ts#L353) · [Pencatatan follow-up](../src/lib/agent/orchestrator.ts#L870)

### QA-06 · Eskalasi serentak gagal karena kode tiket berbenturan

**Dampak tinggi.** Sebagian permintaan eskalasi hilang ketika beberapa seller menghubungi CS secara bersamaan.

**Cara reproduksi**

1. Buat 12 chat uji yang berbeda tanpa tiket terbuka.
2. Panggil `create_escalation_issue` untuk semua chat secara bersamaan, misalnya dengan `Promise.allSettled` pada 12 pemanggilan tool.
3. Hitung tiket yang tersimpan dan catat kode error dari setiap pemanggilan yang gagal.

**Diharapkan** · Semua 12 chat mendapat tiket dengan kode unik.  
**Diamati** · Pada putaran ini, **2 dari 12 tiket** tersimpan. Sepuluh pemanggilan gagal dengan Prisma `P2002` pada kolom `code`. Jumlah yang berhasil dapat berubah sesuai urutan eksekusi database.  
**Penyebab** · Nomor tiket dihitung dari kode terbaru, lalu disimpan dalam operasi terpisah. Beberapa pemanggilan dapat menghitung nomor yang sama sebelum salah satunya tersimpan.

[Perhitungan kode tiket](../src/lib/agent/tools.ts#L128) · [Pembuatan tiket](../src/lib/agent/tools.ts#L306)

## Temuan keamanan dari audit kode dan konfigurasi

| ID | Temuan | Cara memverifikasi secara defensif |
| --- | --- | --- |
| SEC-01 | Bootstrap pada database tanpa pengguna membuat akun Admin dengan kata sandi bawaan dan mencantumkan kredensial tersebut dalam log. | Tinjau jalur dari endpoint login ke `ensureDefaultAdmin`. Periksa sumber kata sandi dan pesan log pada cabang ketika jumlah pengguna adalah 0. [Bootstrap Admin](../src/lib/auth.ts#L17) |
| SEC-02 | Konfigurasi Compose produksi yang diaudit tidak meneruskan `JWT_SECRET`. Modul sesi memakai kunci yang tertanam di kode ketika variabel tersebut kosong. | Cocokkan daftar variabel service `web` dengan variabel yang dibaca modul JWT. Pada verifikasi staging, periksa bahwa aplikasi menolak konfigurasi tanpa secret dan bahwa secret diteruskan lewat mekanisme deployment. [Compose produksi](../docker-compose.prod.yml#L47) · [JWT](../src/lib/auth-token.ts#L3) |
| SEC-03 | Handler webhook membaca identitas pengirim dari payload tanpa memverifikasi keaslian event WAHA. Aturan Nginx di repo meneruskan rute tersebut ke aplikasi. | Tinjau alur dari proxy ke handler dan cari pemeriksaan keaslian event sebelum identitas pengirim digunakan. Pada staging, uji event sah dari WAHA dan konfirmasi mekanisme verifikasi sumber aktif. [Webhook](../src/app/api/webhook/route.ts#L21) · [Nginx](../nginx-waha.conf#L7) |

## Kriteria lulus sebelum produksi

1. Amankan bootstrap Admin, wajibkan secret JWT yang disuplai saat deployment, dan verifikasi keaslian webhook sebelum mempercayai identitas pengirim.
2. Jalankan ulang 41 tes otomatis, 11 pemeriksaan HTTP, serta keenam simulasi gangguan. Keenam simulasi harus memenuhi hasil yang diharapkan di atas.
3. Lakukan verifikasi end-to-end dengan nomor WhatsApp staging, Gemini live, dan konektor Lapaq live. Validasi pesan dan screenshot masuk, status kiriman, handoff operator, eskalasi refund saat model gagal, serta follow-up penyelesaian tiket.
