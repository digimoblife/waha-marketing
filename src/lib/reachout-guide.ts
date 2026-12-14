/**
 * Panduan tertulis operator Outreach untuk melakukan reachout WhatsApp yang aman.
 * Sumber: dokumen "Skrip Reachout WhatsApp Lapaq" dari tim. Ubah teks di sini bila panduan berubah.
 */

export const REACHOUT_INTRO =
  'Draf skrip manual untuk calon merchant yang sudah dikenal, dirujuk, pernah berinteraksi, atau memberi izin dihubungi. Bukan untuk cold outreach massal ke daftar nomor yang tidak dikenal.';

export const REACHOUT_PRINCIPLES = [
  'Sebutkan nama pengirim, Lapaq, dan alasan spesifik menghubungi penerima.',
  'Jelaskan dari mana konteks/nomor diperoleh bila penerima belum mengenal pengirim.',
  'Minta izin sebelum mengirim penjelasan panjang, brosur, atau tautan.',
  'Personalisasikan nama, toko, produk, dan masalah yang relevan.',
  'Satu pesan pendek lebih baik daripada beberapa bubble promosi.',
  'Jangan mengirim tautan pada pesan pertama kecuali penerima sudah meminta informasi.',
  'Hormati penolakan dan permintaan berhenti; jangan follow-up lagi.',
  'Kirim manual, tersebar, dan catat respons/blokir/peringatan.',
];

export interface ReachoutScript {
  id: string;
  title: string;
  when?: string;
  text: string;
  note?: string;
}

export const REACHOUT_OPENERS: ReachoutScript[] = [
  {
    id: 'utama',
    title: 'Skrip utama',
    when: 'Sudah dikenal atau pernah berinteraksi',
    text: 'Halo Kak [Nama], saya [Nama Pengirim] dari Lapaq. Saya melihat [Nama Toko] menjual [produk/kategori] melalui [Instagram/WhatsApp/marketplace].\n\nLapaq membantu merchant membuat toko online sendiri untuk mengelola produk, pesanan, pembayaran, dan pengiriman dalam satu dashboard. Boleh saya kirimkan penjelasan singkatnya? Kalau belum berkenan, tidak apa-apa, saya tidak akan lanjutkan.',
  },
  {
    id: 'referral',
    title: 'Skrip referral',
    when: 'Nomor didapat dari rekomendasi orang lain',
    text: 'Halo Kak [Nama], saya [Nama Pengirim] dari Lapaq. Nomor Kakak saya dapat dari [Nama Pereferensi], yang menyarankan saya menghubungi Kakak terkait [Nama Toko].\n\nKami sedang memperkenalkan Lapaq, platform toko online untuk mengelola produk, pesanan, pembayaran, dan pengiriman. Boleh saya jelaskan singkat manfaatnya untuk [Nama Toko]?',
  },
  {
    id: 'ig-wa',
    title: 'Penjual Instagram/WhatsApp',
    when: 'Toko berjualan lewat Instagram atau WhatsApp',
    text: 'Halo Kak [Nama], saya [Nama Pengirim] dari Lapaq. Saya melihat [Nama Toko] aktif menjual [produk] lewat Instagram/WhatsApp.\n\nBiasanya pesanan masih dicatat manual atau pembeli harus chat dulu untuk checkout? Lapaq bisa membantu membuat etalase toko online dengan katalog, pembayaran, dan pengiriman yang terhubung ke dashboard.\n\nBoleh saya kirim contoh alurnya?',
  },
  {
    id: 'marketplace',
    title: 'Penjual marketplace',
    when: 'Toko berjualan di marketplace',
    text: 'Halo Kak [Nama], saya [Nama Pengirim] dari Lapaq. Saya melihat [Nama Toko] menjual [produk/kategori] di marketplace.\n\nLapaq dapat menjadi kanal penjualan tambahan berupa toko online milik merchant sendiri, dengan pengelolaan produk, pesanan, pembayaran, dan pengiriman dalam satu dashboard. Boleh saya kirimkan gambaran singkatnya?',
  },
  {
    id: 'singkat',
    title: 'Skrip sangat singkat',
    text: 'Halo Kak [Nama], saya [Nama Pengirim] dari Lapaq. Kami membantu merchant seperti [Nama Toko] membuat toko online sendiri untuk katalog, pesanan, pembayaran, dan pengiriman. Boleh saya kirim penjelasan singkatnya?',
  },
];

export const REACHOUT_REPLIES: ReachoutScript[] = [
  {
    id: 'izin',
    title: 'Jika penerima mengizinkan',
    text: 'Terima kasih, Kak. Di Lapaq, merchant bisa membuat etalase toko, menambahkan produk fisik/digital, menerima pesanan, mengelola pembayaran dan pengiriman, memberi kupon, melihat laporan, serta mengatur tampilan toko dari satu dashboard.\n\nUntuk [Nama Toko], bagian mana yang saat ini paling merepotkan: mencatat pesanan, konfirmasi pembayaran, mengatur pengiriman, atau mengelola katalog?',
    note: 'Pertanyaan terakhir membantu percakapan berlanjut sebagai konsultasi, bukan ceramah promosi.',
  },
  {
    id: 'tautan',
    title: 'Jika penerima meminta tautan/contoh',
    text: 'Baik, Kak. Ini tautan resminya: [tautan Lapaq].\n\nKalau berkenan, saya juga bisa bantu jelaskan bagian yang paling relevan untuk [Nama Toko]. Kakak ingin lihat contoh etalase, cara checkout, atau pengelolaan pesanannya dulu?',
    note: 'Gunakan hanya tautan resmi Lapaq. Jangan memakai pemendek tautan yang tidak jelas.',
  },
  {
    id: 'followup',
    title: 'Follow-up sekali bila belum dibalas',
    when: 'Hanya untuk yang punya konteks hubungan/referral dan belum menolak. Beri jarak beberapa hari kerja.',
    text: 'Halo Kak [Nama], saya [Nama Pengirim] dari Lapaq. Saya hanya ingin memastikan pesan saya sebelumnya tidak terlewat.\n\nKalau Kakak sedang mempertimbangkan toko online untuk [Nama Toko], saya bisa kirim penjelasan singkatnya. Kalau belum membutuhkan, tidak apa-apa dan saya tidak akan follow-up lagi.',
    note: 'Setelah follow-up ini tidak dibalas, berhenti.',
  },
  {
    id: 'harga',
    title: 'Jika penerima bertanya harga',
    text: 'Untuk paketnya, [informasi harga/paket resmi].\n\nAgar saya tidak salah menyarankan, [Nama Toko] kira-kira menjual berapa produk dan menerima berapa pesanan per bulan?',
    note: 'Jangan mengarang harga, diskon, atau masa percobaan. Isi hanya informasi resmi yang sudah dipastikan.',
  },
  {
    id: 'menolak',
    title: 'Jika penerima menolak',
    text: 'Baik, Kak. Terima kasih sudah meluangkan waktu. Saya tidak akan menghubungi lagi terkait Lapaq. Semoga [Nama Toko] makin lancar penjualannya.',
    note: 'Catat penerima sebagai tidak berminat/opt-out dan jangan masukkan lagi ke daftar reachout.',
  },
  {
    id: 'berhenti',
    title: 'Jika penerima meminta berhenti',
    text: 'Baik, Kak. Mohon maaf mengganggu. Nomor Kakak saya tandai agar tidak dihubungi lagi untuk promosi Lapaq.',
  },
];

export const REACHOUT_AVOID = [
  'Membuka pesan hanya dengan “Halo Kak” tanpa identitas dan konteks.',
  'Mengirim brosur, gambar, video, dan tautan sekaligus pada pesan pertama.',
  'Mengklaim gratis, diskon, garansi penjualan, atau fitur yang belum dipastikan.',
  'Memakai pesan yang sama persis untuk semua orang.',
  'Menghubungi nomor hasil scraping/daftar beli tanpa izin.',
  'Memakai automation, extension bulk sender, atau banyak nomor untuk menghindari batas.',
  'Follow-up berkali-kali kepada orang yang diam atau sudah menolak.',
  'Mengirim pada jam istirahat/malam.',
  'Berpura-pura menjadi pelanggan atau menyembunyikan identitas Lapaq.',
];

export const REACHOUT_RECORDING = [
  'Nama penerima dan toko.',
  'Sumber konteks/nomor dan dasar izin.',
  'Tanggal dan varian skrip.',
  'Dibalas/tidak, berminat/tidak, meminta berhenti, diblokir, atau ada peringatan WhatsApp.',
  'Tindak lanjut yang disepakati.',
];

export const REACHOUT_RECORDING_NOTE =
  'Evaluasi kualitas daftar dan pesan dari tingkat balasan serta penolakan, bukan hanya jumlah pesan terkirim.';
