# Multi-Nomor WhatsApp & Workspace Support / Outreach

> Status: **keputusan desain disepakati (14 Des 2026), belum diimplementasikan.** Prototipe tampilan dibuat lebih dulu sebelum coding: [prototipe/multi-nomor-workspace.html](./prototipe/multi-nomor-workspace.html) (buka langsung di browser).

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
10. **Nomor Outreach: 3–5 nomor** (jumlah pasti belum ditentukan). Broadcast Outreach dibagi **bergiliran** ke semua nomor Outreach aktif, dengan batas kirim per nomor per hari.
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

## 4. Pertanyaan Terbuka

- Jumlah pasti nomor Outreach dan batas kirim harian per nomor.
- Isi basis pengetahuan Outreach (FAQ pendaftaran, keunggulan Lapaq, jawaban keberatan umum).
- Dashboard funnel Outreach: usulan bentuk ada di layar 5 prototipe (tahapan Baru → Dihubungi → Membalas → Tertarik → Jadi Merchant, tabel per campaign/nomor/operator, daftar perlu ditindaklanjuti). Belum final. Hampir semua angkanya bisa dihitung dari data yang sudah ada: balasan dari pesan masuk setelah broadcast terkirim, konversi dari tanggal kontak dijadikan merchant, campaign asal dari daftar penerima broadcast. Yang belum ada hanya nomor WhatsApp asal, dan itu ikut tercatat saat multi-nomor dibangun (setiap pesan menyimpan nomor yang dipakai). Kolom "waktu balasan pertama" di penerima broadcast opsional, untuk mempercepat hitungan.
