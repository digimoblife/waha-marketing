# Rencana Pembuatan Menu **Panduan & Dokumentasi** (`/panduan`)

Dokumen ini merancang satu menu baru di sidebar dashboard WAHA Marketing bernama **Panduan & Dokumentasi** (`/panduan`) yang memuat **3 dokumen lengkap** dengan penyajian interaktif, visual, dan ramah pembaca seperti gaya tutorial di `bantuan.lapaq.id` (bukan tembok teks panjang yang membosankan).

---

## 1. Pengalaman Membaca (UX Bergaya Tutorial Interaktif)

Agar nyaman dibaca oleh Admin maupun Operator baru tanpa terasa berat:

- **1 Menu Sidebar + Pintasan `Cmd+K`**:
  - Ditambahkan di sidebar `WorkspaceShell` (`Panduan` dengan ikon `BookOpen`, bisa diakses Admin & Operator) dan terdaftar di `CommandPalette`.
- **3 Tab Buku Utama + Pencarian Instan**:
  - Pengguna dapat berpindah cepat antar 3 dokumen di bagian atas, atau mengetik kata kunci di kotak pencarian (misalnya `"pgvector"`, `"AI OFF"`, `"Zero-Secret"`, `"Broadcast"`, `"CaseMemory"`) untuk langsung menyaring topik yang dicari.
- **Komponen Visual & Interaktif (Anti-Bosan)**:
  1. **Tutorial Langkah demi Langkah (*Interactive Stepper*)**: Panduan yang panjang disajikan per langkah dengan tombol **Langkah Sebelumnya / Lanjut** + indikator progres, seperti alur demo di `bantuan.lapaq.id`.
  2. **Simulasi Gelembung Chat WhatsApp Nyata**: Menampilkan contoh percakapan riil antara Seller, Rani (AI), dan Admin (misalnya *Kasus Seller Pasif 0 Produk*, *Panduan Step-by-Step + Screenshot*, *Eskalasi -> CaseMemory*, serta *Auto-Takeover*).
  3. **Diagram Alur Visual Ringkas**: Visualisasi alur kerja pesan masuk -> *Debouncer* 5 detik -> Otak & Tools AI -> Filter Keamanan -> Kirim ke WhatsApp.
  4. **Kartu Tips, Peringatan & Contoh Nyata** + **Tombol Pintasan Langsung** (misalnya *"Buka Pengaturan ->"*, *"Buka Broadcast ->"*, *"Buka Tiket Eskalasi ->"*) agar pembaca bisa langsung mempraktikkannya.
  5. **Daftar Isi (*On-Page TOC*)** di sisi kanan/atas agar pembaca bisa melompat langsung ke bab tertentu.

---

## 2. Rincian Isi 3 Dokumen

### Dokumen 1: Mengenal Agentic CS Lapaq (Konsep, Fitur & Otak Memori)
Merangkum seluruh konsep inti termasuk semua topik yang baru kita bahas:
1. **Apa Itu Agentic CS Lapaq?** — Perbedaan dengan chatbot biasa (empati dulu, 1 langkah per pesan, membaca *screenshot*, bahasa netral *mirror-only* salam, dan jeda mengetik alami).
2. **4 Lapis Memori Otak AI**:
   - `CaseMemory` (belajar lintas seller dari kasus nyata yang diselesaikan di `/issues`, aman dari manipulasi user).
   - `MerchantMemory` (ringkasan otomatis profil & riwayat per toko).
   - Memori Percakapan & `activeGuideState` (ingat 16 pesan terakhir & posisi langkah panduan).
   - `KnowledgeChunk` (`pgvector` 768 dimensi + pencarian singkatan UMKM).
3. **3 Jalur Update Pengetahuan Tanpa Rebuild VPS**:
   - **Sync Tutorial `cs.lapaq.id`**, **Upload Bundle JSON**, dan **Catatan Pengetahuan Cepat**.
   - Penjelasan jelas arti **Status Embedding `pgvector` (`0/95` vs `95/95`)** dan kapan tombol *Upload Bundle JSON* perlu dipakai.
4. **Jembatan Diagnostik Lapaq (*Zero-Secret Bridge*)**:
   - Fungsi, alasan keamanan *read-only* tanpa data sensitif, serta perbandingan mode `STANDALONE`, `SANDBOX_API`, dan `PRODUCTION_API`.
5. **Keamanan 5-Lapis & Auto-Fallback Model Gemini**:
   - Penguncian domain Lapaq, kebijakan nol janji *refund*, larangan bocor infrastruktur internal, verifikasi nomor WA pemilik toko, dan rantai *auto-fallback* saat server model sibuk.

### Dokumen 2: Fitur & Fungsi 5 Tools Agentic CS (Cara Kerja & Cara Menggunakan)
Menjelaskan seluruh 5 tool aktif pada orchestrator beserta cara kerja di balik layar, contoh skenario nyata, dan cara Admin mengelolanya:
1. **`search_lapaq_knowledge`** — Cara kerja pencarian hibrida (semantik `pgvector` + ekspansi singkatan UMKM seperti `wd`, `tf`, `norek`, `va`, `po`), dilengkapi contoh pertanyaan & cara Admin memperkaya datanya.
2. **`search_case_memory`** — Cara AI mengenali error yang pernah terjadi pada seller lain dan menawarkan solusi terverifikasi, plus contoh alur *closed-loop* dari `/issues`.
3. **`inspect_merchant_lapaq_state`** — Cara AI mengecek kesiapan toko (jumlah kategori/produk, status add-on, langganan) secara aman melalui *Zero-Secret Bridge* setelah verifikasi nomor WA.
4. **`update_step_guide`** — Cara AI memandu seller 1 langkah per pesan tanpa lupa progres ketika user membalas *"sudah kak"* atau mengirim *screenshot*.
5. **`create_escalation_issue`** — Cara AI otomatis membuat tiket `ISS-xxxx` di `/issues` saat kendala buntu atau ada permintaan *refund*, meminta izin *follow-up*, hingga Admin menandai selesai.
- **Panduan Praktik Admin**: Contoh alur lengkap *"Bagaimana Admin Melatih Otak AI dalam 3 Menit"* (Simulasi interaktif dari tiket masuk -> solusi -> masuk `CaseMemory`).

### Dokumen 3: Panduan Pengguna Lengkap Semua Fitur WAHA Marketing
Tutorial langkah demi langkah (*User Documentation*) untuk seluruh 9 menu di dashboard:
1. **Panduan Awal (*Quick Start* 5 Menit)**: Scan QR WAHA, simpan Kunci API Gemini terenkripsi, Sync `pgvector` hingga `95/95`, dan menyalakan Saklar Utama AI.
2. **Inbox & Chat (`/inbox`)**:
   - Cara Admin **memulai chat duluan ke 1 user** (`+ Chat Baru`).
   - Cara kerja **Auto-Takeover** saat Admin membalas manual & cara mengaktifkan/mematikan AI per chat (`AI: ON` / `AI: OFF`) maupun massal (`Semua AI ON/OFF`).
   - Menggunakan filter cepat, kirim gambar/dokumen/template (`/`), pengingat *follow-up*, dan panel Merchant Inspector.
3. **Tiket Eskalasi & Memori Kasus (`/issues`)**: Menangani eskalasi dari AI, mempromosikan solusi ke `CaseMemory`, dan mengirim pesan *follow-up* otomatis.
4. **Database Merchant (`/merchants`)**: Import Excel/CSV, sinkronisasi kontak WA, pengelolaan label, dan catatan merchant.
5. **Broadcast & Campaign (`/broadcast`)**:
   - **Studi Kasus Langkah demi Langkah**: Membuat campaign *follow-up* untuk seller yang sudah registrasi tetapi belum setup toko (**Tarik Merchant Pasif** + **AI Follow-Up** + **Campaign Goal**).
   - Memilih jeda aman anti-ban, menjeda/melanjutkan antrean, memantau laporan pengiriman, & ekspor CSV.
6. **Template Pesan (`/templates`)**: Membuat *shortcut* dan variabel otomatis (`{name}`, `{storeName}`, `{category}`).
7. **Overview Admin (`/overview`) & Log Aktivitas (`/logs`)**: Membaca statistik harian dan memantau log keamanan/pengiriman.
8. **Manajemen Tim (`/users`)**: Tambah Admin/Operator, perbedaan hak akses, dan aktivasi ulang akun.
9. **Pengaturan Sistem (`/settings`)**: API Key terenkripsi, pemilihan model Gemini, Guardrail Anti-Ban, SLA & Jam Kerja WIB, dan Master Label.

---

## 3. Rencana File & Arsitektur Kode

| File | Perubahan |
| :--- | :--- |
| `src/lib/docs-content.ts` | **(Baru)** Data terstruktur 3 dokumen lengkap (bab, langkah interaktif, simulasi chat, tips, pintasan menu, kata kunci pencarian). Bebas dari istilah infrastruktur internal sesuai `AGENTS.md`. |
| `src/components/docs/GuideInteractiveWidgets.tsx` | **(Baru)** Komponen visual interaktif: *Interactive Stepper* (ala `bantuan.lapaq.id`), *WhatsApp Chat Preview*, *Flow Diagram*, *Callout Box*, dan *Shortcut Button*. |
| `src/app/(workspace)/panduan/page.tsx` | **(Baru)** Halaman utama **Panduan & Dokumentasi** dengan 3 tab dokumen, pencarian instan, Daftar Isi (*TOC*), dan tampilan responsif selaras warna workspace WAHA (`#00688E` / `#F4F8FA`). |
| `src/components/WorkspaceShell.tsx` | Menambahkan item navigasi **Panduan** (`/panduan`) pada sidebar & `PAGE_TITLES`. |
| `src/components/CommandPalette.tsx` | Menambahkan pintasan `/panduan` di pencarian cepat `Cmd+K`. |

---

## 4. Verifikasi Sebelum Selesai
- Memastikan seluruh teks mematuhi aturan `AGENTS.md` (nol kebocoran nama vendor internal & nol path lokal).
- Menjalankan `npx tsc --noEmit`, `npm run lint`, dan `npm test` (serta *visual check* pada layout desktop & mobile).
