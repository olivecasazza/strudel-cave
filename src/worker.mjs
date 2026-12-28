// Traces edited caves off the main thread. In: { id, opts }; out: { id, wav, seconds, metrics }.
import { buildProfile } from './profile.mjs';

self.onmessage = ({ data: { id, opts } }) => {
  try {
    const { wav, seconds, metrics } = buildProfile(opts);
    self.postMessage({ id, wav, seconds, metrics }, [wav.buffer]);
  } catch (error) {
    self.postMessage({ id, error: String(error.message ?? error) });
  }
};
