import { isContentVisible, type ContentScope, type WorkspaceId } from '@/lib/workspace-shared';

export type DocTabId = 'agentic-overview' | 'agentic-tools' | 'waha-user-guide' | 'outreach-guide';

export interface GuideStepItem {
  title: string;
  summary: string;
  detail: string;
  tip?: string;
  actionHref?: string;
  actionLabel?: string;
}

export interface ChatSimulationMessage {
  sender: 'seller' | 'ai' | 'admin' | 'system';
  label: string;
  text: string;
  time: string;
  badge?: string;
}

export interface ChatSimulation {
  title: string;
  subtitle: string;
  scenarioTag: string;
  messages: ChatSimulationMessage[];
  takeaway: string;
}

export interface CalloutBox {
  tone: 'info' | 'tip' | 'warning';
  title: string;
  body: string;
}

export interface ComparisonRow {
  label: string;
  colA: string;
  colB: string;
  note?: string;
}

export interface GuideAccordionItem {
  question: string;
  answer: string;
  example?: string;
}

export interface GuideFlowNode {
  step: string;
  title: string;
  caption: string;
}

export interface GuideSection {
  id: string;
  /** Workspace bagian ini; kosong = ikut buku. */
  workspace?: ContentScope;
  /** Hanya untuk Admin (menu Overview, Log, Tim, Pengaturan). */
  adminOnly?: boolean;
  badge: string;
  title: string;
  lead: string;
  keywords: string[];
  highlights?: Array<{ title: string; desc: string }>;
  flowNodes?: GuideFlowNode[];
  steps?: GuideStepItem[];
  simulation?: ChatSimulation;
  comparison?: {
    headers: [string, string, string];
    rows: ComparisonRow[];
  };
  callout?: CalloutBox;
  accordions?: GuideAccordionItem[];
  quickLinks?: Array<{ label: string; href: string }>;
}

export interface GuideBook {
  id: DocTabId;
  /** Workspace tempat buku ini relevan; lihat isContentVisible. */
  workspace: ContentScope;
  shortLabel: string;
  title: string;
  subtitle: string;
  audience: string;
  readTime: string;
  sections: GuideSection[];
}

export const GUIDE_BOOKS: GuideBook[] = [
  // =========================================================================
  // DOKUMEN 1: MENGENAL AGENTIC CS LAPAQ
  // =========================================================================
  {
    id: 'agentic-overview',
    workspace: 'SUPPORT',
    shortLabel: '1. Konsep Agentic CS',
    title: 'Mengenal Fitur Agentic CS Lapaq',
    subtitle:
      'Memahami cara kerja asisten AI WhatsApp Lapaq, 4 lapis memori otak, 3 jalur update pengetahuan tanpa rebuild VPS, Zero-Secret Bridge, antrean persisten, dan sistem keamanan 5-lapis.',
    audience: 'Admin & Tim Operasional',
    readTime: '6 menit baca',
    sections: [
      {
        id: 'apa-itu-agentic-cs',
        badge: 'Konsep Dasar',
        title: 'Apa Itu Agentic CS & Bedanya dengan Chatbot Biasa?',
        lead:
          'Agentic CS bukan sekadar auto-reply kaku berbasis tombol angka 1-2-3. Asisten ini dirancang bertindak layaknya staf Customer Success sungguhan (default bernama Rani) yang mampu membaca konteks, melihat screenshot layar seller, mencari solusi dari memori kasus terdahulu, dan menyerahkan ke tim teknis bila menemui jalan buntu.',
        keywords: [
          'agentic cs',
          'rani',
          'chatbot',
          'persona',
          'empati',
          'screenshot',
          'netral',
          'salam',
          'debouncer',
        ],
        highlights: [
          {
            title: 'Empati Dulu, 1 Langkah per Pesan',
            desc: 'Tidak melempar tembok teks atau tautan tutorial panjang pada balasan pertama. AI memvalidasi keluhan dulu, lalu memandu satu langkah demi satu langkah.',
          },
          {
            title: 'Bisa Membaca Screenshot Seller',
            desc: 'Jika seller bingung letak tombol atau menu, AI dapat meminta screenshot layar dan membaca posisi tab, kartu, atau pesan peringatan di gambar tersebut.',
          },
          {
            title: 'Bahasa Netral (Mirror-Only Salam)',
            desc: 'Secara default memakai bahasa Indonesia hangat & netral ("Halo Kak", "Syukurlah"). Salam keagamaan hanya dibalas apabila seller sendiri yang memulainya duluan.',
          },
          {
            title: 'Debouncer 5 Detik & Simulasi Mengetik',
            desc: 'Rentetan chat pendek yang dikirim berturut-turut dalam 5 detik digabung menjadi 1 konteks utuh, lalu dibalas dengan jeda baca & status mengetik alami.',
          },
        ],
        flowNodes: [
          {
            step: '1',
            title: 'Pesan Masuk WAHA',
            caption: 'Disimpan ke PostgreSQL & cek Saklar Utama AI',
          },
          {
            step: '2',
            title: 'Debouncer 5 Detik',
            caption: 'Gabung chat beruntun + lampiran screenshot',
          },
          {
            step: '3',
            title: 'Antrean & Slot AI',
            caption: '1 giliran/chat di antrean persisten PostgreSQL',
          },
          {
            step: '4',
            title: 'Otak Gemini & 5 Tools',
            caption: 'Cari panduan, memori kasus, atau buat tiket',
          },
          {
            step: '5',
            title: 'Guardrail & Pacer',
            caption: 'Filter keamanan 5-lapis + jeda kirim anti-spam',
          },
        ],
        simulation: {
          title: 'Contoh Percakapan Nyata: Gaya Empatik vs Gaya Robot',
          subtitle: 'Seller baru menghubungi CS karena bingung menambahkan produk pertamanya.',
          scenarioTag: 'Empati & 1 Langkah',
          messages: [
            {
              sender: 'seller',
              label: 'Toko Kopi Nusantara',
              text: 'Halo kak, saya baru daftar tapi bingung cara masukin produk',
              time: '09:12',
            },
            {
              sender: 'ai',
              label: 'Rani (Agentic CS)',
              text: 'Halo Kak, wajar banget kok kalau baru pertama kali agak bingung. Kalau boleh tahu, sekarang Kakak sedang membuka halaman apa di dashboard Lapaq? Biar Rani pandu pelan-pelan ya.',
              time: '09:12',
              badge: 'AI',
            },
            {
              sender: 'seller',
              label: 'Toko Kopi Nusantara',
              text: 'Lagi di halaman awal dashboard kak',
              time: '09:13',
            },
            {
              sender: 'ai',
              label: 'Rani (Agentic CS)',
              text: 'Siap Kak! Langkah pertama, coba klik menu *Produk* di sidebar sebelah kiri layar dulu ya. Kalau sudah terbuka, kabari Rani biar lanjut ke langkah berikutnya.',
              time: '09:13',
              badge: 'AI',
            },
          ],
          takeaway:
            'AI tidak langsung membanjiri seller dengan 8 langkah sekaligus atau membuang link bantuan mentah—seller terasa didampingi manusia.',
        },
      },
      {
        id: 'empat-lapis-memori',
        badge: 'Otak & Pembelajaran',
        title: '4 Lapis Memori Otak AI (Belajar dari Kasus Terdahulu)',
        lead:
          'Agar AI bisa mengingat percakapan sebelumnya sekaligus terus makin pintar dari kasus nyata tanpa risiko "keracunan memori" oleh user iseng, memori dipisahkan menjadi 4 lapisan di PostgreSQL 16 + pgvector.',
        keywords: [
          'memori',
          'otak',
          'casememory',
          'merchantmemory',
          'pgvector',
          'belajar',
          'kasus terdahulu',
          'activeguidestate',
        ],
        highlights: [
          {
            title: '1. CaseMemory (Memori Kasus Lintas Seller)',
            desc: 'Menyimpan gejala error & solusi terverifikasi dari tiket /issues yang Anda centang "Simpan ke Memori Kasus". Chat user biasa tidak pernah bisa menulis langsung ke tabel ini.',
          },
          {
            title: '2. MerchantMemory (Memori per Toko)',
            desc: 'Ringkasan otomatis riwayat & profil komunikasi per kontak menggunakan model ringan (Flash-Lite). Terisolasi ketat per merchant sehingga tidak pernah bocor ke toko lain.',
          },
          {
            title: '3. Memori Percakapan & Progres Langkah',
            desc: 'Membaca hingga 16 pesan terakhir, konteks campaign Broadcast, serta posisi langkah panduan (activeGuideState) agar obrolan tetap nyambung.',
          },
          {
            title: '4. KnowledgeChunk (Basis Pengetahuan Resmi)',
            desc: 'Menyimpan panduan fitur, tutorial cs.lapaq.id, aturan validasi, dan Catatan Cepat dalam indeks vektor 768 dimensi + pencarian kata kunci UMKM.',
          },
        ],
        callout: {
          tone: 'tip',
          title: 'Cara Membuat Rani Makin Pintar Setiap Minggu',
          body: 'Setiap kali tim Anda menyelesaikan kendala teknis baru di menu Tiket Eskalasi (/issues), isi kolom "Solusi Publik" lalu centang "Simpan sebagai Memori Kasus". Lain waktu ada seller lain mengalami masalah serupa, Rani otomatis menawarkan solusi tersebut tanpa perlu eskalasi ulang.',
        },
        quickLinks: [
          { label: 'Buka Tiket Eskalasi & Memori Kasus', href: '/issues' },
        ],
      },
      {
        id: 'tiga-jalur-pengetahuan',
        badge: 'Basis Pengetahuan',
        title: '3 Jalur Update Pengetahuan Tanpa Rebuild VPS & Arti Status 0/95',
        lead:
          'Anda tidak perlu deploy ulang Docker setiap kali Lapaq menambah fitur atau artikel baru. Di menu Pengaturan Sistem, tersedia 3 jalur pembaruan pengetahuan yang langsung aktif seketika.',
        keywords: [
          'sync tutorial',
          'cs.lapaq.id',
          'upload json',
          'bundle',
          'pgvector',
          '0/95',
          '95/95',
          'embedding',
          'catatan cepat',
          'quick notes',
        ],
        steps: [
          {
            title: 'Jalur 1: Sync Tutorial cs.lapaq.id',
            summary: 'Tarik artikel bantuan publik terbaru & hitung ulang vektor pgvector.',
            detail:
              'Mengambil katalog panduan resmi dari cs.lapaq.id sekaligus memproses bundel lokal bawaan server. Setiap dokumen disanitasi lalu dihitung vektor 768 dimensinya via gemini-embedding-2. Wajib diklik minimal 1x setelah Anda menyimpan Kunci API Gemini di server baru.',
            tip: 'Jika angka Status Embedding pgvector masih 0/95, artinya 95 teks sudah tersimpan di database namun belum di-embed karena Kunci API Gemini belum diisi. Simpan API Key lalu klik Sync sekali lagi agar berubah menjadi 95/95.',
            actionHref: '/settings',
            actionLabel: 'Buka Pengaturan Basis Pengetahuan',
          },
          {
            title: 'Jalur 2: Upload Bundle JSON (Update Fitur Repo Lapaq)',
            summary: 'Hot-update pengetahuan menu & validasi kode Lapaq tanpa rebuild VPS.',
            detail:
              'Saat aplikasi Lapaq merilis fitur atau menu baru, jalankan "npm run kb:extract-lapaq" di komputer lokal untuk menghasilkan file lapaq-knowledge-bundle.json yang sudah disanitasi, lalu unggah lewat tombol Upload JSON di Pengaturan. Untuk start awal tidak perlu upload manual karena bundel bawaan sudah terpasang otomatis.',
            tip: 'Server otomatis memvalidasi ulang dan menyaring istilah terlarang sebelum menyimpan file JSON unggahan Anda.',
          },
          {
            title: 'Jalur 3: Catatan Pengetahuan Cepat (Quick Notes)',
            summary: 'Tambahkan pengumuman mendadak atau info promo langsung dari browser.',
            detail:
              'Gunakan form Catatan Pengetahuan Cepat untuk info sementara seperti jadwal maintenance, promo bulan ini, atau klarifikasi kebijakan baru. Begitu disimpan, Rani langsung memakainya untuk menjawab seller.',
          },
        ],
        callout: {
          tone: 'info',
          title: 'Apa Bedanya Status Embedding 0/95 vs 95/95?',
          body: 'Saat 0/95, pencarian pengetahuan hanya memakai pencocokan kata kunci teks biasa. Begitu menjadi 95/95, pencarian hibrida (makna semantik pgvector + kata kunci) aktif penuh sehingga AI tetap menemukan panduan meski seller memakai bahasa sehari-hari atau salah ketik.',
        },
      },
      {
        id: 'zero-secret-bridge',
        badge: 'Integrasi Lapaq',
        title: 'Jembatan Diagnostik Lapaq (Zero-Secret Bridge)',
        lead:
          'Penghubung API read-only (hanya baca) antara WAHA Marketing dan aplikasi Lapaq agar Rani dapat memeriksa status kesiapan toko secara real-time sekaligus menarik daftar merchant pasif tanpa pernah menyentuh data sensitif.',
        keywords: [
          'zero-secret',
          'bridge',
          'jembatan diagnostik',
          'standalone',
          'sandbox_api',
          'production_api',
          'merchant pasif',
        ],
        comparison: {
          headers: ['Mode Bridge', 'Kapan Dipakai', 'Perilaku Sistem'],
          rows: [
            {
              label: 'STANDALONE',
              colA: 'Default aman di VPS tanpa koneksi API Lapaq',
              colB: 'AI tetap menjawab panduan, baca screenshot, eskalasi & CaseMemory penuh. Tombol Tarik Merchant Pasif membaca kontak lokal.',
            },
            {
              label: 'SANDBOX_API',
              colA: 'Pengujian lokal dengan lapaq-sandbox',
              colB: 'Memanggil endpoint /api/internal/cs/* di server lokal untuk simulasi cek kondisi toko.',
            },
            {
              label: 'PRODUCTION_API',
              colA: 'Saat endpoint /api/internal/cs/* sudah live di Lapaq',
              colB: 'Cek jumlah kategori/produk, status add-on, langganan & tarik seller 0 produk secara real-time. Otomatis fallback ke STANDALONE bila Lapaq maintenance.',
            },
          ],
        },
        callout: {
          tone: 'warning',
          title: 'Prinsip Zero-Secret (Privasi Mutlak)',
          body: 'Endpoint jembatan dilarang membaca password, NIK/KTP/NPWP, kode OTP, nomor rekening penuh, nominal saldo/omzet rupiah, ataupun data pribadi pembeli. Sebelum dipakai, server juga memverifikasi kecocokan nomor WA pengirim dengan pemilik toko terdaftar.',
        },
      },
      {
        id: 'antrean-pacer-handoff',
        badge: 'Keandalan & Skala',
        title: 'Antrean Giliran Persisten, Outbound Pacer & Non-Blocking Handoff',
        lead:
          'Ketika puluhan seller chat bersamaan, sistem menjaga stabilitas API Gemini sekaligus melindungi nomor WhatsApp dari risiko blokir spam melalui antrean PostgreSQL dan pengatur jeda kirim bersama.',
        keywords: [
          'antrean',
          'queue',
          'slot ai',
          'outbound pacer',
          'kapasitas agent',
          'perlu bantuan admin',
          'handoff',
          'non-blocking',
          'auto-fallback',
          '429',
          '503',
        ],
        highlights: [
          {
            title: 'Antrean Persisten PostgreSQL',
            desc: 'Setiap giliran AI dicatat di database (1 giliran aktif per chat), sehingga tahan restart container dan bisa memulihkan status pengiriman yang sempat terputus.',
          },
          {
            title: 'Slot Konkurensi & Auto-Fallback Model',
            desc: 'Membatasi jumlah panggilan Gemini paralel agar tidak terkena limit 429. Jika model utama sibuk (503/timeout 12 detik), sistem otomatis beralih ke model cepat cadangan.',
          },
          {
            title: 'Shared Outbound Pacer (Anti-Spam WA)',
            desc: 'Mengatur jarak pengiriman pesan otomatis (default 5 detik, dapat diatur Admin), kuota kirim otomatis per jam, dan circuit breaker untuk melindungi nomor WA.',
          },
          {
            title: 'Non-Blocking Handoff ("Perlu Bantuan Admin")',
            desc: 'Jika satu giliran gagal/timeout, chat ditandai "Perlu Bantuan Admin" di Inbox & Overview, namun AI tidak dibungkam permanen untuk pesan baru berikutnya. Saat Saklar OFF atau jam kerja (ON_OUTSIDE_HOURS), pesan masuk langsung jadi tugas operator tanpa antre AI.',
          },
        ],
        quickLinks: [
          { label: 'Pantau Panel Kapasitas Agent', href: '/overview' },
          { label: 'Atur Model & Pacer di Pengaturan', href: '/settings' },
        ],
      },
    ],
  },

  // =========================================================================
  // DOKUMEN 2: FITUR & FUNGSI 5 TOOLS AGENTIC CS
  // =========================================================================
  {
    id: 'agentic-tools',
    workspace: 'SUPPORT',
    shortLabel: '2. Tools Agentic CS',
    title: 'Fitur & Fungsi 5 Tools Agentic CS',
    subtitle:
      'Bedah tuntas 5 alat (function tools) yang dipanggil otomatis oleh otak AI saat melayani WhatsApp seller: apa fungsinya, bagaimana cara kerjanya di balik layar, contoh nyatanya, dan cara Admin mengelolanya.',
    audience: 'Admin, Tim Teknis & Operator',
    readTime: '7 menit baca',
    sections: [
      {
        id: 'ringkasan-5-tools',
        badge: 'Peta Tools',
        title: 'Ringkasan 5 Tools yang Dimiliki Agentic CS',
        lead:
          'Saat sebuah pesan masuk diproses, model Gemini tidak hanya "mengarang jawaban". Model dapat memanggil hingga 5 tools terverifikasi di server secara berantai sebelum menyusun jawaban akhir yang melewati Filter Keamanan Lapis 5.',
        keywords: [
          'tools',
          'function calling',
          'search_lapaq_knowledge',
          'search_case_memory',
          'inspect_merchant_lapaq_state',
          'update_step_guide',
          'create_escalation_issue',
        ],
        comparison: {
          headers: ['Nama Tool', 'Fungsi Utama', 'Kapan Dipanggil AI'],
          rows: [
            {
              label: 'search_lapaq_knowledge',
              colA: 'Cari panduan fitur, letak tombol UI, aturan validasi & kebijakan resmi',
              colB: 'Saat seller bertanya cara pakai fitur, aturan Dompet/QRIS, atau istilah UMKM (wd, tf, norek, va, po).',
            },
            {
              label: 'search_case_memory',
              colA: 'Cari solusi error serupa yang pernah diverifikasi tim teknis',
              colB: 'Saat seller melaporkan gejala error/aneh (misal gagal simpan produk atau upload foto ditolak).',
            },
            {
              label: 'inspect_merchant_lapaq_state',
              colA: 'Cek kesiapan toko real-time & katalog paket lewat Zero-Secret Bridge',
              colB: 'Saat seller bertanya kenapa fitur terkunci, status add-on, atau harga paket aktif (wajib nomor terverifikasi).',
            },
            {
              label: 'update_step_guide',
              colA: 'Simpan & perbarui progres panduan bertahap (1 langkah per pesan)',
              colB: 'Saat AI sedang memandu konfigurasi fitur langkah demi langkah hingga tuntas.',
            },
            {
              label: 'create_escalation_issue',
              colA: 'Buat tiket ISS-xxxx di /issues + ubah mode ke WAITING_TECH',
              colB: 'Saat kendala tetap gagal setelah dicoba, belum ada solusinya, atau ada permintaan refund/pembatalan.',
            },
          ],
        },
      },
      {
        id: 'tool-knowledge-dan-case-memory',
        badge: 'Tool 1 & 2',
        title: 'search_lapaq_knowledge & search_case_memory',
        lead:
          'Dua tool pencari pengetahuan ini bekerja berdampingan: satu memeriksa panduan resmi Lapaq, satu lagi memeriksa memori kasus nyata terdahulu.',
        keywords: [
          'search_lapaq_knowledge',
          'search_case_memory',
          'singkatan umkm',
          'wd',
          'tf',
          'norek',
          'pgvector',
          'validasi',
        ],
        highlights: [
          {
            title: 'Ekspansi Singkatan UMKM Otomatis',
            desc: 'Ketika seller menulis "cara wd saldo" atau "cek bukti tf", search_lapaq_knowledge otomatis memperluas kueri ke "penarikan saldo dompet" dan "transfer manual" agar pencarian selalu tepat sasaran.',
          },
          {
            title: 'Prioritas Solusi Terbukti di CaseMemory',
            desc: 'search_case_memory mencari maksimal 3 kasus terdahulu paling mirip dari tabel CaseMemory. Jika cocok, AI menawarkan solusi tersebut dengan bahasa hangat sebelum mengeskalasi ke tim teknis.',
          },
        ],
        simulation: {
          title: 'Contoh Kerja Tool: Seller Gagal Upload Foto Produk',
          subtitle: 'AI otomatis memanggil search_case_memory + search_lapaq_knowledge sebelum menjawab.',
          scenarioTag: 'Tool 1 + Tool 2',
          messages: [
            {
              sender: 'seller',
              label: 'Butik Melati',
              text: 'Kak kok dari tadi upload foto produk dari iPhone gagal terus ya?',
              time: '10:05',
            },
            {
              sender: 'system',
              label: 'Proses Server',
              text: 'AI memanggil search_case_memory("upload foto iphone gagal") & search_lapaq_knowledge("format ukuran foto produk") -> Ditemukan: format HEIC tidak didukung, wajib JPG/PNG/WebP maks 2 MB.',
              time: '10:05',
            },
            {
              sender: 'ai',
              label: 'Rani (Agentic CS)',
              text: 'Waduh maaf ya Kak jadi terhambat. Biasanya kalau dari iPhone format fotonya masih HEIC atau ukurannya di atas 2 MB, sedangkan Lapaq menerima JPG, PNG, atau WebP maksimal 2 MB. Boleh coba simpan/screenshot dulu jadi JPG lalu upload ulang ya Kak?',
              time: '10:05',
              badge: 'AI',
            },
          ],
          takeaway:
            'Cara Admin mengelolanya: pastikan Status Embedding pgvector 95/95 di /settings dan rajin mempromosikan solusi kasus baru di /issues.',
        },
      },
      {
        id: 'tool-inspect-merchant',
        badge: 'Tool 3',
        title: 'inspect_merchant_lapaq_state (Diagnostik Toko & Katalog)',
        lead:
          'Memungkinkan AI melihat kondisi kesiapan toko tanpa menebak-nebak, sambil tetap menegakkan verifikasi identitas nomor pengirim di server TypeScript.',
        keywords: [
          'inspect_merchant_lapaq_state',
          'verifikasi nomor',
          'verified_owner',
          'unverified_caller',
          'katalog',
          'harga paket',
        ],
        accordions: [
          {
            question: 'Bagaimana cara kerjanya saat nomor pengirim COCOK dengan pemilik toko (VERIFIED_OWNER)?',
            answer:
              'Jika Jembatan Diagnostik aktif (SANDBOX_API / PRODUCTION_API), tool ini mengambil status kesiapan toko: jumlah kategori, jumlah produk aktif/draft, status metode bayar & kurir, add-on aktif, serta status masa aktif langganan. Data sensitif (saldo, NIK, OTP, email pembeli) tidak pernah diminta maupun dikirim.',
            example:
              'Hasil ke seller: "Rani lihat di toko Kakak kategorinya masih 0, jadi tombol Tambah Produk memang masih terkunci. Yuk buat 1 kategori dulu ya Kak."',
          },
          {
            question: 'Bagaimana jika nomor pengirim BERBEDA atau belum terdaftar (UNVERIFIED_CALLER)?',
            answer:
              'Server otomatis menolak akses detail toko dan mengarahkan AI hanya membahas panduan umum atau katalog publik. Orang lain tidak bisa mengaku-ngaku sebagai owner toko orang lain lewat teks chat.',
          },
          {
            question: 'Bagaimana jika mode masih STANDALONE (belum tersambung API Lapaq)?',
            answer:
              'Tool ini tetap berjalan mulus tanpa error dengan mengembalikan data katalog resmi bawaan serta konteks kontak lokal yang tercatat di menu Merchants.',
          },
        ],
      },
      {
        id: 'tool-step-guide-dan-eskalasi',
        badge: 'Tool 4 & 5',
        title: 'update_step_guide & create_escalation_issue',
        lead:
          'Dua tool aksi ini mengatur transisi status percakapan: memandu konfigurasi bertahap hingga selesai, atau membuat tiket eskalasi ISS-xxxx ke tim teknis/Admin.',
        keywords: [
          'update_step_guide',
          'create_escalation_issue',
          'iss-',
          'waiting_tech',
          'refund',
          'follow-up',
          'eskalasi',
        ],
        steps: [
          {
            title: 'Cara Kerja update_step_guide (Panduan Bertahap)',
            summary: 'AI mencatat tutorial_slug, nomor langkah saat ini, dan total langkah ke kolom activeGuideState.',
            detail:
              'Saat seller minta dipandu (misalnya aktivasi Add-on Info Stok Menipis), AI memberi 1 langkah saja lalu memanggil update_step_guide(current_step: 1, completed: false). Ketika seller membalas "sudah kak", AI membaca state tersebut dan melanjutkan tepat ke langkah 2 hingga completed: true.',
          },
          {
            title: 'Cara Kerja create_escalation_issue (Eskalasi Otomatis)',
            summary: 'Membuat tiket bernomor urut ISS-xxxx, melampirkan screenshot terakhir, dan memarkir chat di WAITING_TECH.',
            detail:
              'Dipanggil otomatis ketika (1) kendala tetap gagal meski sudah dicoba, (2) belum ada solusi di pengetahuan/memori, atau (3) seller mengajukan refund/pembatalan (wajib tanpa janji refund). AI langsung menanyakan izin: "Apakah boleh Rani hubungi Kakak kembali lewat chat ini setelah selesai ditangani?"',
          },
          {
            title: 'Pelatihan Otak AI oleh Admin (Closed-Loop 3 Menit)',
            summary: 'Ubah tiket selesai menjadi pengetahuan permanen agar AI makin pintar.',
            detail:
              'Buka menu Tiket Eskalasi (/issues) -> klik tiket ISS-xxxx -> perbaiki kendala -> klik "Selesaikan Tiket" -> tulis "Solusi Publik" yang ramah seller -> centang "Simpan sebagai Memori Kasus" -> (opsional) kirim kabar follow-up otomatis ke WhatsApp seller.',
            actionHref: '/issues',
            actionLabel: 'Buka Halaman Tiket Eskalasi',
          },
        ],
        callout: {
          tone: 'info',
          title: 'Sinergi dengan Tiket Manual Operator di Inbox',
          body: 'Selain dibuat otomatis oleh AI lewat create_escalation_issue, operator kini juga bisa membuat tiket ISS-xxxx secara manual lewat tombol "Tiket" di header chat /inbox. Keduanya memakai urutan nomor ISS-xxxx dan sanitasi teks yang sama.',
        },
      },
    ],
  },

  // =========================================================================
  // DOKUMEN 3: USER DOCUMENTATION SEMUA FITUR WAHA MARKETING
  // =========================================================================
  {
    id: 'waha-user-guide',
    workspace: 'ALL',
    shortLabel: '3. Panduan Pengguna WAHA',
    title: 'Panduan Pengguna Lengkap Semua Fitur WAHA Marketing',
    subtitle:
      'Buku manual praktis penggunaan seluruh 9 menu di dashboard WAHA Marketing: mulai dari setup awal 5 menit, chat 1-on-1, campaign follow-up merchant pasif, tombol Tiket manual, hingga memantau Panel Kapasitas Agent.',
    audience: 'Semua Pengguna (Admin & Operator)',
    readTime: '10 menit baca',
    sections: [
      {
        id: 'quick-start-5-menit',
        workspace: 'SUPPORT',
        badge: 'Mulai Cepat',
        title: 'Panduan Setup Awal 5 Menit (Quick Start)',
        lead:
          'Ikuti 4 langkah berurutan ini saat pertama kali menjalankan WAHA Marketing di server production agar WhatsApp dan Agentic CS aktif sempurna.',
        keywords: [
          'quick start',
          'mulai cepat',
          'scan qr',
          'gemini api key',
          'sync',
          'saklar utama',
        ],
        steps: [
          {
            title: '1. Sambungkan Nomor WhatsApp (Scan QR)',
            summary: 'Klik indikator status WAHA di pojok kiri bawah sidebar untuk membuka modal QR.',
            detail:
              'Jika status masih SCAN_QR_CODE atau STOPPED, klik mulai sesi lalu pindai kode QR dari menu Perangkat Tertaut di aplikasi WhatsApp HP Anda. Setelah tersambung (WORKING), nama & nomor WA aktif akan tampil otomatis di sidebar.',
          },
          {
            title: '2. Simpan Kunci API Google Gemini',
            summary: 'Masuk ke Pengaturan Sistem -> kartu paling atas -> masukkan API Key.',
            detail:
              'Kunci API dienkripsi AES-256-GCM di server dan tidak pernah dikirim balik ke browser. Klik "Simpan Kunci" lalu klik "Tes Koneksi Gemini" untuk memastikan kunci valid.',
            actionHref: '/settings',
            actionLabel: 'Buka Pengaturan Sistem',
          },
          {
            title: '3. Sinkronkan Basis Pengetahuan hingga 95/95',
            summary: 'Klik "Sync Tutorial cs.lapaq.id" agar seluruh dokumen terindeks di pgvector.',
            detail:
              'Bundel kode Lapaq sudah terpasang otomatis (tidak perlu Upload JSON untuk start awal). Cukup klik Sync satu kali setelah API Key tersimpan sampai Status Embedding pgvector menunjukkan angka penuh (misalnya 95 / 95).',
          },
          {
            title: '4. Nyalakan Saklar Utama AI & Pilih Mode Chat',
            summary: 'Pilih ON Penuh (24 Jam) atau ON di Luar Jam Kerja WIB.',
            detail:
              'Anda bisa menyalakan Saklar Utama langsung dari ikon Bot di sidebar atau di Pengaturan. Tentukan juga apakah chat baru otomatis AI: ON atau default AI: OFF (sehingga Anda memilih sendiri chat mana yang memakai AI di Inbox).',
            actionHref: '/inbox',
            actionLabel: 'Buka Inbox & Chat',
          },
        ],
      },
      {
        id: 'panduan-inbox',
        workspace: 'SUPPORT',
        badge: 'Menu 1 • /inbox',
        title: 'Inbox & Chat: Chat Duluan, Kontrol AI, Auto-Takeover & Tombol Tiket',
        lead:
          'Pusat kendali seluruh percakapan WhatsApp masuk dan keluar dengan kontrol penuh kapan AI membantu dan kapan manusia mengambil alih.',
        keywords: [
          'inbox',
          'chat baru',
          'outreach',
          'tipe kontak',
          'ai on',
          'ai off',
          'auto-takeover',
          'human takeover',
          'tiket manual',
          'perlu bantuan admin',
          'template',
          'office',
        ],
        steps: [
          {
            title: 'Cara Admin Memulai Chat Duluan ke 1 User',
            summary: 'Klik tombol biru "+ Chat Baru", pilih Merchant atau Outreach, lalu cari kontaknya.',
            detail:
              'Pilih database tujuan (Merchant untuk pemilik toko, Outreach untuk calon seller), lalu ketik minimal 3 huruf nama atau nomor (08xx/628xx). Klik kontak di daftar hasil untuk membuka ruang chat; data kontak tidak diubah. Nomor yang belum ada ditambahkan dulu lewat Database Merchant atau Database Outreach. Begitu Anda mengirim pesan manual pertama, chat otomatis berstatus AI: OFF agar bot tidak memotong. Jika ingin Rani melanjutkan setelah user membalas nanti, klik tombol "AI: OFF" di header chat untuk mengubahnya jadi "AI: ON".',
            actionHref: '/inbox',
            actionLabel: 'Buka Inbox',
          },
          {
            title: 'Kontrol AI per Chat & Massal (Semua AI ON / OFF)',
            summary: 'Pilih secara fleksibel chat mana saja yang boleh dibalas AI.',
            detail:
              'Di daftar kiri tersedia tombol AI ON / AI OFF di setiap baris, filter cepat "AI: ON" / "AI: OFF", serta tombol massal "Semua AI ON" / "Semua AI OFF". Saat operator membalas manual di chat mana pun, Auto-Takeover langsung mematikan AI di chat itu.',
          },
          {
            title: 'Membuat Tiket Eskalasi Manual via Tombol "Tiket"',
            summary: 'Fitur baru di header chat untuk mencatat kendala ke tim teknis dalam 1 klik.',
            detail:
              'Klik tombol "Tiket" di header chat -> pilih kategori (Kendala Teknis, Gagal Simpan/Upload, Pembayaran & Dompet, Permintaan Refund, atau Lainnya), isi judul, ringkasan gejala, dan langkah yang sudah dicoba. Anda juga dapat mencentang lampiran otomatis hingga 3 screenshot terakhir seller dalam 24 jam. Status chat ditandai FOLLOW_UP tanpa mengubah mode AI chat.',
            tip: 'Saat tiket manual diselesaikan di /issues, chat yang dipegang operator tetap manual (tidak tiba-tiba berpindah ke AI).',
          },
          {
            title: 'Menangani Lencana "Perlu Bantuan Admin"',
            summary: 'Peringatan non-blocking ketika satu giliran AI mengalami kendala.',
            detail:
              'Jika muncul label seperti "Agent gagal menyiapkan balasan", "Batas waktu tunggu terlewati", atau "Pengiriman belum terkonfirmasi", buka chat tersebut untuk memeriksa riwayat dan membalas bila perlu. Lencana ini tidak membungkam AI untuk pesan baru berikutnya.',
          },
          {
            title: 'Kirim Media, Dokumen Office, Template (/) & Pengingat',
            summary: 'Mendukung gambar, video, PDF, DOCX/XLSX/PPTX, serta pintasan template.',
            detail:
              'Ketik "/" di kotak pesan untuk memanggil Template Pesan cepat, klik ikon klip untuk mengunggah media/dokumen Office, atau buka panel kanan (Info / Merchant Inspector) untuk menambah catatan internal, label, dan pengingat follow-up.',
          },
        ],
      },
      {
        id: 'panduan-broadcast-pasif',
        workspace: 'SUPPORT',
        badge: 'Menu 2 • /broadcast',
        title: 'Broadcast & Campaign: Follow-Up Seller yang Belum Setup Toko',
        lead:
          'Jalankan sapaan massal yang aman dari blokir WA sekaligus langsung disambung oleh Rani (AI) ketika merchant membalas.',
        keywords: [
          'broadcast',
          'campaign',
          'merchant pasif',
          'belum setup toko',
          'ai follow-up',
          'campaign goal',
          'anti-ban',
          'csv',
        ],
        steps: [
          {
            title: '1. Tarik atau Pilih Target Merchant Pasif',
            summary: 'Gunakan tombol "Tarik Merchant Pasif" atau pilih dari daftar kontak/manual.',
            detail:
              'Di bagian atas halaman Broadcast terdapat kotak biru "Awareness Merchant Pasif Lapaq (Belum Setup / 0 Produk)". Klik "Tarik Merchant Pasif" untuk memuat otomatis seller yang belum aktif (dari API Lapaq bila tersambung, atau kontak lokal bila STANDALONE). Anda juga bisa menyaring kategori atau menambah nomor manual.',
            actionHref: '/broadcast',
            actionLabel: 'Buka Broadcast & Campaign',
          },
          {
            title: '2. Tulis Pesan Personal & Aktifkan AI Follow-Up',
            summary: 'Gunakan variabel {name} / {storeName} dan isi Campaign Goal.',
            detail:
              'Centang opsi "Aktifkan AI Follow-Up" dan isi Tujuan Campaign, misalnya: "Membantu seller baru yang sudah registrasi tapi belum setup toko/produk pertama secara ramah dan bertahap." Pilih jeda acak aman (10–20 detik atau 20–40 detik), lalu klik mulai.',
          },
          {
            title: '3. Biarkan Rani Menyambut Balasan & Pantau Laporan',
            summary: 'Chat penerima otomatis AI_ACTIVE lengkap dengan konteks campaign.',
            detail:
              'Saat seller membalas pesan broadcast Anda, Rani langsung paham bahwa dirinya yang menyapa duluan dan segera mendampingi seller setup produk. Anda bisa Pause/Resume/Cancel antrean kapan saja serta mengunduh laporan pengiriman dalam format CSV.',
          },
        ],
        simulation: {
          title: 'Simulasi Alur Broadcast -> Balasan Otomatis Rani',
          subtitle: 'Campaign follow-up seller yang sudah registrasi namun masih 0 produk.',
          scenarioTag: 'Broadcast + AI Follow-Up',
          messages: [
            {
              sender: 'admin',
              label: 'Broadcast Campaign',
              text: 'Halo Kak Budi, dengan Rani dari Lapaq. Lihat toko Warung Kopi Mantap baru saja terdaftar, apakah ada kendala saat mulai setup toko atau tambah produk pertama?',
              time: '13:00',
              badge: 'Campaign',
            },
            {
              sender: 'seller',
              label: 'Warung Kopi Mantap',
              text: 'Iya kak, saya kemarin bingung pas mau bikin kategori produknya',
              time: '13:08',
            },
            {
              sender: 'ai',
              label: 'Rani (Agentic CS)',
              text: 'Siap Kak Budi, tidak apa-apa kok! Yuk Rani pandu pelan-pelan ya. Sekarang Kakak sudah login di dashboard Lapaq lewat HP atau laptop?',
              time: '13:08',
              badge: 'AI',
            },
          ],
          takeaway:
            'Tim Anda cukup menyiapkan 1 campaign—balasan awal dari puluhan merchant langsung ditangani hangat oleh AI sesuai tujuan campaign.',
        },
      },
      {
        id: 'panduan-issues-merchants-templates',
        workspace: 'SUPPORT',
        badge: 'Menu 2–5 • /issues, /merchants, /templates',
        title: 'Tiket Eskalasi, Database Merchant & Template Pesan',
        lead:
          'Tiga menu pendukung operasional harian untuk mengelola eskalasi teknis, merapikan data kontak seller, dan mempercepat balasan manual tim.',
        keywords: [
          'issues',
          'tiket eskalasi',
          'merchants',
          'import excel',
          'csv',
          'templates',
          'shortcut',
        ],
        accordions: [
          {
            question: 'Tiket Eskalasi & Memori Kasus (/issues) — Bagaimana alur penyelesaiannya?',
            answer:
              'Semua kendala yang dieskalasi AI maupun dibuat lewat tombol "Tiket" manual di Inbox berkumpul di sini dengan kode ISS-xxxx (status OPEN, IN_PROGRESS, RESOLVED). Saat menandai RESOLVED: (1) tulis solusi publik yang aman bagi seller, (2) centang "Simpan sebagai Memori Kasus" bila kasus ini bisa terjadi pada seller lain, dan (3) kirim follow-up WA jika seller sudah memberi izin. Khusus chat yang diparkir AI (WAITING_TECH), mode chat otomatis kembali ke AI saat tiket selesai.',
            example:
              'Tips: Cek filter tab "Terbuka" setiap pagi agar tidak ada tiket refund atau bug teknis yang terlewat.',
          },
          {
            question: 'Database Merchant (/merchants) — Bagaimana cara import & sinkronisasi kontak?',
            answer:
              'Anda dapat mengunggah daftar seller massal memakai file Excel (.xlsx) atau CSV, melakukan sinkronisasi kontak langsung dari akun WhatsApp, memvalidasi nomor aktif WA, serta mengelompokkan merchant berdasarkan kategori bisnis, tahap onboarding, dan label/tags. Nomor hasil Sync WA atau yang chat duluan masuk tipe "Belum dikenal": ubah dropdown Tipe untuk menjadikannya Merchant (wajib isi Nama Toko). Calon seller dikelola tim Outreach di workspace Outreach.',
          },
          {
            question: 'Template Pesan (/templates) — Bagaimana memakai variabel otomatis?',
            answer:
              'Buat template balasan yang sering dipakai lengkap dengan shortcut (misalnya /salam atau /onboarding). Gunakan placeholder {name}, {storeName}, dan {category} agar nama kontak & nama toko terisi otomatis saat dipilih di Inbox (ketik "/") atau di Broadcast.',
          },
        ],
        quickLinks: [
          { label: 'Buka Tiket Eskalasi', href: '/issues' },
          { label: 'Buka Database Merchant', href: '/merchants' },
          { label: 'Buka Template Pesan', href: '/templates' },
        ],
      },
      {
        id: 'panduan-overview-logs-users-settings',
        adminOnly: true,
        badge: 'Menu 6–9 • Admin',
        title: 'Overview Admin (Kapasitas Agent), Log, Tim & Pengaturan Sistem',
        lead:
          'Area khusus Admin untuk memantau kesehatan antrean AI secara real-time, mengaudit aktivitas, mengatur akun operator, dan mengonfigurasi seluruh parameter sistem.',
        keywords: [
          'overview',
          'kapasitas agent',
          'slot ai',
          'p50',
          'p95',
          'logs',
          'users',
          'manajemen tim',
          'settings',
          'pengaturan',
          'sla',
          'guardrail',
        ],
        highlights: [
          {
            title: 'Panel "Kapasitas Agent" di /overview',
            desc: 'Memperbarui otomatis tiap 5 detik: Slot AI terpakai, jumlah chat sedang antre & puncak hari ini, waktu tunggu & durasi pemrosesan (p50/p95), kuota kirim otomatis per jam, metrik Gemini 24 jam (429 & fallback), serta tautan langsung ke chat yang perlu bantuan Admin.',
          },
          {
            title: 'Log Aktivitas (/logs)',
            desc: 'Mencatat riwayat pesan masuk, hasil broadcast, auto-fallback model, error sistem, hingga peringatan keamanan (SECURITY_WARNING) saat upaya prompt injection atau kebocoran data diblokir.',
          },
          {
            title: 'Manajemen Tim (/users)',
            desc: 'Menambah akun Admin atau Operator, menonaktifkan akun yang sudah tidak bertugas, serta mengaktifkan kembali akun yang sebelumnya dinonaktifkan.',
          },
          {
            title: 'Pengaturan Sistem (/settings)',
            desc: '5 tab lengkap: Agentic CS & Pengetahuan (API Key terenkripsi, model Gemini, antrean & pacer, 3 jalur KB), Guardrail Anti-Ban, SLA & Jam Kerja WIB, WAHA & Webhook, serta Master Label.',
          },
        ],
        quickLinks: [
          { label: 'Buka Overview Admin', href: '/overview' },
          { label: 'Buka Log Aktivitas', href: '/logs' },
          { label: 'Buka Manajemen Tim', href: '/users' },
          { label: 'Buka Pengaturan Sistem', href: '/settings' },
        ],
      },
    ],
  },

  // =========================================================================
  // DOKUMEN 4: PANDUAN WORKSPACE OUTREACH
  // =========================================================================
  {
    id: 'outreach-guide',
    workspace: 'OUTREACH',
    shortLabel: 'Panduan Workspace Outreach',
    title: 'Panduan Kerja Tim Outreach',
    subtitle:
      'Cara mengajak calon seller membuka toko di Lapaq: kelola Database Outreach, kirim broadcast lewat nomor Outreach dengan aman, balas calon seller di Inbox, lalu pantau hasilnya di Funnel.',
    audience: 'Tim Outreach (Admin & Operator)',
    readTime: '6 menit baca',
    sections: [
      {
        id: 'outreach-alur-kerja',
        badge: 'Mulai di sini',
        title: 'Alur Kerja Workspace Outreach',
        lead:
          'Workspace Outreach terpisah dari Support: nomor WhatsApp-nya sendiri, kontaknya sendiri, dan semua balasan ditulis operator. AI tidak membalas calon seller.',
        keywords: ['outreach', 'alur kerja', 'calon seller', 'workspace', 'nomor outreach', 'tanpa ai'],
        flowNodes: [
          { step: '1', title: 'Isi Database Outreach', caption: 'Import atau tambah calon seller' },
          { step: '2', title: 'Broadcast Outreach', caption: 'Dikirim bergiliran dari nomor Outreach' },
          { step: '3', title: 'Balas di Inbox', caption: 'Operator menjawab dengan skrip Reachout' },
          { step: '4', title: 'Catat Status', caption: 'Tertarik, Tidak Lanjut, atau Jadikan Merchant' },
          { step: '5', title: 'Pantau Funnel', caption: 'Lihat siapa yang perlu ditindaklanjuti' },
        ],
        highlights: [
          {
            title: 'Nomor khusus Outreach',
            desc: 'Pesan dikirim dari nomor-nomor Outreach yang diatur Admin, bukan dari nomor CS. Calon seller yang sama selalu dihubungi dari nomor yang sama.',
          },
          {
            title: 'Dibalas manusia, bukan AI',
            desc: 'Agentic CS tidak aktif di workspace ini. Setiap balasan calon seller ditulis operator.',
          },
          {
            title: 'Batas kontak harian',
            desc: 'Maksimal 25 kontak baru per hari untuk seluruh workspace Outreach (Admin bisa mengubahnya). Ini menjaga nomor tetap aman dari pembatasan WhatsApp.',
          },
          {
            title: 'Hanya menu Outreach',
            desc: 'Anda melihat Inbox Outreach, Database Outreach, Broadcast Outreach, Funnel, Template Pesan, dan Panduan Reachout. Chat merchant tetap di workspace Support.',
          },
        ],
      },
      {
        id: 'outreach-database',
        badge: 'Menu • /outreach',
        title: 'Database Outreach: Menyimpan Calon Seller',
        lead:
          'Semua calon seller disimpan di Database Outreach, lengkap dengan minat usaha, sumber, dan status follow-up.',
        keywords: ['database outreach', 'import', 'csv', 'excel', 'status outreach', 'minat', 'sumber', 'jadikan merchant'],
        steps: [
          {
            title: 'Tambah atau import calon seller',
            summary: 'Satu per satu lewat "+ Tambah", atau banyak sekaligus lewat "Import CSV / Excel".',
            detail:
              'Kolom yang dibaca: Nama, Nomor HP, Minat, Sumber, Tag, dan Catatan. Nomor yang sudah terdaftar sebagai merchant dilewati otomatis.',
            actionHref: '/outreach',
            actionLabel: 'Buka Database Outreach',
          },
          {
            title: 'Saring dan pilih target',
            summary: 'Saring per Status (Baru, Sudah Dihubungi, Tertarik, Tidak Lanjut) dan Sumber.',
            detail:
              'Centang calon seller yang ingin dihubungi lalu klik "Broadcast ke Terpilih". Status naik otomatis ke "Sudah Dihubungi" setelah pesan terkirim.',
          },
          {
            title: 'Sudah daftar? Jadikan Merchant',
            summary: 'Klik "Jadikan Merchant" dan isi Nama Toko.',
            detail:
              'Kontak pindah ke Database Merchant milik tim Support, dan riwayat chat tetap utuh. Funnel menghitungnya sebagai "Jadi Merchant".',
          },
        ],
      },
      {
        id: 'outreach-broadcast',
        badge: 'Menu • /broadcast',
        title: 'Broadcast Outreach: Mengirim Ajakan dengan Aman',
        lead:
          'Broadcast Outreach mengirim pesan ajakan buka toko secara bergiliran dari nomor-nomor Outreach, dengan jeda dan batas harian agar nomor tidak diblokir.',
        keywords: ['broadcast outreach', 'rotasi nomor', 'batas harian', 'kuota', 'jeda', 'timelock', 'dijeda otomatis'],
        steps: [
          {
            title: 'Tulis pesan yang personal',
            summary: 'Pakai {nama} dan {minat} agar pesan terasa ditulis untuk orangnya.',
            detail:
              'Contoh: "Halo Kak {nama}, usaha {minat}-nya bisa punya toko online gratis di Lapaq." Cek Preview Personalisasi sebelum mengirim. Ambil kalimat pembuka dari menu Panduan Reachout.',
          },
          {
            title: 'Cek kartu Rotasi Nomor dan kuota',
            summary: 'Kartu ini menampilkan nomor Outreach yang dipakai, dan chip kuota menunjukkan kontak hari ini (mis. 3/25).',
            detail:
              'Anda tidak perlu memilih nomor pengirim. Sistem memilih nomor yang paling sedikit mengirim hari ini; kontak yang pernah dihubungi tetap memakai nomor yang sama.',
          },
          {
            title: 'Mulai dan pantau antrean',
            summary: 'Rincian penerima menunjukkan nomor pengirimnya ("via ...").',
            detail:
              'Jika kuota harian habis atau semua nomor sedang dibatasi WhatsApp, campaign dijeda otomatis dengan keterangan alasannya. Lanjutkan keesokan harinya dengan tombol Lanjutkan.',
            actionHref: '/broadcast',
            actionLabel: 'Buka Broadcast Outreach',
          },
        ],
        callout: {
          tone: 'warning',
          title: 'Jangan memaksa kirim saat nomor dibatasi',
          body:
            'Bila WhatsApp membatasi sebuah nomor, nomor itu dilewati otomatis sampai batasnya selesai. Jangan mengakali dengan menambah nomor pribadi; laporkan ke Admin.',
        },
      },
      {
        id: 'outreach-inbox',
        badge: 'Menu • /inbox',
        title: 'Inbox Outreach: Membalas Calon Seller',
        lead:
          'Inbox Outreach hanya berisi chat dari nomor-nomor Outreach. Balas dengan ramah, satu pertanyaan per pesan, dan catat perkembangan statusnya.',
        keywords: ['inbox outreach', 'balas', 'chat baru', 'via nomor', 'status outreach', 'template', 'catatan', 'pengingat'],
        accordions: [
          {
            question: 'Dari nomor mana saya membalas?',
            answer:
              'Dari nomor yang sama dengan yang pertama menghubungi calon seller itu. Chip "via <nama nomor>" di daftar chat dan di header menunjukkan nomornya, jadi Anda tidak perlu memilih.',
          },
          {
            question: 'Bagaimana cara menghubungi calon seller duluan?',
            answer:
              'Klik "Chat Baru" di Inbox lalu cari nama atau nomornya (kontak harus sudah ada di Database Outreach). Nomor Outreach dipilih otomatis; bila semua nomor sedang dibatasi, Anda akan diberi tahu untuk mencoba lagi nanti.',
          },
          {
            question: 'Apa yang perlu dicatat setelah membalas?',
            answer:
              'Buka panel Info di kanan lalu perbarui Status Outreach (Tertarik / Tidak Lanjut), tambahkan catatan, atau pasang Pengingat untuk follow-up. Ketik "/" di kolom pesan untuk memakai Template Pesan.',
          },
          {
            question: 'Calon seller bertanya soal toko yang sudah ada atau minta bantuan teknis?',
            answer:
              'Itu urusan tim Support. Arahkan dengan sopan ke nomor CS Lapaq, atau setelah dia mendaftar klik "Jadikan Merchant" agar ditangani tim Support.',
          },
        ],
      },
      {
        id: 'outreach-funnel-reachout',
        badge: 'Menu • /funnel, /reachout-guide',
        title: 'Funnel Outreach & Panduan Reachout',
        lead:
          'Funnel menunjukkan seberapa jauh calon seller bergerak; Panduan Reachout berisi skrip pesan yang aman dipakai.',
        keywords: ['funnel', 'tindak lanjut', 'per campaign', 'per nomor', 'panduan reachout', 'skrip', 'pembuka'],
        highlights: [
          {
            title: 'Tahapan Funnel',
            desc: 'Total Prospek → Dihubungi → Membalas → Tertarik → Jadi Merchant. "Membalas" berarti ada pesan masuk setelah calon seller dihubungi.',
          },
          {
            title: 'Perlu Ditindaklanjuti',
            desc: 'Daftar chat yang pesan terakhirnya dari calon seller dan belum dibalas, mulai dari yang paling lama. Klik Balas untuk langsung membuka chat-nya.',
          },
          {
            title: 'Per Campaign & Per Nomor',
            desc: 'Bandingkan jumlah terkirim, membalas, dan jadi merchant per campaign dan per nomor Outreach untuk melihat pesan dan nomor mana yang paling efektif.',
          },
          {
            title: 'Panduan Reachout',
            desc: 'Prinsip, kalimat pembuka, contoh balasan, dan hal yang harus dihindari. Klik Salin untuk memakai skripnya di Inbox atau Broadcast.',
          },
        ],
        quickLinks: [
          { label: 'Buka Funnel Outreach', href: '/funnel' },
          { label: 'Buka Panduan Reachout', href: '/reachout-guide' },
        ],
      },
    ],
  },
];

/** Buku dan bagian Panduan yang terlihat oleh pengguna di workspace yang sedang dibuka. */
export function guideBooksFor(workspace: WorkspaceId, isAdmin: boolean): GuideBook[] {
  const visible = (scope: ContentScope | undefined) => isContentVisible(scope, workspace);
  return GUIDE_BOOKS.filter((book) => visible(book.workspace))
    .map((book) => ({
      ...book,
      sections: book.sections.filter((sec) => visible(sec.workspace) && (isAdmin || !sec.adminOnly)),
    }))
    .filter((book) => book.sections.length > 0);
}
