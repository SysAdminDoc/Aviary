/**
 * Where a codec string came from, kept beside the codec itself.
 *
 * A codec name is evidence about a stream, not a measurement of quality and not proof that the
 * file plays. X has shipped a declared AVC stream inside a container the browser then refused, and
 * it omits the field entirely on plenty of renditions that play fine. Recording the source keeps
 * "X told us" apart from "we read it off a source element", so neither can be mistaken for the
 * other or for playback.
 */
export type CodecEvidenceSource = "graphql-variant" | "source-element";

export interface VideoVariant {
  url: string;
  type: string;
  width: number | null;
  height: number | null;
  bitrate: number | null;
  /** Optional rendition evidence carried by X when it is available. */
  codec?: string | null;
  /** Where `codec` was read. Absent whenever `codec` is absent. */
  codecSource?: CodecEvidenceSource | null;
  /**
   * The browser rendered frames from this exact URL on this page. Separate from any codec claim:
   * a stream can be named and unplayable, or unnamed and playing right now.
   */
  playbackObserved?: boolean;
  /** Sources may be combined when the same signed URL is observed more than once. */
  provenance?: string | null;
}

export interface SubtitleTrack {
  url: string;
  type: string;
  language: string | null;
  label: string | null;
}

/**
 * Combines two observations of one exact, validated resource without mutating either caller.
 * Numeric evidence keeps the richest known value. Text evidence uses a deterministic precedence so
 * arrival order cannot change the selected rendition, while provenance retains every source label.
 */
export function mergeVideoVariant(left: VideoVariant, right: VideoVariant): VideoVariant {
  if (left.url !== right.url) {
    return { ...left };
  }
  const merged: VideoVariant = {
    url: left.url,
    type: chooseVariantType(left.url, left.type, right.type),
    width: maxKnown(left.width, right.width),
    height: maxKnown(left.height, right.height),
    bitrate: maxKnown(left.bitrate, right.bitrate)
  };
  if ("codec" in left || "codec" in right) {
    merged.codec = chooseKnownText(left.codec, right.codec);
    const source = merged.codec === left.codec ? left.codecSource : right.codecSource;
    merged.codecSource = merged.codec ? source ?? null : null;
  }
  if (left.playbackObserved || right.playbackObserved) {
    merged.playbackObserved = true;
  }
  if ("provenance" in left || "provenance" in right) {
    merged.provenance = mergeProvenance(left.provenance, right.provenance);
  }
  return merged;
}

/** Merges variants by exact URL, retaining signed query parameters and a stable order. */
export function mergeVideoVariants(
  existing: readonly VideoVariant[],
  incoming: readonly VideoVariant[]
): VideoVariant[] {
  const merged = new Map<string, VideoVariant>();
  for (const variant of [...existing, ...incoming]) {
    const previous = merged.get(variant.url);
    merged.set(
      variant.url,
      previous ? mergeVideoVariant(previous, variant) : { ...variant }
    );
  }
  return [...merged.values()].sort((left, right) => compareStable(left.url, right.url));
}

export function compareStable(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function maxKnown(left: number | null, right: number | null): number | null {
  if (left === null && right === null) return null;
  return Math.max(left ?? 0, right ?? 0) || null;
}

function chooseKnownText(left: string | null | undefined, right: string | null | undefined): string | null {
  const values = [left, right]
    .filter((value): value is string => typeof value === "string" && value.trim().length > 0)
    .map((value) => value.trim());
  return [...new Set(values)].sort(compareStable)[0] ?? null;
}

function mergeProvenance(
  left: string | null | undefined,
  right: string | null | undefined
): string | null {
  const values = [left, right]
    .flatMap((value) => (typeof value === "string" ? value.split("|") : []))
    .map((value) => value.trim())
    .filter(Boolean);
  return [...new Set(values)].sort(compareStable).join("|") || null;
}

function chooseVariantType(url: string, left: string, right: string): string {
  const types = [...new Set([left, right].map((value) => value.trim()).filter(Boolean))];
  if (types.length === 0) return "video/mp4";
  return types.sort((a, b) => {
    const scoreDiff = variantTypeScore(url, b) - variantTypeScore(url, a);
    return scoreDiff !== 0 ? scoreDiff : compareStable(a, b);
  })[0]!;
}

function variantTypeScore(url: string, type: string): number {
  const lowerType = type.toLowerCase();
  const lowerUrl = url.toLowerCase();
  let score = 0;
  if (lowerType === "video/mp4") score += 40;
  else if (lowerType.startsWith("video/")) score += 30;
  else if (lowerType === "audio/mp4") score += 35;
  else if (lowerType.startsWith("audio/")) score += 25;
  if (/(?:mpegurl|dash\+xml)/i.test(lowerType)) score -= 100;
  for (const extension of ["mp4", "webm", "mov", "m4a", "mp3", "ogg", "opus", "wav"]) {
    if (new RegExp(`\\.${extension}(?:[?#]|$)`, "i").test(lowerUrl) && lowerType.includes(extension)) {
      score += 50;
    }
  }
  return score;
}
