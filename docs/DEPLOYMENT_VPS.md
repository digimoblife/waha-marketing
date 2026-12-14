# Deployment ke VPS (Docker Compose)

Panduan men-deploy `waha-marketing` ke VPS produksi. Arsitektur: **Nginx (host, TLS)** → container `web` (Next.js standalone, port `3050`, di-bind ke `127.0.0.1:8787`) + `postgres` (pgvector/pg16) + `waha` (engine WhatsApp NOWEB), semuanya dikelola `docker-compose.prod.yml`.

> Nilai rahasia (`.env`, kunci API, kata sandi DB) **tidak** disimpan di git. Jangan pernah meng-commit `.env`, `waha_sessions/`, `*.db`, atau `public/uploads/*`.

## 1. Gambaran Lingkungan Produksi

| Item | Nilai |
| --- | --- |
| SSH alias (mesin pengembang) | `vps` (didefinisikan di `~/.ssh/config`) |
| Direktori aplikasi di VPS | `/opt/waha-marketing` (clone git dari `origin`, branch `main`) |
| Domain | `waha.deployroom.my.id` |
| Compose file | `docker-compose.prod.yml` (project `waha-marketing`) |
| Container | `waha-marketing-web`, `waha-marketing-postgres`, `waha-marketing-engine` |
| Reverse proxy | Nginx host, `/etc/nginx/sites-available/waha.deployroom.my.id` (TLS via Certbot), template: `nginx-waha.conf` |
| Volume persisten | `waha_pgdata` (Postgres), `./waha_sessions` (sesi WA), `./public/uploads` (media), `./data` (bundel pengetahuan) |

## 2. Prasyarat (sekali saja, VPS baru)

1. Docker Engine + plugin Compose, Nginx, Certbot, Git.
2. DNS `A` record domain mengarah ke IP VPS.
3. Clone repo:
   ```bash
   sudo git clone https://github.com/digimoblife/waha-marketing.git /opt/waha-marketing
   cd /opt/waha-marketing
   ```
4. Buat `.env` di server dari template (`cp .env.example .env`) lalu isi nilai produksi:
   - `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`, dan `DATABASE_URL` yang konsisten (host `postgres`, bukan `localhost`).
   - `WAHA_API_KEY` (kuat, acak), `JWT_SECRET` (acak, panjang).
   - `NEXT_PUBLIC_APP_URL=https://<domain>`.
   - `GEMINI_API_KEY`; `LAPAQ_INTERNAL_API_URL` + `INTERNAL_CS_API_KEY` bersifat opsional (kosong = mode `STANDALONE`).
   - `WAHA_WEBHOOK_HMAC_KEY` (acak, panjang, mis. `openssl rand -hex 32`): WAHA menandatangani setiap webhook dan aplikasi menolak event tanpa tanda tangan yang cocok. Lihat "Mengaktifkan HMAC webhook" di bagian 8.
5. Nginx: salin `nginx-waha.conf` ke `/etc/nginx/sites-available/<domain>`, symlink ke `sites-enabled`, lalu terbitkan TLS:
   ```bash
   sudo ln -s /etc/nginx/sites-available/<domain> /etc/nginx/sites-enabled/
   sudo nginx -t && sudo systemctl reload nginx
   sudo certbot --nginx -d <domain>
   ```
6. Jalankan pertama kali (lihat bagian 3), lalu **buat skema DB + indeks vektor** (bagian 4).
7. Ganti kredensial admin bawaan (`admin` / `admin123`, dibuat otomatis saat user pertama) segera setelah login pertama lewat `/users`.

## 3. Deploy Rutin (update kode)

Dari mesin pengembang, pastikan semua perubahan sudah di-push ke `origin/main`, lalu:

```bash
ssh vps 'cd /opt/waha-marketing && git pull --ff-only origin main && docker compose -f docker-compose.prod.yml up -d --build web'
```

Penjelasan:
- `git pull --ff-only` menolak merge otomatis; bila gagal, ada perubahan lokal di server (periksa `git status`).
- Jika rilis mengubah `prisma/schema.prisma`, jalankan dulu langkah "Bila skema Prisma berubah" di bawah sebelum perintah ini.
- `up -d --build web` hanya membangun ulang & me-restart container `web`. `postgres` dan `waha` tidak disentuh, sehingga sesi WhatsApp tetap tersambung.
- Build multi-stage (`Dockerfile`) menjalankan `prisma generate` dan `next build`; butuh beberapa menit dan RAM cukup.

### Bila skema Prisma berubah

Container `web` hanya berisi hasil build *standalone*: **tidak ada Prisma CLI maupun folder `scripts/`**, jadi `docker compose exec web npx prisma db push` tidak bisa dipakai. Gunakan container sekali-pakai dari stage `builder` di `Dockerfile`, yang berisi seluruh `node_modules`, `prisma/`, dan `scripts/`. Lapisan build-nya sudah ter-cache dari build `web`, jadi cepat.

Urutan aman (jalankan di VPS, dalam `/opt/waha-marketing`, **sebelum** `up -d --build web` agar kode baru tidak naik sebelum kolomnya ada):

```bash
cd /opt/waha-marketing
git pull --ff-only origin main

# 1. Backup DB (kredensial diambil dari env container postgres)
mkdir -p ~/backups
docker exec waha-marketing-postgres sh -c 'pg_dump -U "$POSTGRES_USER" "$POSTGRES_DB"' \
  | gzip > ~/backups/waha-$(date +%F-%H%M).sql.gz

# 2. Bangun image migrator & ambil DATABASE_URL dari container web
docker build -q --target builder -t waha-marketing-migrator .
DB=$(docker exec waha-marketing-web printenv DATABASE_URL)
NET=waha-marketing_waha-marketing-net
migrate() { docker run --rm --network "$NET" -e DATABASE_URL="$DB" waha-marketing-migrator "$@"; }

# 3. Dry-run: tampilkan SQL yang akan dijalankan (tidak mengubah apa pun)
migrate npx prisma migrate diff --from-url "$DB" --to-schema-datamodel prisma/schema.prisma --script

# 4. Terapkan: prisma db push + indeks pgvector + backfill data (npm run db:push)
migrate npm run db:push

# 5. Baru bangun & restart web
docker compose -f docker-compose.prod.yml up -d --build web
```

Catatan:
- Periksa output dry-run (langkah 3). Bila ada `DROP COLUMN`/`DROP TABLE`, `prisma db push` akan **berhenti** dan meminta `--accept-data-loss`; jangan tambahkan flag itu sebelum backup diverifikasi dan perubahannya memang disengaja.
- `npm run db:push` = `prisma db push` → `scripts/setup-pgvector-indexes.mjs` → `scripts/backfill-contact-type.mjs` → `scripts/backfill-whatsapp-numbers.mjs` (mencatat sesi utama sebagai nomor "CS Utama" workspace Support). Semuanya idempoten, aman diulang ("already in sync", backfill 0 baris).
- Script backfill/data baru di `scripts/` otomatis ikut terbawa karena image migrator dibangun dari kode yang sama.
- Nama network berasal dari project compose `waha-marketing` + network `waha-marketing-net`. Bila berbeda, cek dengan `docker inspect waha-marketing-web --format '{{range $k,$v := .NetworkSettings.Networks}}{{$k}}{{end}}'`.
- Image migrator boleh dihapus setelahnya: `docker image rm waha-marketing-migrator`.

## 4. Inisialisasi Database (pertama kali)

```bash
cd /opt/waha-marketing
docker compose -f docker-compose.prod.yml up -d postgres
docker compose -f docker-compose.prod.yml up -d --build web
docker build -q --target builder -t waha-marketing-migrator .
DB=$(docker exec waha-marketing-web printenv DATABASE_URL)
docker run --rm --network waha-marketing_waha-marketing-net -e DATABASE_URL="$DB" \
  waha-marketing-migrator npm run db:push
docker compose -f docker-compose.prod.yml restart web
```

Memigrasikan data lama dari SQLite lokal (opsional): `npm run db:migrate-sqlite` dijalankan dengan `DATABASE_URL` mengarah ke Postgres VPS.

## 5. Verifikasi Setelah Deploy

```bash
ssh vps 'docker ps --filter name=waha-marketing --format "{{.Names}}  {{.Status}}"'
ssh vps 'docker logs --tail 50 waha-marketing-web'
curl -sI https://waha.deployroom.my.id/login | head -3     # harapkan HTTP 200
```

Lalu uji manual: login, buka `/inbox`, pastikan status sesi WAHA `WORKING`, kirim satu pesan uji.

## 6. Backup & Restore

Backup Postgres:

```bash
ssh vps "docker exec waha-marketing-postgres sh -c 'pg_dump -U \"\$POSTGRES_USER\" \"\$POSTGRES_DB\"'" > backup-$(date +%F).sql
```
(Kredensial dibaca dari env container `postgres`; `.env` server tidak selalu memuat `POSTGRES_USER`.)

Yang perlu ikut dibackup: dump DB, `/opt/waha-marketing/.env`, `waha_sessions/` (agar tidak perlu scan QR ulang), dan `public/uploads/`.

Restore:

```bash
cat backup-YYYY-MM-DD.sql | ssh vps 'docker exec -i waha-marketing-postgres psql -U <user> -d <db>'
```

## 7. Rollback

```bash
ssh vps 'cd /opt/waha-marketing && git log --oneline -5'
ssh vps 'cd /opt/waha-marketing && git checkout <commit-sebelumnya> && docker compose -f docker-compose.prod.yml up -d --build web'
```
Setelah stabil, kembali ke `main` dengan `git checkout main` begitu perbaikan sudah di-push. Bila rilis sempat mengubah skema DB, restore backup (bagian 6).

## 8. Operasional Harian

| Kebutuhan | Perintah (di VPS, dalam `/opt/waha-marketing`) |
| --- | --- |
| Log aplikasi | `docker logs -f waha-marketing-web` |
| Log engine WA | `docker logs -f waha-marketing-engine` |
| Restart web | `docker compose -f docker-compose.prod.yml restart web` |
| Shell Postgres | `docker exec -it waha-marketing-postgres psql -U <user> -d <db>` |
| Update bundel pengetahuan Lapaq | Generate lokal `npm run kb:extract-lapaq`, unggah via UI Admin, atau sertakan `data/lapaq-knowledge-bundle.json` pada deploy berikutnya |

### Mengaktifkan HMAC webhook (sekali)

Webhook dipasang per nomor (sesi) oleh aplikasi, lengkap dengan tanda tangan HMAC dan retry. Webhook global container WAHA (`WHATSAPP_HOOK_URL`) tidak dipakai karena WAHA tidak menandatanganinya.

```bash
cd /opt/waha-marketing
# 1. Tambahkan kunci ke .env server (sekali saja)
echo "WAHA_WEBHOOK_HMAC_KEY=$(openssl rand -hex 32)" >> .env
# 2. Recreate web agar memakai kunci baru
docker compose -f docker-compose.prod.yml up -d --build web
```

3. Di **Pengaturan › Nomor WhatsApp**, klik **Samakan konfigurasi** pada setiap nomor. Webhook sesi diperbarui dengan kunci HMAC; sesi di-restart sebentar dan tetap tertaut.

Catatan:
- Selama langkah 3 belum dilakukan, event dari sesi lama tidak bertanda tangan dan ditolak `401` (log `[Webhook] Rejected: missing X-Webhook-Hmac header`). Lakukan langkah 2 dan 3 berurutan tanpa jeda.
- Status HMAC terlihat di kartu **Keamanan Webhook** pada Pengaturan › Nomor WhatsApp.

### Setelah deploy workspace Support/Outreach (sekali)

- Semua operator lama otomatis masuk workspace **Support**. Pindahkan tim Outreach lewat kolom Workspace di **Manajemen Tim**; perubahan berlaku paling lambat ~15 detik tanpa perlu login ulang.
- Broadcast Outreach butuh minimal satu nomor workspace Outreach. Campaign Outreach yang masih berjalan saat deploy akan dijeda otomatis dengan alasan "belum ada nomor WhatsApp di workspace Outreach" sampai nomornya ditambahkan.
- Klik **Samakan konfigurasi** pada setiap nomor agar sesi lama ikut mengabaikan event grup (pesan grup juga sudah dibuang di webhook, jadi langkah ini hanya mengurangi lalu lintas).

## 9. Pemecahan Masalah

- **`web` crash-loop / 502 dari Nginx**: cek `docker logs waha-marketing-web`; penyebab umum `DATABASE_URL` salah (host harus `postgres`) atau skema belum di-push (lihat "Bila skema Prisma berubah"; error Prisma `P2022` = kolom belum ada).
- **Sesi WA offline setelah deploy** (status `FAILED`, log WAHA `Connection Failure, do not reconnect`): coba **Restart** nomor itu di Pengaturan › Nomor WhatsApp. Untuk mencegahnya, pastikan `waha` tidak ikut di-recreate (gunakan `up -d --build web`, bukan tanpa nama service) dan `./waha_sessions` terpasang. Bila tetap offline, scan ulang QR di `/settings`.
- **Webhook pesan tidak masuk**: container `web` harus sehat dan setiap sesi punya webhook ke `http://web:3050/api/webhook` (klik **Samakan konfigurasi** di Pengaturan › Nomor WhatsApp untuk memasangnya ulang). Bila log web berisi `[Webhook] Rejected: HMAC mismatch` atau `missing X-Webhook-Hmac header`, konfigurasi sesi belum diperbarui setelah `WAHA_WEBHOOK_HMAC_KEY` diisi atau diganti: klik **Samakan konfigurasi** lagi.
- **Media tidak tampil**: periksa `NEXT_PUBLIC_APP_URL` (harus domain https produksi) dan izin tulis `public/uploads` (user container `nextjs`, uid 1001).
- **Build kehabisan memori**: tambahkan swap atau bangun saat trafik sepi.

## 10. Checklist Keamanan

- `.env` di server berizin `600`, tidak ada di git.
- Port `8787` hanya di-bind ke `127.0.0.1`; akses publik hanya lewat Nginx + HTTPS.
- Kata sandi admin bawaan sudah diganti; `JWT_SECRET`, `WAHA_API_KEY`, dan `WAHA_WEBHOOK_HMAC_KEY` unik dan kuat (bukan nilai contoh di `.env.example`).
- Nilai default di `docker-compose.prod.yml` (mis. `waha_secret_2026`) hanya fallback pengembangan; **selalu** override lewat `.env` server.
- Rahasia penyedia infrastruktur internal Lapaq tidak boleh muncul di output publik (lihat `docs/SECURITY_AND_GUARDRAILS.md`).
