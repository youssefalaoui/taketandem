// Sound helpers with no page code in them, so they can be tested in Node.

/** Root-mean-square level of every step of the sound. */
export function levels(x, step) {
  const out = [];
  for (let i = 0; i + step <= x.length; i += step) {
    let s = 0;
    for (let j = i; j < i + step; j++) s += x[j] * x[j];
    out.push(Math.sqrt(s / step));
  }
  return out;
}

const at = (list, p) => [...list].sort((a, b) => a - b)[Math.floor((list.length - 1) * p)] || 0;

/** How loud the voice is, ignoring the pauses. */
export const loudness = (x, rate) => at(levels(x, Math.floor(rate * 0.02)), 0.9);

/** Removes hum and desk rumble below the voice. */
export function highpass(x, rate, hz = 75) {
  const w = (2 * Math.PI * hz) / rate, k = Math.sin(w) / Math.SQRT2, c = Math.cos(w), n = 1 + k;
  const b0 = (1 + c) / 2 / n, b1 = -(1 + c) / n, a1 = (-2 * c) / n, a2 = (1 - k) / n;
  const y = new Float32Array(x.length);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const v = b0 * x[i] + b1 * x1 + b0 * x2 - a1 * y1 - a2 * y2;
    x2 = x1; x1 = x[i]; y2 = y1; y1 = v; y[i] = v;
  }
  return y;
}

/**
 * Where somebody speaks, as [first, last] sample pairs. What counts as speech is measured against the room:
 * in a room with a fan or a computer, "silence" is far from zero.
 */
export function speech(x, rate) {
  const w = Math.floor(rate * 0.02), L = levels(highpass(x, rate, 110), w);
  if (!L.length) return [];
  const voice = at(L, 0.95), room = at(L, 0.05);
  const low = Math.max(voice * 0.05, Math.min(room * 1.7, voice * 0.45), 0.0006);
  const high = Math.max(voice * 0.2, low * 1.3);
  const parts = [];
  for (let i = 0; i < L.length; i++) {
    if (L[i] <= low) continue;
    const from = i;
    let top = 0;
    while (i < L.length && L[i] > low) top = Math.max(top, L[i++]);
    parts.push({ from, to: i, sure: top > high && i - from >= 5 });
  }
  // A click, a breath or a chair is short or weak. It stays only when it touches a real word, like the "t" in "that".
  const near = 0.14 / 0.02;
  for (let i = 1; i < parts.length; i++) if (parts[i - 1].sure && parts[i].from - parts[i - 1].to <= near) parts[i].sure = true;
  for (let i = parts.length - 2; i >= 0; i--) if (parts[i + 1].sure && parts[i + 1].from - parts[i].to <= near) parts[i].sure = true;
  return parts.filter((p) => p.sure).map((p) => [p.from * w, Math.min(x.length, p.to * w)]);
}

/** Cuts the silence at both ends. `edge` seconds are dropped first: that is where the key press is heard. */
export function trim(x, rate, edge = 0) {
  const from = Math.min(x.length, Math.floor(edge * rate));
  const body = x.subarray(from, Math.max(from, x.length - from));
  const parts = speech(body, rate);
  if (!parts.length) return body.slice();
  return body.slice(Math.max(0, parts[0][0] - Math.floor(0.08 * rate)), Math.min(body.length, parts.at(-1)[1] + Math.floor(0.14 * rate)));
}

/** Shortens every silence inside a line that is longer than `most` seconds. The words are not touched. */
export function tighten(x, rate, most = 0.35) {
  const parts = speech(x, rate), keep = Math.floor((most * rate) / 2), fade = Math.floor(rate * 0.015);
  const cuts = [];
  for (let i = 1; i < parts.length; i++) {
    const a = parts[i - 1][1] + keep, b = parts[i][0] - keep;
    if (b - a > fade * 2) cuts.push([a, b]);
  }
  if (!cuts.length) return x;
  const out = new Float32Array(x.length - cuts.reduce((n, [a, b]) => n + b - a, 0));
  let n = 0, from = 0;
  for (const [a, b] of [...cuts, [x.length, x.length]]) {
    out.set(x.subarray(from, a), n);
    // The two sides are blended over the join, so that no click is heard.
    if (from) for (let j = 0; j < fade; j++) out[n + j] = x[from + j] * (j / fade) + (x[cuts[cuts.findIndex((c) => c[1] === from)][0] + j] ?? 0) * (1 - j / fade);
    n += a - from;
    from = b;
  }
  return out;
}

/**
 * The melody of a voice: one value every 20 ms, in half tones above or below the speaker's own middle,
 * or null where there is no voiced sound. A deep and a high voice can be compared this way.
 */
export function melody(x, rate) {
  const W = Math.floor(rate * 0.045), H = Math.floor(rate * 0.02);
  const lo = Math.floor(rate / 380), hi = Math.floor(rate / 70);
  let top = 0;
  for (const v of x) top = Math.max(top, Math.abs(v));
  const hz = [];
  for (let i = 0; i + W + hi < x.length; i += H) {
    let e = 0;
    for (let j = 0; j < W; j++) e += x[i + j] ** 2;
    if (Math.sqrt(e / W) < top * 0.03) { hz.push(0); continue; }
    let best = 0, lag = 0;
    const c = [];
    for (let k = lo; k <= hi; k++) {
      let s = 0, p = 0;
      for (let j = 0; j < W; j += 2) {
        s += x[i + j] * x[i + j + k];
        p += x[i + j + k] ** 2 + x[i + j] ** 2;
      }
      c[k] = (2 * s) / (p + 1e-9);
      if (c[k] > best) { best = c[k]; lag = k; }
    }
    if (best <= 0.6) { hz.push(0); continue; }
    // A shorter lag that is almost as good is the real one; the longer is an octave mistake.
    for (let k = lo + 1; k < lag * 0.7; k++) {
      if (c[k] > best * 0.92 && c[k] >= c[k - 1] && c[k] >= (c[k + 1] ?? 0)) { lag = k; break; }
    }
    hz.push(rate / lag);
  }
  const mid = at(hz.filter(Boolean), 0.5) || 1;
  const tones = hz.map((f) => (f ? 12 * Math.log2(f / mid) : null)).map((s) => (s !== null && Math.abs(s) < 11 ? s : null));
  const line = tones.map((s, i) => {
    if (s === null) return null;
    const near = tones.slice(Math.max(0, i - 2), i + 3).filter((q) => q !== null);
    return near.length < 3 ? null : at(near, 0.5);
  });
  return { line, secs: x.length / rate };
}

const shape = (m) => {
  const v = m.line.filter((s) => s !== null);
  if (v.length < 12) return null;
  const tail = v.slice(-Math.max(5, Math.floor(v.length * 0.15)));
  const mean = (l) => l.reduce((a, b) => a + b, 0) / l.length;
  return { range: at(v, 0.92) - at(v, 0.08), end: mean(tail) };
};

/** One plain sentence of advice: what to change so that the reading sounds like the example. */
export function advice(example, mine) {
  const e = shape(example), m = shape(mine);
  if (!e || !m) return { good: true, text: 'Kept. I could not follow the melody this time.' };
  const speed = mine.secs / example.secs;
  if (speed < 0.72) return { good: false, text: 'You were fast. Give the words more time.' };
  if (speed > 1.5) return { good: false, text: 'You were slow. Say it in one breath.' };
  if (m.range < e.range * 0.55 && e.range > 3) return { good: false, text: 'Your voice stayed flat. Let it go up and down more.' };
  if (e.end < -1.5 && m.end > 1) return { good: false, text: 'Let your voice drop on the last word.' };
  if (e.end > 1.5 && m.end < -1) return { good: false, text: 'Let your voice rise on the last word.' };
  if (likeness(example, mine) < 0.45) return { good: true, text: 'Kept. Compare the two lines on the picture, or go on.' };
  return { good: true, text: 'Good. Your melody follows mine.' };
}

/** How closely two melodies move together, from -1 to 1, both stretched to the same length. */
export function likeness(a, b) {
  const even = (m) => {
    const known = m.line.map((v, i) => [i, v]).filter(([, v]) => v !== null);
    const from = known[0][0], to = known.at(-1)[0], out = [];
    for (let k = 0, j = 0; k < 40; k++) {
      const t = from + ((to - from) * k) / 39;
      while (j < known.length - 2 && known[j + 1][0] < t) j++;
      const [i0, v0] = known[j], [i1, v1] = known[j + 1];
      out.push(v0 + (v1 - v0) * Math.max(0, Math.min(1, (t - i0) / (i1 - i0))));
    }
    return out;
  };
  const x = even(a), y = even(b), mean = (l) => l.reduce((p, q) => p + q, 0) / l.length;
  const mx = mean(x), my = mean(y);
  let xy = 0, xx = 0, yy = 0;
  x.forEach((v, i) => { xy += (v - mx) * (y[i] - my); xx += (v - mx) ** 2; yy += (y[i] - my) ** 2; });
  return xy / Math.sqrt(xx * yy + 1e-9);
}

/** Problems with the recording itself. The voice is judged against the room, not against full volume. */
export function problem(x, rate) {
  const L = levels(highpass(x, rate, 110), Math.floor(rate * 0.02));
  let top = 0;
  for (const v of x) top = Math.max(top, Math.abs(v));
  const voice = at(L, 0.9), room = at(L, 0.1);
  if (top < 0.006) return 'I heard almost nothing. Is the right microphone chosen?';
  if (top >= 0.99) return 'Too loud in places. Move back a little.';
  if (L.slice(0, 6).every((v) => v > voice * 0.3 && v > room * 3)) return 'The first word may be cut. Wait for "Your turn".';
  if (top < 0.15 && voice < room * 2) return 'The room is almost as loud as you. Move closer to the microphone.';
  return '';
}

const ABBREVIATION = /(?:^|\s)(?:Mr|Mrs|Ms|Dr|Prof|St|Jr|Sr|vs|etc|e\.g|i\.e|No|(?:[A-Z]\.)*[A-Z])\.$/;

/** Cuts a script into lines that can be said in one breath. Lines without any word, such as "---", are left out. */
export function split(script, most = 20) {
  const out = [];
  for (const para of script.split(/[\r\n]+/).map((p) => p.replace(/\s+/g, ' ').trim()).filter(Boolean)) {
    let line = '';
    const sentences = [];
    const parts = para.split(/(?<=[.!?\u2026]["'\u201d\u2019)]*)\s+/);
    parts.forEach((part, i) => {
      line = line ? line + ' ' + part : part;
      const goesOn = /^["'\u201c(]?\p{Ll}/u.test(parts[i + 1] || '');
      if (!goesOn && !ABBREVIATION.test(line)) { sentences.push(line); line = ''; }
    });
    if (line) sentences.push(line);
    for (const s of sentences) out.push(...breaths(s, most));
  }
  return out.filter((l) => /[\p{L}\p{N}]/u.test(l));
}

function breaths(s, most) {
  const words = s.split(' ');
  if (words.length <= most) return [s];
  // The pause closest to the middle, if there is one with enough words on both sides.
  let cut = 0;
  for (let i = 4; i <= words.length - 4; i++) {
    if (/[,;:\u2014]$/.test(words[i - 1]) && Math.abs(i - words.length / 2) < Math.abs(cut - words.length / 2)) cut = i;
  }
  // No pause to use. Only a line that is far too long is cut between two words.
  if (!cut && words.length > most * 2) cut = Math.ceil(words.length / 2);
  if (!cut) return [s];
  return [...breaths(words.slice(0, cut).join(' '), most), ...breaths(words.slice(cut).join(' '), most)];
}

/** Joins the takes into one voiceover, evens the volume, and says where every line starts and ends. */
export function join(takes, rate, { pause = 0.3, most = 0.35 } = {}) {
  const clips = takes.map((t) => tighten(trim(highpass(t.sound, rate), rate, t.edge ?? 0), rate, most));
  const loud = clips.map((c) => Math.max(0.0005, loudness(c, rate)));
  const usual = at(loud, 0.5);
  const gap = Math.round(pause * rate);
  const total = clips.reduce((n, c) => n + c.length + gap, gap);
  const sound = new Float32Array(total), times = [];
  const fade = Math.floor(rate * 0.01);
  const soft = (v) => { const a = Math.abs(v); return a <= 0.6 ? v : Math.sign(v) * (0.6 + 0.35 * Math.tanh((a - 0.6) / 0.35)); };
  let n = gap;
  clips.forEach((c, i) => {
    // Half of the difference between lines is removed: enough to hide a moved microphone, and emphasis stays.
    const gain = Math.min(25, 0.13 / Math.sqrt(usual * loud[i]));
    for (let j = 0; j < c.length; j++) sound[n + j] = soft(c[j] * gain * Math.min(1, j / fade, (c.length - 1 - j) / fade));
    times.push({ text: takes[i].text, start: n / rate, end: (n + c.length) / rate });
    n += c.length + gap;
  });
  return { sound, times };
}

/** A 16-bit mono WAV file. */
export function wav(sound, rate) {
  const b = new DataView(new ArrayBuffer(44 + sound.length * 2));
  const word = (o, s) => [...s].forEach((c, i) => b.setUint8(o + i, c.charCodeAt(0)));
  word(0, 'RIFF'); b.setUint32(4, 36 + sound.length * 2, true); word(8, 'WAVEfmt ');
  b.setUint32(16, 16, true); b.setUint16(20, 1, true); b.setUint16(22, 1, true);
  b.setUint32(24, rate, true); b.setUint32(28, rate * 2, true); b.setUint16(32, 2, true); b.setUint16(34, 16, true);
  word(36, 'data'); b.setUint32(40, sound.length * 2, true);
  for (let i = 0; i < sound.length; i++) b.setInt16(44 + i * 2, Math.max(-1, Math.min(1, sound[i])) * 32767, true);
  return b.buffer;
}

/** Captions for the voiceover, one per line. */
export function srt(times) {
  const t = (s) => {
    const ms = Math.round(s * 1000), p = (v, n = 2) => String(v).padStart(n, '0');
    return `${p(Math.floor(ms / 3600000))}:${p(Math.floor(ms / 60000) % 60)}:${p(Math.floor(ms / 1000) % 60)},${p(ms % 1000, 3)}`;
  };
  return times.map((l, i) => `${i + 1}\n${t(l.start)} --> ${t(l.end)}\n${l.text}\n`).join('\n');
}
