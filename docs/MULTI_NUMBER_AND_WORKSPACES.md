# Multi-Nomor WhatsApp & Workspace Support / Outreach

> Status: **keputusan desain disepakati (14 Des 2026). Fase 1 dan 2 diimplementasikan (lihat bagian 5 dan 6); fase 3 (AI Outreach) belum.** Prototipe tampilan dibuat lebih dulu sebelum coding: [prototipe/multi-nomor-workspace.html](./prototipe/multi-nomor-workspace.html) (buka langsung di browser).

## 1. Latar Belakang

Saat ini aplikasi memakai **satu sesi WAHA** (`default`), sehingga chat support merchant, broadcast merchant, dan broadcast Outreach keluar-masuk lewat nomor yang sama. Tujuan fitur ini: **satu nomor hanya untuk satu fungsi**, dan tim Support terpisah dari tim Outreach.

WAHA di VPS sudah versi `2026.10.1` (tier CORE). Sejak `2026.6.1` fitur multi-sesi gratis di image `devlikeapro/waha`, jadi semua nomor berjalan sebagai sesi terpisah di container `waha-marketing-engine` yang sama. Tidak perlu container tambahan.

## 2. Keputusan

### Arsitektur
1. **Satu aplikasi, satu database, satu container WAHA, dua workspace**: **Support** dan **Outreach**. Tidak dipecah menjadi dua aplikasi, karena alur Outreach → Merchant (kontak, riwayat chat, catatan) harus tetap di satu database.
2. Data bersama: kontak (Merchant/Outreach/Belum dikenal), template (bisa ditandai per workspace), log, pengguna.
3. Isi per workspace:
   - **Support**: Inbox, Broadcast Merchant, Database Merchant, Tiket Eskalasi, AI CS (persona yang sekarang).
   - **Outreach**: Inbox, Broadcast Outreach, Database Outreach, dashboard funnel, AI Outreach.

### Nomor WhatsApp
4. Halaman **Pengaturan → Nomor WhatsApp**, mirip tabel Sessions di dashboard WAHA: nama, workspace, akun tertaut (`me`), status, kuota kirim WhatsApp, aksi start/restart/stop/logout. "+ Tambah Nomor" lewat scan QR atau kode pairing.
5. **Satu nomor hanya milik satu workspace**; aturan ini dijaga di server.
6. **Hanya Admin** yang boleh menambah, menghapus, atau mengubah workspace sebuah nomor.

### Pengguna & akses
7. **Tim Support dan tim Outreach adalah orang yang berbeda.** Operator di-assign ke satu workspace dan hanya melihat workspace itu.
8. **Admin bisa berpindah workspace** (switcher di sidebar).

### Broadcast
9. **Broadcast merchant memilih nomor aktif**, tetapi pilihannya hanya nomor milik workspace Support, supaya balasan merchant tetap masuk Inbox Support.
10. **Nomor Outreach: 3–5 nomor** (jumlah pasti belum ditentukan). Broadcast Outreach dibagi **bergiliran** ke semua nomor Outreach aktif. **Batas harian: 25 kontak per hari untuk seluruh workspace Outreach** (semua nomor digabung; diputuskan 14 Des 2026, bisa diubah Admin di Pengaturan › Guardrail).
11. **Satu calon seller tetap di satu nomor**: nomor pertama yang menghubungi seorang calon seller dipakai untuk semua follow-up berikutnya.
12. Nomor yang terkena batas WhatsApp (*reachout timelock* error 463 / *message capping* error 475) **dijeda otomatis**; sisa antreannya dialihkan ke nomor Outreach lain. Nomor tidak di-restart atau di-pair ulang.

### AI
13. **AI boleh menangani balasan di nomor Outreach**, dengan **persona, basis pengetahuan (dictionary), dan target sendiri**: mengantar calon seller sampai mendaftar, lalu menyerahkan ke operator saat sangat tertarik. Aturan mutlak AGENTS.md tetap berlaku (domain Lapaq saja, rahasia penyedia internal, nol janji keuangan, kontak Outreach tidak pernah `VERIFIED_OWNER`).

### Kasus khusus
14. Merchant chat ke nomor Outreach (atau calon seller ke nomor Support): chat tetap di workspace milik nomor itu, dengan penanda tipe kontak dan saran mengarahkan ke nomor yang benar. Tidak dipindah otomatis.
15. Calon seller yang mendaftar dijadikan Merchant; riwayat chatnya tetap di Inbox Outreach, support berikutnya lewat nomor Support.
16. Migrasi: semua chat lama dimasukkan ke nomor yang sekarang tersambung, sebagai nomor workspace Support.

### Fitur WAHA yang ikut diadopsi
17. Pindah dari endpoint sesi deprecated (`POST /api/sessions/start|stop|logout`) ke endpoint granular (`POST /api/sessions`, `/api/sessions/{name}/start|stop|restart|logout`).
18. Info akun tertaut (`me`), metadata sesi (mis. `workspace`), deteksi timelock/capping (`GET /api/sessions/{name}/timelock|capping`), HMAC + retry webhook, login kode pairing, filter event `ignore` (status/grup/channel/broadcast), nama perangkat (`config.client.deviceName`). Proxy per sesi bersifat opsional.

## 3. Tahapan

1. **Fondasi multi-nomor**: halaman Nomor WhatsApp, endpoint sesi baru, `me`, deteksi batas kirim, HMAC webhook, kolom nomor di Chat/Message + migrasi data lama. Belum ada perubahan alur bagi operator.
2. **Workspace Outreach**: switcher & akses per workspace, Inbox per workspace, broadcast bergiliran dengan nomor tetap per calon seller, dashboard funnel.
3. **AI Outreach**: persona, basis pengetahuan, dan target khusus Outreach.

### Chat grup
19. **Chat grup tidak dipakai** (diputuskan 14 Des 2026): sesi WAHA mengabaikan event grup dan webhook membuang pesan grup.

### Panduan operator
20. Workspace Outreach punya menu **Panduan Reachout** berisi skrip dan aturan reachout aman dari tim. Panduan ini pegangan tertulis operator, bukan aturan yang dikunci sistem.

## 4. Pertanyaan Terbuka

- Jumlah pasti nomor Outreach.
- Isi basis pengetahuan Outreach (FAQ pendaftaran, keunggulan Lapaq, jawaban keberatan umum).
- Dashboard funnel Outreach: usulan bentuk ada di layar 5 prototipe (tahapan Baru → Dihubungi → Membalas → Tertarik → Jadi Merchant, tabel per campaign/nomor/operator, daftar perlu ditindaklanjuti). Belum final. Hampir semua angkanya bisa dihitung dari data yang sudah ada: balasan dari pesan masuk setelah broadcast terkirim, konversi dari tanggal kontak dijadikan merchant, campaign asal dari daftar penerima broadcast. Yang belum ada hanya nomor WhatsApp asal, dan itu ikut tercatat saat multi-nomor dibangun (setiap pesan menyimpan nomor yang dipakai). Kolom "waktu balasan pertama" di penerima broadcast opsional, untuk mempercepat hitungan.

## 5. Catatan Implementasi Fase 1

- **Identitas chat per nomor**: chat di nomor utama tetap ber-id JID (data lama tidak diubah); chat di nomor lain ber-id `<sesi>|<JID>` (`src/lib/chat-key.ts`). Kolom `Chat.session` menyimpan nomornya. Klien WAHA membaca sesi tujuan dari id chat, sehingga balasan selalu keluar lewat nomor yang menerima chat.
- **Tabel `WhatsappNumber`**: satu baris per sesi WAHA (nama, workspace, akun tertaut, status timelock/capping terakhir). Sesi utama tercatat otomatis sebagai "CS Utama" (Support) lewat `scripts/backfill-whatsapp-numbers.mjs`.
- **Pengaturan › Nomor WhatsApp** (khusus Admin, API di `/api/admin/whatsapp-numbers`): tambah nomor (scan QR / kode pairing), start/restart/stop/logout, ubah nama & workspace, hapus, cek batas kirim, samakan konfigurasi sesi.
- **Batas kirim WhatsApp**: status timelock (463) dan capping (475) dibaca dari event `session.status`, dari `/me` saat halaman dibuka, dan dari tombol cek manual. Fase 1 hanya menampilkan; jeda & pengalihan antrean otomatis masuk fase 2 bersama rolling broadcast.
- **Webhook**: tetap lewat webhook global container WAHA (sesi baru tidak diberi webhook sendiri agar event tidak ganda). HMAC-SHA512 + retry diatur di env container; aplikasi memverifikasi bila `WAHA_WEBHOOK_HMAC_KEY` diisi.
- **Batasan sementara (sampai fase 2/3)**: AI CS hanya memproses chat di nomor workspace Support; chat di nomor lain dibuat dalam mode ditangani operator dan mode AI-nya tidak bisa dinyalakan. Broadcast, chat baru dari Inbox, cek nomor, dan sinkron kontak masih lewat nomor utama, sehingga nomor utama dikunci di workspace Support. Inbox masih satu untuk semua nomor, dengan penanda "via <nama nomor>".

## 6. Catatan Implementasi Fase 2

- **Workspace pengguna**: kolom `User.workspace` (Support/Outreach) untuk operator, diatur Admin di Manajemen Tim. Operator lama otomatis Support. Admin memilih workspace lewat switcher di sidebar (cookie `lapaq_workspace`); membuka halaman khusus workspace lain otomatis memindahkan Admin ke sana. Middleware menolak operator membuka halaman workspace lain.
- **Menu per workspace**: Support = Inbox, Tiket Eskalasi, Database Merchant, Broadcast Merchant, Template. Outreach = Inbox Outreach, Database Outreach, Broadcast Outreach, Funnel Outreach, Template, Panduan Reachout. Menu Admin dan bantuan sama di keduanya.
- **Inbox per workspace**: daftar chat, pesan, ubah status/mode, dan hapus chat hanya untuk chat dari nomor milik workspace itu (Admin boleh membuka chat mana pun lewat tautan). Chat Baru di Outreach memilih nomor Outreach otomatis: nomor lama bila kontak pernah dihubungi, selain itu nomor yang paling sedikit mengirim hari ini.
- **Broadcast**: jenis broadcast mengikuti workspace. Broadcast merchant memilih nomor pengirim Support (`BroadcastCampaign.session`). Broadcast Outreach dibagi bergiliran per penerima; error 463/475 menandai nomor itu dijeda (status dibaca ulang dari WAHA) lalu penerima dialihkan ke nomor lain, sedangkan calon seller yang terikat ke nomor yang dijeda ditunda. Campaign dijeda otomatis dengan alasan tertulis (`statusNote`) saat batas 25/hari tercapai, semua nomor dijeda, atau belum ada nomor Outreach. Follow-up AI dimatikan untuk broadcast Outreach sampai fase 3.
- **Funnel Outreach** (`/funnel`): Total Prospek → Dihubungi → Membalas → Tertarik → Jadi Merchant, rekap per campaign dan per nomor, dan daftar calon seller yang balasannya belum dijawab.
- **Nomor dihapus** kini diarsipkan (`archivedAt`), bukan dihapus dari database, supaya chat lamanya tetap muncul di workspace-nya.
- **Belum termasuk**: template per workspace (template masih bersama), AI Outreach (fase 3).
