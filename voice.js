// The example voice. It runs here, in a worker on the reader's own computer; the script is never sent anywhere.
import { KokoroTTS, env } from './vendor/kokoro.web.js';

env.wasmPaths = new URL('./vendor/', import.meta.url).href;

let model;
const load = () => (model ??= KokoroTTS.from_pretrained('onnx-community/Kokoro-82M-v1.0-ONNX', {
  dtype: 'q8',
  device: 'wasm',
  progress_callback: (p) => {
    if (p.status === 'progress' && p.file.endsWith('.onnx')) postMessage({ loaded: p.loaded, total: p.total });
  },
}).catch((e) => { model = undefined; throw e; }));

// One line at a time, in the order asked for.
let queue = Promise.resolve();
onmessage = ({ data: { id, text, voice, speed } }) => {
  queue = queue.then(async () => {
    try {
      const out = await (await load()).generate(text, { voice, speed });
      postMessage({ id, sound: out.audio, rate: out.sampling_rate }, [out.audio.buffer]);
    } catch (e) {
      postMessage({ id, error: String(e?.message || e) });
    }
  });
};
