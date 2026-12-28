/**
 * The page's side of the device's own speech reading (04-045): one worker for
 * the whole app, started only when somebody asks for it.
 */
export type ToWorker = { type: "load" } | { type: "hear"; id: number; samples: Float32Array; names: readonly string[] | null };
export type FromWorker =
  | { type: "progress"; percent: number }
  | { type: "ready" }
  | { type: "failed"; message: string }
  /** `text` is null when the reading itself broke, which is not the same as hearing nothing. */
  | { type: "heard"; id: number; text: string | null };

export type SpeechEngine = {
  /** Fetches the files if they aren't here yet, and gets ready. Safe to call again, also after a failure. */
  load: (onProgress?: (percent: number) => void) => Promise<void>;
  /**
   * 16 kHz mono samples in, words out. With `names`, a careful reading that favours them and common home
   * words: better, and about three times the work. Without, a quick one for words still being said.
   */
  hear: (samples: Float32Array, names?: readonly string[]) => Promise<string>;
};

export function createSpeechEngine(startWorker: () => Worker): SpeechEngine {
  let worker: Worker | null = null;
  let loading: Promise<void> | null = null;
  let settle: { ready: () => void; failed: (error: Error) => void } | null = null;
  const progress = new Set<(percent: number) => void>();
  const waiting = new Map<number, { resolve: (text: string) => void; reject: (error: Error) => void }>();
  let nextId = 0;

  const broke = (message: string) => {
    const error = new Error(message);
    worker?.terminate();
    worker = null;
    loading = null;
    settle?.failed(error);
    settle = null;
    progress.clear();
    for (const { reject } of waiting.values()) reject(error);
    waiting.clear();
  };

  const onMessage = ({ data }: MessageEvent<FromWorker>) => {
    if (data.type === "progress") for (const tell of progress) tell(data.percent);
    else if (data.type === "failed") broke(data.message);
    else if (data.type === "ready") {
      settle?.ready();
      settle = null;
      progress.clear();
    } else {
      const asked = waiting.get(data.id);
      waiting.delete(data.id);
      if (data.text === null) asked?.reject(new Error("The speech could not be read."));
      else asked?.resolve(data.text);
    }
  };

  const load: SpeechEngine["load"] = (onProgress) => {
    if (onProgress) progress.add(onProgress);
    loading ??= new Promise<void>((resolve, reject) => {
      settle = { ready: resolve, failed: reject };
      try {
        worker = startWorker();
      } catch (thrown) {
        broke(thrown instanceof Error ? thrown.message : "The speech worker could not start.");
        return;
      }
      worker.onmessage = onMessage;
      worker.onerror = () => broke("The speech worker stopped.");
      worker.postMessage({ type: "load" } satisfies ToWorker);
    });
    return loading;
  };

  return {
    load,
    hear: async (samples, names) => {
      await load();
      return new Promise<string>((resolve, reject) => {
        nextId += 1;
        waiting.set(nextId, { resolve, reject });
        worker!.postMessage({ type: "hear", id: nextId, samples, names: names ?? null } satisfies ToWorker);
      });
    },
  };
}

let shared: SpeechEngine | null = null;

export function speechEngine(): SpeechEngine {
  shared ??= createSpeechEngine(() => new Worker(new URL("./worker.ts", import.meta.url), { type: "module" }));
  return shared;
}
