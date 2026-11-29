import { prisma } from '@/lib/prisma';
import { createLog } from '@/lib/logger';
import { getWibDateString } from './security-guard';

const PEAK_MESSAGE = 'Puncak antrean Agent tercatat';
const PRESSURE_MESSAGE = 'Antrean Agent melewati ambang kapasitas';

export function startOfWibDay(now: Date) {
  return new Date(`${getWibDateString(now)}T00:00:00+07:00`);
}

export async function readQueuePeak(now: Date) {
  const rows = await prisma.log.findMany({
    where: { type: 'AGENT', message: PEAK_MESSAGE, createdAt: { gte: startOfWibDay(now), lte: now } },
    select: { details: true },
  });
  let peak = 0;
  for (const { details } of rows) {
    try {
      const count = JSON.parse(details ?? 'null')?.pending;
      if (Number.isSafeInteger(count) && count >= 0) peak = Math.max(peak, count);
    } catch {
      // Legacy log rows may not have structured details.
    }
  }
  return peak;
}

let day = '';
let peak = 0;
let pressured = false;

export async function observeQueue(pending: number, slots: number, now = new Date()) {
  const today = getWibDateString(now);
  if (today !== day) {
    peak = await readQueuePeak(now);
    day = today;
  }
  if (pending > peak) {
    const saved = await createLog('AGENT', 'SUCCESS', PEAK_MESSAGE, { pending });
    if (saved) peak = pending;
  }
  const above = pending > slots * 2;
  if (above && !pressured) {
    const saved = await createLog('AGENT', 'WARNING', PRESSURE_MESSAGE, { pending, slots });
    pressured = Boolean(saved);
  } else if (!above) {
    pressured = false;
  }
}
