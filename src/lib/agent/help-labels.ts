const labels: Record<string, string> = {
  AGENT_OFF: 'Agent dimatikan',
  AGENT_OUTSIDE_SCHEDULE: 'Di luar jadwal Agent',
  AGENT_UNAVAILABLE: 'Agent sedang tidak tersedia',
  GEMINI_FAILED: 'Agent gagal menyiapkan balasan',
  MODEL_BUDGET: 'Layanan AI belum merespons',
  DAILY_QUOTA: 'Batas balasan AI untuk chat ini tercapai',
  QUEUE_TIMEOUT: 'Batas waktu tunggu terlewati',
  WAHA_FAILED: 'Balasan WhatsApp gagal dikirim',
  SEND_UNKNOWN: 'Pengiriman belum terkonfirmasi. Periksa riwayat sebelum membalas.',
  OUTBOUND_CIRCUIT: 'Pengiriman otomatis dijeda',
  OUTBOUND_LIMIT: 'Batas kirim otomatis per jam tercapai',
  RECOVERY_REQUIRED: 'Pesan belum tertangani setelah gangguan',
};

export function agentHelpLabel(reason: string) {
  return labels[reason] ?? 'Agent mengalami kendala';
}
