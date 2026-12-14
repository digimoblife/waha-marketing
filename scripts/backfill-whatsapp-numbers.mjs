import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();
const PRIMARY_SESSION = process.env.WAHA_SESSION || 'default';

/**
 * Migrasi multi-nomor (idempoten):
 * - Mencatat sesi utama sebagai nomor "CS Utama" di workspace Support bila belum ada.
 * - Chat lama tanpa prefix sesi (id = JID) adalah chat nomor utama; kolom session-nya disamakan.
 *   Kolom ini berdefault "default", jadi langkah ini hanya berpengaruh bila WAHA_SESSION berbeda.
 */
async function main() {
  await prisma.whatsappNumber.upsert({
    where: { session: PRIMARY_SESSION },
    create: { session: PRIMARY_SESSION, label: 'CS Utama', workspace: 'SUPPORT' },
    update: {},
  });
  const fixed = await prisma.$executeRawUnsafe(
    `UPDATE "Chat" SET "session" = $1 WHERE position('|' in "id") = 0 AND "session" <> $1`,
    PRIMARY_SESSION
  );
  console.log(`[whatsapp-numbers] Nomor utama "${PRIMARY_SESSION}" tercatat; ${fixed} chat lama disamakan sesinya.`);
}

main()
  .catch((err) => {
    console.error('[whatsapp-numbers] Gagal:', err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
