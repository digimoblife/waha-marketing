export interface DebouncedInboundItem {
  msgId: string;
  text: string;
  mediaType: string;
  mediaUrl: string | null;
  quotedBody: string | null;
  timestamp: Date;
  receivedAtMs?: number;
}

export interface FlushedChatTurn {
  chatId: string;
  senderPhone: string;
  items: DebouncedInboundItem[];
  combinedText: string;
  latestMediaItems: Array<{ mediaType: string; mediaUrl: string }>;
  lastMsgId: string;
}

export function buildFlushedPayload(bucket: Pick<FlushedChatTurn, 'chatId' | 'senderPhone' | 'items'>): FlushedChatTurn {
  const combinedParts: string[] = [];
  const latestMediaItems: Array<{ mediaType: string; mediaUrl: string }> = [];

  for (const item of bucket.items) {
    if (item.quotedBody) {
      combinedParts.push(`[Membalas pesan: "${item.quotedBody}"]`);
    }
    if (item.text && item.text.trim()) {
      combinedParts.push(item.text.trim());
    }
    if (item.mediaUrl && (item.mediaType === 'image' || item.mediaType === 'audio')) {
      latestMediaItems.push({ mediaType: item.mediaType, mediaUrl: item.mediaUrl });
    }
  }

  const lastItem = bucket.items[bucket.items.length - 1];
  return {
    chatId: bucket.chatId,
    senderPhone: bucket.senderPhone,
    items: [...bucket.items],
    combinedText: combinedParts.join('\n').trim(),
    latestMediaItems: latestMediaItems.slice(-3),
    lastMsgId: lastItem?.msgId || '',
  };
}
