import { convertMp4ToGif, type GifLimits } from "../features/media/gif-convert.ts";

interface WorkerScope {
  onmessage: ((event: MessageEvent<{ bytes: Uint8Array; limits: GifLimits }>) => void) | null;
  postMessage(message: unknown, transfer?: Transferable[]): void;
}

const scope = globalThis as unknown as WorkerScope;

scope.onmessage = ({ data: { bytes, limits } }) => {
  void convertMp4ToGif(bytes, limits).then(
    (gif) => scope.postMessage({ gif }, [gif.data.buffer]),
    // A cloned error loses any name that isn't one of the language's own.
    (error: Error) => scope.postMessage({ error: { name: error.name, message: error.message } })
  );
};
