import { GoogleGenAI } from '@google/genai';
import { getWorkspaceSettings } from '@/lib/settings';
import { getEffectiveGeminiApiKey } from './secrets';
import { measureGeminiCall } from './turn-metrics';

export const VECTOR_DIMENSIONS = 768;

let cachedClient: { key: string; ai: GoogleGenAI } | null = null;

export async function getGeminiClient(overrideKey?: string): Promise<GoogleGenAI | null> {
  const apiKey = (overrideKey ?? (await getEffectiveGeminiApiKey())).trim();
  if (!apiKey) return null;
  if (!overrideKey && cachedClient && cachedClient.key === apiKey) {
    return cachedClient.ai;
  }
  const ai = new GoogleGenAI({ apiKey });
  if (!overrideKey) {
    cachedClient = { key: apiKey, ai };
  }
  return ai;
}

export async function hasGeminiApiKey(): Promise<boolean> {
  return Boolean(await getEffectiveGeminiApiKey());
}

/**
 * Generates a normalized 768-dimensional vector using Google's Gemini Embedding model
 * (Matryoshka Representation Learning scaled to 768 dimensions for fast HNSW cosine indexing).
 * Returns null gracefully when GEMINI_API_KEY is not configured yet.
 */
export async function embedText768(
  text: string,
  overrideKey?: string
): Promise<number[] | null> {
  const ai = await getGeminiClient(overrideKey);
  if (!ai) return null;

  const trimmed = text.trim();
  if (!trimmed) return null;

  const settings = await getWorkspaceSettings();
  const model = settings.agentConfig.embeddingModel || 'gemini-embedding-2';

  const res = await measureGeminiCall(model, 'embedding', (abortSignal) =>
    ai.models.embedContent({
      model,
      contents: trimmed,
      config: {
        outputDimensionality: VECTOR_DIMENSIONS,
        abortSignal,
      },
    })
  );

  const values = res.embeddings?.[0]?.values;
  if (!Array.isArray(values) || values.length !== VECTOR_DIMENSIONS) {
    throw new Error(
      `Unexpected embedding dimension from ${model}: expected ${VECTOR_DIMENSIONS}, got ${values?.length ?? 0}`
    );
  }

  // L2-normalize when using MRL sub-dimensions so cosine distance is maximally accurate
  let normSq = 0;
  for (const v of values) normSq += v * v;
  const norm = Math.sqrt(normSq);
  if (norm > 0) {
    return values.map((v) => Number((v / norm).toFixed(7)));
  }
  return values;
}

export function formatPgVectorLiteral(vec: number[]): string {
  return `[${vec.join(',')}]`;
}
