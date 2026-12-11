'use client';

import { useCallback, useRef, useState } from 'react';

/**
 * Melacak aksi async per kunci supaya tombol bisa menampilkan spinner dan dinonaktifkan selama
 * request berjalan. `run` juga menolak klik ganda pada kunci yang sama (lewat ref, jadi tetap aman
 * sebelum React sempat merender ulang).
 *
 *   const { run, isPending, anyPending } = usePending();
 *   <button disabled={anyPending} onClick={() => run('hapus', () => hapus(id))}>
 *     {isPending('hapus') ? <Loader2 className="animate-spin" /> : <Trash2 />}
 *   </button>
 */
export function usePending() {
  const inflight = useRef<Set<string>>(new Set());
  const [pending, setPending] = useState<string[]>([]);

  const run = useCallback(async <T,>(key: string, task: () => Promise<T>): Promise<T | undefined> => {
    if (inflight.current.has(key)) return undefined;
    inflight.current.add(key);
    setPending(Array.from(inflight.current));
    try {
      return await task();
    } finally {
      inflight.current.delete(key);
      setPending(Array.from(inflight.current));
    }
  }, []);

  const isPending = useCallback((key: string) => pending.includes(key), [pending]);

  return { run, isPending, anyPending: pending.length > 0 };
}
