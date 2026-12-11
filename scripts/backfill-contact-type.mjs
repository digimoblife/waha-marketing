import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

/**
 * Mengisi Contact.contactType untuk data lama. Idempoten: hanya menyentuh baris yang masih UNKNOWN,
 * jadi klasifikasi manual operator tidak pernah ditimpa.
 * - Punya data toko / tanggal akun / tag "merchant" => MERCHANT
 * - Tag mengandung "lead", "prospek", atau "outreach" => LEAD (status NEW)
 * - Sisanya tetap UNKNOWN (mis. nomor yang chat duluan atau hasil Sync WAHA)
 */
async function main() {
  const merchants = await prisma.$executeRawUnsafe(`
    UPDATE "Contact" SET "contactType" = 'MERCHANT'
    WHERE "contactType" = 'UNKNOWN' AND (
      COALESCE(TRIM("storeName"), '') <> ''
      OR COALESCE(TRIM("lapaqStoreSlug"), '') <> ''
      OR COALESCE(TRIM("accountCreatedAt"), '') <> ''
      OR COALESCE("tags", '') ILIKE '%merchant%'
    );
  `);
  const leads = await prisma.$executeRawUnsafe(`
    UPDATE "Contact" SET "contactType" = 'LEAD', "leadStatus" = COALESCE("leadStatus", 'NEW')
    WHERE "contactType" = 'UNKNOWN' AND (
      COALESCE("tags", '') ILIKE '%lead%' OR COALESCE("tags", '') ILIKE '%prospek%' OR COALESCE("tags", '') ILIKE '%outreach%'
    );
  `);
  console.log(`[contact-type] Backfill selesai: ${merchants} merchant, ${leads} kontak outreach ditandai.`);
}

main()
  .catch((err) => {
    console.error('[contact-type] Backfill gagal:', err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
