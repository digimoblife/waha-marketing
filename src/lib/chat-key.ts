/**
 * Identitas chat per nomor WhatsApp.
 *
 * Satu kontak bisa mengobrol dengan beberapa nomor kita (mis. nomor Support dan nomor Outreach),
 * dan setiap obrolan itu adalah chat yang terpisah. Chat di sesi utama tetap memakai id = JID
 * (sama seperti data lama, jadi tidak ada migrasi id). Chat di nomor lain memakai id
 * "<sesi>|<JID>". Pemisah "|" tidak pernah muncul di JID WhatsApp, dan akhiran JID
 * (@c.us, @g.us, @lid) tetap berada di ujung id sehingga pengecekan endsWith tetap benar.
 *
 * Modul ini sengaja tanpa dependensi server agar bisa dipakai di komponen klien.
 */

export const CHAT_KEY_SEPARATOR = '|';

export const PRIMARY_SESSION =
  (typeof process !== 'undefined' && process.env?.WAHA_SESSION) || 'default';

/** Nama sesi WAHA harus aman dipakai di path URL WAHA dan di id chat. */
export const SESSION_NAME_PATTERN = /^[a-z0-9][a-z0-9_-]{1,39}$/;

export function chatKey(session: string | null | undefined, jid: string): string {
  if (!session || session === PRIMARY_SESSION) return jid;
  return `${session}${CHAT_KEY_SEPARATOR}${jid}`;
}

/** JID WhatsApp lawan bicara dari id chat (aman untuk id lama tanpa prefix sesi). */
export function chatJid(chatId: string): string {
  const i = chatId.indexOf(CHAT_KEY_SEPARATOR);
  return i === -1 ? chatId : chatId.slice(i + 1);
}

/** Nama sesi WAHA pemilik chat. */
export function chatSession(chatId: string): string {
  const i = chatId.indexOf(CHAT_KEY_SEPARATOR);
  return i === -1 ? PRIMARY_SESSION : chatId.slice(0, i);
}

/** Bagian nomor/LID dari id chat, tanpa prefix sesi dan tanpa akhiran @domain. */
export function chatUserPart(chatId: string): string {
  return chatJid(chatId).replace(/@.+$/, '');
}
