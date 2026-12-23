import { wordsOnly } from "../../platform/inline-text.ts";
import { readStored, type StorageGateway } from "../../platform/storage.ts";
import { replaceStored } from "../../platform/storage-lock.ts";
import { isSafeCredentialedUrl, type IntegrationSettings } from "../../platform/settings.ts";
import type { ExportRecord } from "../export/types.ts";
import { NETWORK_TIMEOUTS, withNetworkTimeout } from "../../platform/network.ts";
import { describeModelFailure } from "./ai-provider.ts";
import { assertOutboundAllowed } from "./network-policy.ts";
import {
  defaultEmbeddingBudget,
  hasRequiredKey,
  IntegrationUsageLedger,
  utf8Bytes
} from "./usage.ts";

export const SEMANTIC_INDEX_KEY = "aviary.semanticIndex.v1";

/**
 * Every other store here is bounded (bookmarks 5000, aria2 1000, audit 500); this one was not,
 * and each entry carries a full embedding -- roughly 20-30 KB of JSON at 1536 dimensions. A few
 * thousand posts is tens of megabytes rewritten on every persist, which exhausts
 * chrome.storage.local (10 MB without unlimitedStorage) and then surfaces as the storage error
 * sink firing on completely unrelated writes.
 */
export const SEMANTIC_INDEX_LIMIT = 400;
export const SEMANTIC_INDEX_MAX_BYTES = 8 * 1024 * 1024;
const MAX_VECTOR_DIMENSIONS = 4096;
const REMEMBERED_QUESTIONS = 20;

/** Embeddings are unit-ish floats; five decimals keeps cosine similarity stable at ~1/3 the bytes. */
const VECTOR_PRECISION = 1e5;

function roundVector(vector: readonly number[]): number[] {
  return vector.map((value) => Math.round(value * VECTOR_PRECISION) / VECTOR_PRECISION);
}

export interface SemanticEntry {
  id: string;
  tweetId: string | null;
  handle: string | null;
  text: string;
  vector: number[];
  embeddedAt: string;
}

interface SemanticIndexState {
  entries: SemanticEntry[];
  model: string;
}

const EMPTY: SemanticIndexState = { entries: [], model: "" };

export interface SemanticHit {
  entry: SemanticEntry;
  score: number;
}

export interface SemanticQueryOptions {
  /** `false` answers only a question the service has just been asked. Anything else finds nothing. */
  allowProviderRequest?: boolean;
}

export class SemanticIndex {
  readonly #storage: StorageGateway;
  readonly #usage: IntegrationUsageLedger | undefined;
  #state: SemanticIndexState = EMPTY;
  #loaded = false;
  /**
   * The latest questions' vectors, on their way or here. Asking again would cost money and bring back
   * the same ones.
   */
  readonly #asked = new Map<string, Promise<number[]>>();

  constructor(storage: StorageGateway, usage?: IntegrationUsageLedger) {
    this.#storage = storage;
    this.#usage = usage;
  }

  async load(): Promise<void> {
    if (this.#loaded) return;
    const stored = await readStored<SemanticIndexState>(this.#storage, SEMANTIC_INDEX_KEY, EMPTY);
    this.#state = {
      entries: Array.isArray(stored?.entries)
        ? stored.entries.filter(isEntry).slice(-SEMANTIC_INDEX_LIMIT)
        : [],
      model: typeof stored?.model === "string" ? stored.model : ""
    };
    this.#trimToBudget();
    this.#loaded = true;
  }

  size(): number {
    return this.#state.entries.length;
  }

  model(): string {
    return this.#state.model;
  }

  list(): SemanticEntry[] {
    return this.#state.entries.map((entry) => ({ ...entry, vector: [...entry.vector] }));
  }

  async embedAndIndex(
    config: IntegrationSettings["semanticSearch"],
    records: readonly ExportRecord[]
  ): Promise<{ added: number; skipped: number; errors: number; dropped: number; blocked: number; failure?: string }> {
    if (!config.enabled || !config.endpoint || !hasRequiredKey(config) || !config.model) {
      return { added: 0, skipped: records.length, errors: 0, dropped: 0, blocked: 0 };
    }
    if (!isSafeCredentialedUrl(config.endpoint)) {
      return { added: 0, skipped: records.length, errors: 0, dropped: 0, blocked: 0 };
    }
    assertOutboundAllowed("Embedding");
    await this.load();
    const before = cloneState(this.#state);
    try {
      if (this.#state.model && this.#state.model !== config.model) {
        this.#state = { entries: [], model: config.model };
      } else {
        this.#state.model = config.model;
      }

      const known = new Set(this.#state.entries.map(whichText));
      let added = 0;
      let skipped = 0;
      let errors = 0;
      let blocked = 0;
      let failure: string | undefined;
      for (let index = 0; index < records.length; index += 1) {
        const record = records[index]!;
        const text = whichText(record);
        if (known.has(text) || record.text.length === 0) {
          skipped += 1;
          continue;
        }
        assertOutboundAllowed("Embedding");
        if (this.#usage) {
          const decision = await this.#usage.reserveEmbedding(
            utf8Bytes(record.text),
            defaultEmbeddingBudget(config)
          );
          if (!decision.allowed) {
            blocked = records.length - index;
            break;
          }
        }
        const expectedDimension = this.#state.entries[0]?.vector.length;
        const vector = await fetchEmbedding(config, record.text, expectedDimension, (reason) => {
          failure ??= reason;
        });
        if (!vector) {
          errors += 1;
          continue;
        }
        this.#state.entries.push({
          id: `${record.tweetId ?? "no-id"}:${record.text.slice(0, 80)}`,
          tweetId: record.tweetId,
          handle: record.handle,
          text: record.text,
          vector: roundVector(vector),
          embeddedAt: new Date().toISOString()
        });
        known.add(text);
        added += 1;
      }
      const dropped = this.#trimToBudget();
      await this.#persist();
      return { added, skipped, errors, dropped, blocked, ...(failure ? { failure } : {}) };
    } catch (error) {
      this.#state = before;
      throw error;
    }
  }

  /** An empty list means nothing was asked or nothing matched. A service that didn't answer throws. */
  async search(
    config: IntegrationSettings["semanticSearch"],
    query: string,
    limit = 10,
    options: SemanticQueryOptions = {}
  ): Promise<SemanticHit[]> {
    if (!config.enabled || !config.endpoint || !hasRequiredKey(config) || !config.model || query.trim().length === 0) {
      return [];
    }
    if (!isSafeCredentialedUrl(config.endpoint)) return [];
    await this.load();
    const dimension = this.#state.entries[0]?.vector.length;
    if (dimension === undefined) return [];
    const words = query.trim();
    const question = JSON.stringify([config.endpoint, config.model, dimension, words]);
    let asked = this.#asked.get(question);
    if (!asked) {
      if (options.allowProviderRequest === false) return [];
      asked = this.#ask(config, words, dimension);
      if (this.#asked.size === REMEMBERED_QUESTIONS) this.#asked.delete(this.#asked.keys().next().value!);
      this.#asked.set(question, asked);
      asked.catch(() => {
        this.#asked.delete(question);
      });
    }
    const vector = await asked;
    const hits = this.#state.entries
      .map((entry) => ({ entry, score: cosineSimilarity(vector, entry.vector) }))
      .sort((a, b) => b.score - a.score)
      .slice(0, limit);
    return hits;
  }

  async #ask(
    config: IntegrationSettings["semanticSearch"],
    words: string,
    dimension: number
  ): Promise<number[]> {
    assertOutboundAllowed("Embedding");
    if (this.#usage) {
      const decision = await this.#usage.reserveEmbedding(utf8Bytes(words), defaultEmbeddingBudget(config));
      if (!decision.allowed) throw new Error(decision.reason ?? "Embedding request blocked by usage budget");
    }
    let failure: string | undefined;
    const vector = await fetchEmbedding(config, words, dimension, (reason) => {
      failure = reason;
    });
    if (!vector) throw new Error(failure ?? "Embedding service returned an invalid vector");
    return vector;
  }

  async clear(): Promise<void> {
    const before = cloneState(this.#state);
    this.#state = { entries: [], model: this.#state.model };
    this.#loaded = true;
    try {
      await this.#persist();
    } catch (error) {
      this.#state = before;
      throw error;
    }
  }

  #trimToBudget(): number {
    const before = this.#state.entries.length;
    while (
      this.#state.entries.length > SEMANTIC_INDEX_LIMIT ||
      serializedBytes(this.#state) > SEMANTIC_INDEX_MAX_BYTES
    ) {
      if (this.#state.entries.length === 0) break;
      this.#state.entries.shift();
    }
    return before - this.#state.entries.length;
  }

  /**
   * Written under the lock, and deliberately not merged.
   *
   * Every entry here is derived from a captured record and can be rebuilt on demand, and the index
   * is bounded by a serialized-byte ceiling that a union of two tabs' copies would blow straight
   * through. The lock keeps the byte accounting honest: two tabs trimming to the ceiling at once
   * would otherwise each write a list the other had already shortened.
   */
  async #persist(): Promise<void> {
    await replaceStored(this.#storage, SEMANTIC_INDEX_KEY, this.#state);
  }
}

async function fetchEmbedding(
  config: IntegrationSettings["semanticSearch"],
  text: string,
  expectedDimension?: number,
  onFailure?: (reason: string) => void
): Promise<number[] | null> {
  assertOutboundAllowed("Embedding");
  if (!isSafeCredentialedUrl(config.endpoint)) return null;
  try {
    const payload = await withNetworkTimeout(async (signal) => {
      const response = await fetch(config.endpoint, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(config.apiKey ? { authorization: `Bearer ${config.apiKey}` } : {})
        },
        body: JSON.stringify({ model: config.model, input: text }),
        signal
      });
      if (!response.ok) {
        onFailure?.(`Embedding HTTP ${response.status}`);
        return null;
      }
      return (await response.json()) as {
        data?: Array<{ embedding?: number[] }>;
        embedding?: number[];
      };
    }, NETWORK_TIMEOUTS.semantic);
    if (!payload) return null;
    if (Array.isArray(payload?.embedding)) {
      return validEmbedding(payload.embedding, expectedDimension) ? payload.embedding : null;
    }
    const vector = payload?.data?.[0]?.embedding;
    return Array.isArray(vector) && validEmbedding(vector, expectedDimension) ? vector : null;
  } catch (error) {
    onFailure?.(await describeModelFailure(config.endpoint, error));
    return null;
  }
}

/** One text of one post, the same with or without its emoji. */
function whichText({ tweetId, text }: Pick<SemanticEntry, "tweetId" | "text">): string {
  return `${tweetId ?? "no-id"}:${(wordsOnly(text) || text).slice(0, 80)}`;
}

export function cosineSimilarity(a: number[], b: number[]): number {
  if (!validEmbedding(a) || !validEmbedding(b) || a.length !== b.length) return 0;
  const length = a.length;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < length; i++) {
    const av = a[i]!;
    const bv = b[i]!;
    dot += av * bv;
    normA += av * av;
    normB += bv * bv;
  }
  if (normA === 0 || normB === 0) return 0;
  const score = dot / (Math.sqrt(normA) * Math.sqrt(normB));
  return Number.isFinite(score) ? score : 0;
}

function isEntry(value: unknown): value is SemanticEntry {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as Partial<SemanticEntry>;
  return (
    typeof candidate.id === "string" &&
    (typeof candidate.tweetId === "string" || candidate.tweetId === null) &&
    (typeof candidate.handle === "string" || candidate.handle === null) &&
    typeof candidate.text === "string" &&
    typeof candidate.embeddedAt === "string" &&
    validEmbedding(candidate.vector)
  );
}

function validEmbedding(value: unknown, expectedDimension?: number): value is number[] {
  if (
    !Array.isArray(value) ||
    value.length === 0 ||
    value.length > MAX_VECTOR_DIMENSIONS ||
    (expectedDimension !== undefined && value.length !== expectedDimension)
  ) {
    return false;
  }
  return value.every((item) => typeof item === "number" && Number.isFinite(item));
}

function serializedBytes(state: SemanticIndexState): number {
  try {
    return new TextEncoder().encode(JSON.stringify(state)).byteLength;
  } catch {
    return Number.POSITIVE_INFINITY;
  }
}

function cloneState(state: SemanticIndexState): SemanticIndexState {
  return {
    model: state.model,
    entries: state.entries.map((entry) => ({ ...entry, vector: [...entry.vector] }))
  };
}
