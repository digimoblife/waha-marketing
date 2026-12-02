/**
 * Evaluasi kualitas retrieval KnowledgeChunk (searchKnowledgeBase).
 *
 * Pakai:
 *   npm run eval:retrieval                       # pakai DATABASE_URL saat ini (read-only)
 *   npm run eval:retrieval -- --isolated         # DB sementara + sync bundle + embed, dihapus setelahnya
 *   npm run eval:retrieval -- --isolated --no-embed   # baseline pencarian kata kunci saja
 *
 * Opsi:
 *   --k=5                 jumlah hasil yang dinilai (default 5)
 *   --dataset=path.json   dataset lain (default tests/retrieval-eval/dataset.json)
 *   --json=out.json       simpan hasil lengkap ke file
 *   --min-recall=0.8      exit code 1 bila recall@k di bawah ambang (untuk CI)
 *   --verbose             tampilkan semua kasus, bukan hanya yang meleset
 *
 * Mode --isolated membutuhkan PostgreSQL yang bisa membuat database
 * (TEST_POSTGRES_BASE_URL, default sama seperti tests/*.test.ts).
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { PrismaClient } from '@prisma/client';

try {
  process.loadEnvFile?.('.env');
} catch {
  /* .env opsional */
}

const args = Object.fromEntries(
  process.argv.slice(2).map((a) => {
    const [k, v] = a.replace(/^--/, '').split('=');
    return [k, v ?? true];
  })
);
const K = Math.max(1, Number(args.k) || 5);
const datasetPath = path.resolve(String(args.dataset || 'tests/retrieval-eval/dataset.json'));
const isolated = Boolean(args.isolated);
const noEmbed = Boolean(args['no-embed']);
const verbose = Boolean(args.verbose);
const minRecall = args['min-recall'] ? Number(args['min-recall']) : null;

process.env.NODE_ENV = process.env.NODE_ENV || 'test';

let dropDb = null;
if (isolated) {
  const base = new URL(
    process.env.TEST_POSTGRES_BASE_URL || 'postgresql://waha:waha_secret_2026@localhost:5433'
  );
  const dbName = `waha_retrieval_eval_${randomUUID().replaceAll('-', '')}`;
  base.pathname = '/postgres';
  base.searchParams.set('schema', 'public');
  // Kunci Gemini disimpan terenkripsi di DB utama (bukan .env). Ambil sebelum DATABASE_URL diganti,
  // simpan hanya di memori proses ini dan jangan pernah dicetak.
  if (!noEmbed && !(process.env.GEMINI_API_KEY || '').trim()) {
    const r = spawnSync(
      'node',
      [
        '--import',
        './tests/register-loader.mjs',
        '-e',
        "import('./src/lib/agent/secrets.ts').then(async m=>{process.stdout.write(await m.getEffectiveGeminiApiKey());process.exit(0)}).catch(()=>process.exit(0))",
      ],
      { encoding: 'utf8', env: process.env }
    );
    const key = (r.stdout || '').trim();
    if (key) process.env.GEMINI_API_KEY = key;
  }
  const admin = new PrismaClient({ datasources: { db: { url: base.toString() } } });
  await admin.$executeRawUnsafe(`CREATE DATABASE "${dbName}"`);
  base.pathname = `/${dbName}`;
  process.env.DATABASE_URL = base.toString();
  dropDb = async () => {
    await admin.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`);
    await admin.$disconnect();
  };
  execFileSync('npx', ['prisma', 'db', 'push', '--skip-generate'], { stdio: 'pipe' });
  execFileSync('node', ['scripts/setup-pgvector-indexes.mjs'], { stdio: 'pipe' });
  if (noEmbed) process.env.GEMINI_API_KEY = '';
}

// Tutorial online (tutorial:slug) dan peta layar (demo:slug) membahas topik yang sama.
const equivalents = (key) => {
  const m = /^(demo|tutorial):(.+)$/.exec(key);
  return m ? [`demo:${m[2]}`, `tutorial:${m[2]}`] : [key];
};

const median = (xs) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const pct = (n, d) => (d ? `${((n / d) * 100).toFixed(0)}%` : '-');
const fmt = (x) => (x == null ? '-' : x.toFixed(3));

let prisma;
let exitCode = 0;
try {
  ({ prisma } = await import('../src/lib/prisma.ts'));
  const { searchKnowledgeBase, syncAllLapaqKnowledge } = await import(
    '../src/lib/agent/knowledge-indexer.ts'
  );
  const { hasGeminiApiKey, embedText768, formatPgVectorLiteral } = await import(
    '../src/lib/agent/embeddings.ts'
  );
  const { expandSellerQuery, KNOWLEDGE_MAX_DISTANCE } = await import(
    '../src/lib/agent/knowledge-indexer.ts'
  );

  // Jarak mentah top-1 tanpa batas jarak produksi, supaya hasil yang ditolak tetap bisa dianalisis.
  const rawTop1Distance = async (query) => {
    const vec = await embedText768(expandSellerQuery(query));
    if (!vec) return null;
    const rows = await prisma.$queryRawUnsafe(
      `SELECT (embedding <=> $1::vector) AS distance FROM "KnowledgeChunk"
       WHERE "isActive" = true AND embedding IS NOT NULL ORDER BY embedding <=> $1::vector ASC LIMIT 1`,
      formatPgVectorLiteral(vec)
    );
    return rows[0] ? Number(rows[0].distance) : null;
  };

  if (isolated) {
    const rep = await syncAllLapaqKnowledge({ includeOnline: false });
    console.log(
      `Sync: ${rep.bundleLoaded} chunk dimuat, ${rep.embeddedCount} di-embed` +
        (rep.warnings.length ? `, peringatan: ${rep.warnings.join('; ')}` : '')
    );
  }

  const [stat] = await prisma.$queryRawUnsafe(
    `SELECT count(*)::int AS total, count(embedding)::int AS embedded
     FROM "KnowledgeChunk" WHERE "isActive" = true`
  );
  const keyPresent = await hasGeminiApiKey();
  if (stat.total === 0) {
    console.error(
      'KnowledgeChunk kosong. Jalankan sync dulu, atau pakai --isolated (butuh PostgreSQL yang menyala).'
    );
    process.exit(2);
  }
  const mode = keyPresent && stat.embedded > 0 ? 'VECTOR (production)' : 'KEYWORD fallback';
  console.log(
    `Korpus: ${stat.total} chunk aktif, ${stat.embedded} ber-embedding. Kunci Gemini: ${
      keyPresent ? 'ada' : 'tidak ada'
    }. Mode pencarian: ${mode}. k=${K}`
  );
  if (keyPresent && stat.embedded < stat.total) {
    console.warn(
      `PERINGATAN: ${stat.total - stat.embedded} chunk belum ber-embedding, hasil vektor bisa bias.`
    );
  }

  const dataset = JSON.parse(await fs.readFile(datasetPath, 'utf8'));
  const known = new Set(
    (await prisma.knowledgeChunk.findMany({ where: { isActive: true }, select: { sourceKey: true } })).map(
      (r) => r.sourceKey
    )
  );

  const results = [];
  for (const c of dataset.cases) {
    const accepted = c.expected.flatMap(equivalents);
    // Kunci induk (mis. policy:x) menerima kunci anak `policy:x/butir`.
    const isAccepted = (key) => accepted.some((a) => key === a || key.startsWith(`${a}/`));
    const missingKeys = c.expected.filter(
      (e) =>
        !equivalents(e).some((k) => [...known].some((kk) => kk === k || kk.startsWith(`${k}/`)))
    );
    const hits = await searchKnowledgeBase(c.query, K);
    const keys = hits.map((h) => h.sourceKey);
    const rawD1 = keyPresent && stat.embedded > 0 ? await rawTop1Distance(c.query) : null;
    const rank = c.expected.length ? keys.findIndex(isAccepted) + 1 || null : null;
    results.push({
      ...c,
      missingKeys,
      returned: keys,
      rank,
      top1Distance: rawD1,
      expectedDistance:
        rank && hits[rank - 1]?.distance != null ? hits[rank - 1].distance : null,
    });
  }

  const inScope = results.filter((r) => r.expected.length > 0);
  const outScope = results.filter((r) => r.expected.length === 0);
  const staleCases = inScope.filter((r) => r.missingKeys.length > 0);
  if (staleCases.length) {
    console.warn(
      `PERINGATAN: ${staleCases.length} kasus menunjuk sourceKey yang tidak ada di korpus: ` +
        staleCases.map((r) => `${r.id}(${r.missingKeys.join(',')})`).join(' ')
    );
  }

  const metric = (rows) => {
    const n = rows.length;
    const at = (k) => rows.filter((r) => r.rank && r.rank <= k).length;
    const mrr = n ? rows.reduce((s, r) => s + (r.rank ? 1 / r.rank : 0), 0) / n : 0;
    return { n, r1: at(1), r3: Math.min(at(3), at(K)), rk: at(K), mrr };
  };

  const line = (label, m) =>
    `${label.padEnd(14)} n=${String(m.n).padEnd(3)} recall@1=${pct(m.r1, m.n).padEnd(5)} recall@3=${pct(
      m.r3,
      m.n
    ).padEnd(5)} recall@${K}=${pct(m.rk, m.n).padEnd(5)} MRR=${m.mrr.toFixed(3)}`;

  console.log('\n=== Hasil per kategori ===');
  const cats = [...new Set(inScope.map((r) => r.category))];
  for (const cat of cats) console.log(line(cat, metric(inScope.filter((r) => r.category === cat))));
  const overall = metric(inScope);
  console.log(line('KESELURUHAN', overall));

  const misses = inScope.filter((r) => !r.rank);
  const lowRank = inScope.filter((r) => r.rank && r.rank > 1);
  console.log(`\n=== Meleset dari top-${K} (${misses.length}) ===`);
  for (const r of misses) {
    console.log(
      `[${r.id}] "${r.query}"\n    harapan: ${r.expected.join(' | ')}\n    didapat: ${r.returned
        .slice(0, 3)
        .join(' | ')}${r.top1Distance != null ? `  (d1=${fmt(r.top1Distance)})` : ''}`
    );
  }
  if (verbose || lowRank.length) {
    console.log(`\n=== Ada di top-${K} tapi bukan peringkat 1 (${lowRank.length}) ===`);
    for (const r of lowRank) {
      console.log(`[${r.id}] peringkat ${r.rank}: "${r.query}" -> top1=${r.returned[0]}`);
    }
  }

  // Analisis jarak: dasar untuk menentukan batas "tidak relevan"
  const hasDistance = results.some((r) => r.top1Distance != null);
  if (hasDistance) {
    const rejected = outScope.filter((r) => r.returned.length === 0).length;
    const answered = inScope.filter((r) => r.returned.length > 0).length;
    console.log(
      `\nBatas jarak produksi = ${KNOWLEDGE_MAX_DISTANCE}: di luar domain ditolak ${rejected}/${outScope.length}, ` +
        `dalam domain tetap terjawab ${answered}/${inScope.length}`
    );
    const dIn = inScope.filter((r) => r.rank).map((r) => r.top1Distance).filter((d) => d != null);
    const dOut = outScope.map((r) => r.top1Distance).filter((d) => d != null);
    console.log('\n=== Jarak cosine hasil teratas (makin kecil makin mirip) ===');
    console.log(
      `Dalam domain & benar : median=${fmt(median(dIn))} maks=${fmt(Math.max(...dIn))} (n=${dIn.length})`
    );
    console.log(
      `Di luar domain       : median=${fmt(median(dOut))} min=${fmt(Math.min(...dOut))} (n=${dOut.length})`
    );
    console.log('\nSimulasi batas jarak (hasil dibuang bila top-1 melebihi batas):');
    console.log('batas   pertanyaan sah yang tetap terjawab   di luar domain yang ditolak');
    const sweep = new Set();
    for (let t = 0.2; t <= 0.8; t += 0.05) sweep.add(Number(t.toFixed(2)));
    for (const t of [...sweep]) {
      const kept = inScope.filter((r) => r.rank && r.top1Distance != null && r.top1Distance <= t).length;
      const rejected = outScope.filter((r) => r.top1Distance != null && r.top1Distance > t).length;
      console.log(
        `${t.toFixed(2)}    ${pct(kept, inScope.length).padEnd(36)}${pct(rejected, outScope.length)}`
      );
    }
    console.log(
      '\nPilih batas yang menolak sebagian besar kasus di luar domain tanpa mengorbankan pertanyaan sah.'
    );
    console.log('Kalau kedua distribusi saling tumpang tindih, batas jarak saja tidak cukup.');
  } else {
    console.log('\n(Tidak ada data jarak: pencarian berjalan dalam mode kata kunci.)');
    const leaked = outScope.filter((r) => r.returned.length > 0).length;
    console.log(
      `Kasus di luar domain yang tetap mengembalikan hasil: ${leaked}/${outScope.length}`
    );
  }

  if (args.json) {
    await fs.writeFile(
      path.resolve(String(args.json)),
      JSON.stringify({ mode, k: K, corpus: stat, overall, results }, null, 2)
    );
    console.log(`\nHasil lengkap disimpan ke ${args.json}`);
  }

  const recall = overall.n ? overall.rk / overall.n : 0;
  if (minRecall != null && recall < minRecall) {
    console.error(`\nGAGAL: recall@${K}=${recall.toFixed(2)} di bawah ambang ${minRecall}`);
    exitCode = 1;
  }
} finally {
  await prisma?.$disconnect();
  if (dropDb) await dropDb();
}
process.exit(exitCode);
