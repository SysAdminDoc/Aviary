import { GifEncoder } from "./gif-encoder.ts";
import { readMp4Video, type Mp4Video } from "./mp4-samples.ts";

export interface GifLimits {
  /** The longest side of the picture. Bigger clips are scaled down to it. */
  maxSide: number;
  /** Past this many bytes the conversion stops. */
  maxBytes: number;
  tolerance?: number;
}

export interface ConvertedGif {
  data: Uint8Array;
  width: number;
  height: number;
  frames: number;
}

/** The finished GIF would be bigger than anything would take. The MP4 is the better file. */
export class GifTooLargeError extends Error {
  constructor() {
    super("This clip is too large to save as a GIF.");
    this.name = "GifTooLargeError";
  }
}

/** Browsers play a frame shorter than this at a tenth of a second instead. */
const MIN_FRAME = 2;
/** Frames waiting in the decoder. Enough to keep it busy without holding the whole clip. */
const MAX_WAITING = 8;

/**
 * When each frame goes up, in hundredths of a second, keyed by its time in the video. Frames that
 * would be on screen too briefly to show are left out, and the ones around them keep their times.
 * That goes for the last one too: X ends a clip by showing its last picture again for 1 ms, which
 * is how the MP4 says how long that picture stays up.
 */
export function gifFrameStarts(video: Pick<Mp4Video, "samples" | "duration">): Map<number, number> {
  const times = video.samples.map((sample) => sample.time).sort((left, right) => left - right);
  const end = Math.round(video.duration * 100);
  const starts = new Map<number, number>();
  let last = -Infinity;
  for (const time of times) {
    const start = Math.round(time * 100);
    if (starts.size > 0 && (start - last < MIN_FRAME || end - start < MIN_FRAME)) continue;
    starts.set(microseconds(time), start);
    last = start;
  }
  return starts;
}

/** Turns one of X's GIF videos back into a GIF. It takes up to a few seconds, so run it in a worker. */
export async function convertMp4ToGif(bytes: Uint8Array, limits: GifLimits): Promise<ConvertedGif> {
  const video = readMp4Video(bytes);
  const config: VideoDecoderConfig = {
    codec: video.codec,
    description: video.description,
    codedWidth: video.width,
    codedHeight: video.height,
    // X's clips don't say which colors they use. Players take that as BT.601 under 720 lines, while
    // the decoder on its own takes BT.709 at every size and shifts the colors.
    ...(video.height < 720 && {
      colorSpace: { matrix: "smpte170m", primaries: "smpte170m", transfer: "smpte170m", fullRange: false }
    })
  };
  if (typeof VideoDecoder !== "function" || !(await VideoDecoder.isConfigSupported(config)).supported) {
    throw new Error("This browser can't read the video.");
  }
  const scale = Math.min(1, limits.maxSide / Math.max(video.width, video.height));
  const width = Math.max(1, Math.round(video.width * scale));
  const height = Math.max(1, Math.round(video.height * scale));
  const context = new OffscreenCanvas(width, height).getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("This browser can't draw the video.");
  requireTrueColors(context, width, height);
  context.imageSmoothingQuality = "high";

  const starts = gifFrameStarts(video);
  const encoder = new GifEncoder(width, height, limits.tolerance);
  let frames = 0;
  const failures: unknown[] = [];
  const decoder = new VideoDecoder({
    output: (frame) => {
      try {
        const start = starts.get(frame.timestamp);
        if (failures.length > 0 || start === undefined) return;
        context.drawImage(frame, 0, 0, width, height);
        encoder.addFrame(context.getImageData(0, 0, width, height).data, start);
        frames += 1;
        if (encoder.byteLength > limits.maxBytes) failures.push(new GifTooLargeError());
      } catch (error) {
        failures.push(error);
      } finally {
        frame.close();
      }
    },
    error: (error) => {
      failures.push(error);
    }
  });
  try {
    decoder.configure(config);
    for (const sample of video.samples) {
      while (decoder.decodeQueueSize >= MAX_WAITING && failures.length === 0) {
        await new Promise<void>((resolve) => {
          setTimeout(resolve, 1);
        });
      }
      if (failures.length > 0) break;
      decoder.decode(new EncodedVideoChunk({
        type: sample.key ? "key" : "delta",
        timestamp: microseconds(sample.time),
        data: bytes.subarray(sample.offset, sample.offset + sample.size)
      }));
    }
    if (failures.length === 0) await decoder.flush();
  } catch (error) {
    // The decoder's own error came first, and says more than the "closed codec" this one reports.
    failures.push(error);
  } finally {
    if (decoder.state !== "closed") decoder.close();
  }
  if (failures.length > 0) throw failures[0];
  if (frames !== starts.size) throw new Error("Some of the video's frames didn't decode.");
  return { data: encoder.finish(Math.round(video.duration * 100)), width, height, frames };
}

/**
 * A browser set to resist fingerprinting hands back noise or plain white in place of a canvas's
 * pixels. A GIF made from those would be garbage, so a known color has to come back first.
 */
function requireTrueColors(context: OffscreenCanvasRenderingContext2D, width: number, height: number): void {
  const color = [200, 90, 30];
  context.fillStyle = `rgb(${color.join(" ")})`;
  context.fillRect(0, 0, width, height);
  const { data } = context.getImageData(0, 0, width, height);
  for (const at of [0, Math.floor((width * height) / 2) * 4, data.length - 4]) {
    if (color.some((value, channel) => Math.abs(value - data[at + channel]!) > 8)) {
      throw new Error("This browser hides what's on a canvas.");
    }
  }
}

function microseconds(seconds: number): number {
  return Math.round(seconds * 1_000_000);
}
