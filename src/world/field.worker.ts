import { field } from './field';

/** Computes a distance field off the main thread. The result is handed back on the port that came with the request. */
addEventListener('message', (e: MessageEvent<{ coverage: Uint8Array; width: number; height: number; to: MessagePort }>) => {
  const { coverage, width, height, to } = e.data;
  const distance = field(coverage, width, height);
  to.postMessage(distance, [distance.buffer]);
});
