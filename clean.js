// Takes the room noise out of a recording. Like the voice, it runs here on the reader's own computer.
import { OfflineAudioPipeline } from './vendor/clean/index.js';

let binary;
let queue = Promise.resolve();
onmessage = ({ data: { id, sound, limit } }) => {
  queue = queue.then(async () => {
    let p;
    try {
      binary ??= await fetch(new URL('./vendor/clean/deepfilter.wasm', import.meta.url)).then((r) => { if (!r.ok) throw Error('missing file'); return r.arrayBuffer(); });
      p = await OfflineAudioPipeline.create({ initialModule: 'deepfilternet', deepFilterConfig: { attenLimDb: limit }, wasmBinaries: { deepfilter: binary.slice(0) } });
      // The filter needs a moment to learn the room, so it hears the start twice and answers a little late.
      const lead = Math.min(24000, sound.length), late = 4800, all = new Float32Array(lead + sound.length + late);
      all.set(sound.subarray(0, lead).slice().reverse());
      all.set(sound, lead);
      const out = new Float32Array(all.length);
      let n = 0;
      for (const part of [p.process(all), p.flush()]) { out.set(part.subarray(0, out.length - n), n); n += part.length; }
      // It looks 40 ms ahead (1920 samples at 48 kHz), which is taken off again here.
      const clean = out.slice(lead + 1920, lead + 1920 + sound.length);
      postMessage({ id, sound: clean }, [clean.buffer]);
    } catch (e) {
      postMessage({ id, error: String(e?.message || e) });
    } finally { p?.release(); }
  });
};
