/**
 * Finds the encoded frames inside the kind of MP4 X makes from a GIF: one H.264 track in a plain,
 * unfragmented file. Anything else throws, and the caller saves the MP4 instead.
 *
 * Box layout from ISO/IEC 14496-12 (container) and 14496-15 (`avc1`/`avcC`).
 */

export interface Mp4Sample {
  offset: number;
  size: number;
  /** When the frame is shown, in seconds from the first one. Samples are in decode order. */
  time: number;
  key: boolean;
}

export interface Mp4Video {
  /** The WebCodecs name, such as `avc1.42c01f`. */
  codec: string;
  /** The `avcC` body the decoder needs as its `description`. */
  description: Uint8Array;
  width: number;
  height: number;
  /** Seconds from the first frame to the end of the last. */
  duration: number;
  samples: Mp4Sample[];
}

/** The part of a track that players show, in the track's own time units. */
interface Edit {
  from: number;
  to: number;
}

interface Box {
  type: string;
  start: number;
  end: number;
}

/** A file claiming more frames than this isn't a GIF, and its tables aren't worth trusting. */
const MAX_SAMPLES = 20_000;
/** `avc1` has 78 bytes of fixed fields between its header and its child boxes. */
const VISUAL_SAMPLE_ENTRY_BYTES = 78;
/** X's clips have about ten boxes at any level. */
const MAX_BOXES = 1_000;

export function readMp4Video(bytes: Uint8Array): Mp4Video {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const moov = need(boxes(view, 0, bytes.byteLength), "moov");
  for (const trak of boxes(view, moov.start, moov.end).filter((box) => box.type === "trak")) {
    const mdia = need(boxes(view, trak.start, trak.end), "mdia");
    const media = boxes(view, mdia.start, mdia.end);
    if (fourcc(view, need(media, "hdlr").start + 8) !== "vide") continue;
    const mdhd = need(media, "mdhd").start;
    const timescale = view.getUint32(mdhd + (view.getUint8(mdhd) === 1 ? 20 : 12));
    if (timescale === 0) throw new Error("The video has no time scale.");
    const minf = need(media, "minf");
    const stbl = need(boxes(view, minf.start, minf.end), "stbl");
    return readTrack(bytes, view, boxes(view, stbl.start, stbl.end), timescale, readEdit(view, moov, trak, timescale));
  }
  throw new Error("The file has no video track.");
}

function readTrack(bytes: Uint8Array, view: DataView, table: Box[], timescale: number, plays: Edit | null): Mp4Video {
  const stsd = need(table, "stsd");
  const entry = need(boxes(view, stsd.start + 8, stsd.end), "avc1");
  const avcC = need(boxes(view, entry.start + VISUAL_SAMPLE_ENTRY_BYTES, entry.end), "avcC");
  const description = bytes.slice(avcC.start, avcC.end);
  if (description.length < 7) throw new Error("The video has no decoder settings.");
  const codec = `avc1.${[...description.subarray(1, 4)].map((value) => value.toString(16).padStart(2, "0")).join("")}`;

  const sizes = readSizes(view, need(table, "stsz").start);
  const offsets = readOffsets(view, table, sizes);
  const { decodeTimes, lastDelta } = readDecodeTimes(view, need(table, "stts").start, sizes.length);
  const shifts = readShifts(view, table.find((box) => box.type === "ctts")?.start, sizes.length);
  const keys = readKeys(view, table.find((box) => box.type === "stss")?.start);

  const shown = decodeTimes.map((time, index) => time + shifts[index]!);
  const first = shown.reduce((low, time) => Math.min(low, time), Infinity);
  const last = shown.reduce((high, time) => Math.max(high, time), -Infinity);
  if (plays && (plays.from > first || plays.to < last)) throw new Error("The video file holds more than it plays.");
  return {
    codec,
    description,
    width: view.getUint16(entry.start + 24),
    height: view.getUint16(entry.start + 26),
    // The decode times alone end too early when a B-frame decodes after the last frame shown.
    duration: (last - first + lastDelta) / timescale,
    samples: sizes.map((size, index) => ({
      offset: offsets[index]!,
      size,
      time: (shown[index]! - first) / timescale,
      key: keys === null || keys.has(index + 1)
    }))
  };
}

/** Files with B-frames have one of these to skip the wait before the first frame, and X's do. */
function readEdit(view: DataView, moov: Box, trak: Box, timescale: number): Edit | null {
  const edts = boxes(view, trak.start, trak.end).find((box) => box.type === "edts");
  if (!edts) return null;
  const { start } = need(boxes(view, edts.start, edts.end), "elst");
  const wide = view.getUint8(start) === 1;
  const length = wide ? Number(view.getBigUint64(start + 8)) : view.getUint32(start + 8);
  const from = wide ? Number(view.getBigInt64(start + 16)) : view.getInt32(start + 12);
  const rate = view.getUint32(start + (wide ? 24 : 16));
  if (view.getUint32(start + 4) !== 1 || from < 0 || rate !== 0x10000) throw new Error("The video file is put together from parts.");
  const mvhd = need(boxes(view, moov.start, moov.end), "mvhd").start;
  const movieTimescale = view.getUint32(mvhd + (view.getUint8(mvhd) === 1 ? 20 : 12));
  // Lengths are in the whole file's units, which can be coarser. 0 means to the end.
  return { from, to: length === 0 ? Infinity : from + ((length + 1) * timescale) / movieTimescale };
}

function boxes(view: DataView, from: number, to: number): Box[] {
  const found: Box[] = [];
  let at = from;
  while (at + 8 <= to) {
    let size = view.getUint32(at);
    let header = 8;
    if (size === 1) {
      size = Number(view.getBigUint64(at + 8));
      header = 16;
    } else if (size === 0) {
      size = to - at;
    }
    if (size < header || at + size > to || found.length === MAX_BOXES) throw new Error("The video file is damaged.");
    found.push({ type: fourcc(view, at + 4), start: at + header, end: at + size });
    at += size;
  }
  return found;
}

function need(list: Box[], type: string): Box {
  const box = list.find((candidate) => candidate.type === type);
  if (!box) throw new Error(`The video file has no ${type} box.`);
  return box;
}

function fourcc(view: DataView, at: number): string {
  return String.fromCharCode(view.getUint8(at), view.getUint8(at + 1), view.getUint8(at + 2), view.getUint8(at + 3));
}

function readSizes(view: DataView, at: number): number[] {
  const fixed = view.getUint32(at + 4);
  const count = view.getUint32(at + 8);
  if (count === 0 || count > MAX_SAMPLES) throw new Error("The video has an unexpected number of frames.");
  return Array.from({ length: count }, (_, index) => fixed || view.getUint32(at + 12 + index * 4));
}

function readOffsets(view: DataView, table: Box[], sizes: number[]): number[] {
  const wide = table.find((box) => box.type === "co64");
  const chunks = (wide ?? need(table, "stco")).start;
  const chunkCount = view.getUint32(chunks + 4);
  const runs = need(table, "stsc").start;
  const runCount = view.getUint32(runs + 4);
  const offsets: number[] = [];
  for (let run = 0; run < runCount; run += 1) {
    const at = runs + 8 + run * 12;
    const firstChunk = view.getUint32(at);
    const perChunk = view.getUint32(at + 4);
    if (firstChunk === 0 || perChunk === 0) throw new Error("The video file is damaged.");
    const nextChunk = run + 1 < runCount ? view.getUint32(at + 12) : chunkCount + 1;
    for (let chunk = firstChunk; chunk < nextChunk && offsets.length < sizes.length; chunk += 1) {
      let offset = wide
        ? Number(view.getBigUint64(chunks + 8 + (chunk - 1) * 8))
        : view.getUint32(chunks + 8 + (chunk - 1) * 4);
      for (let index = 0; index < perChunk && offsets.length < sizes.length; index += 1) {
        const size = sizes[offsets.length]!;
        if (offset + size > view.byteLength) throw new Error("The video file is cut short.");
        offsets.push(offset);
        offset += size;
      }
    }
  }
  if (offsets.length !== sizes.length) throw new Error("The video file is missing frames.");
  return offsets;
}

function readDecodeTimes(view: DataView, at: number, count: number): { decodeTimes: number[]; lastDelta: number } {
  const decodeTimes: number[] = [];
  let time = 0;
  let lastDelta = 0;
  const entries = view.getUint32(at + 4);
  for (let entry = 0; entry < entries; entry += 1) {
    const repeat = view.getUint32(at + 8 + entry * 8);
    const delta = view.getUint32(at + 12 + entry * 8);
    for (let index = 0; index < repeat && decodeTimes.length < count; index += 1) {
      decodeTimes.push(time);
      time += delta;
      lastDelta = delta;
    }
  }
  if (decodeTimes.length !== count) throw new Error("The video is missing frame times.");
  return { decodeTimes, lastDelta };
}

/** How much later than its decode time each frame is shown. Only files with B-frames have these. */
function readShifts(view: DataView, at: number | undefined, count: number): number[] {
  const shifts = new Array<number>(count).fill(0);
  if (at === undefined) return shifts;
  let index = 0;
  const entries = view.getUint32(at + 4);
  for (let entry = 0; entry < entries; entry += 1) {
    const repeat = view.getUint32(at + 8 + entry * 8);
    // Version 1 makes these signed. Version 0 files in the wild write negative ones too.
    const shift = view.getInt32(at + 12 + entry * 8);
    for (let step = 0; step < repeat && index < count; step += 1) shifts[index++] = shift;
  }
  return shifts;
}

/** Frame numbers, counted from 1, that decode on their own. No table means every frame does. */
function readKeys(view: DataView, at: number | undefined): Set<number> | null {
  if (at === undefined) return null;
  const count = Math.min(view.getUint32(at + 4), MAX_SAMPLES);
  return new Set(Array.from({ length: count }, (_, index) => view.getUint32(at + 8 + index * 4)));
}
