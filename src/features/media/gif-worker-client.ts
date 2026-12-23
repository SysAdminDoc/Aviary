import type { ConvertedGif, GifLimits } from "./gif-convert.ts";

declare const __AVIARY_GIF_WORKER_SOURCE__: string;

/** The longest of X's clips takes seconds. A worker still busy after this isn't going to finish. */
const GIVE_UP_MS = 120_000;

/** One clip at a time, so a batch of them leaves the processor alone. */
let turn: Promise<unknown> = Promise.resolve();

/** Converts a clip in a worker of its own. Decoding and encoding would freeze the page. */
export function convertGifOffThread(
  bytes: Uint8Array,
  limits: GifLimits,
  signal?: AbortSignal
): Promise<ConvertedGif> {
  const mine = turn.then(() => {
    signal?.throwIfAborted();
    return runWorker(bytes, limits, signal);
  });
  turn = mine.catch(() => undefined);
  return mine;
}

async function runWorker(bytes: Uint8Array, limits: GifLimits, signal?: AbortSignal): Promise<ConvertedGif> {
  const source = typeof __AVIARY_GIF_WORKER_SOURCE__ === "string" ? __AVIARY_GIF_WORKER_SOURCE__ : "";
  if (!source || typeof Worker !== "function") throw new Error("This browser can't convert a GIF in the background.");
  const address = URL.createObjectURL(new Blob([source], { type: "text/javascript" }));
  let worker: Worker | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stop: (() => void) | undefined;
  try {
    const started = new Worker(address, { name: "aviary-gif" });
    worker = started;
    return await new Promise<ConvertedGif>((resolve, reject) => {
      timer = setTimeout(() => reject(new Error("Converting the GIF took too long.")), GIVE_UP_MS);
      stop = () => reject(signal?.reason);
      signal?.addEventListener("abort", stop);
      started.onmessage = ({ data }: MessageEvent<{ gif?: ConvertedGif; error?: { name: string; message: string } }>) => {
        if (data.gif) resolve(data.gif);
        else reject(Object.assign(new Error(data.error?.message), { name: data.error?.name }));
      };
      started.onerror = (event) => reject(new Error(event.message || "The GIF worker failed."));
      started.postMessage({ bytes, limits }, [bytes.buffer]);
    });
  } finally {
    clearTimeout(timer);
    if (stop) signal?.removeEventListener("abort", stop);
    worker?.terminate();
    URL.revokeObjectURL(address);
  }
}
