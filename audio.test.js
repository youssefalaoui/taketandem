import test from 'node:test';
import assert from 'node:assert/strict';
import { advice, join, likeness, melody, problem, split, speech, srt, tighten, trim, wav } from './audio.js';

const R = 12000;
/** A buzzing voice whose pitch follows `hz(0..1)`, with silence around it. */
function voice(hz, secs = 1.5, level = 0.3, pad = 0.5) {
  const x = new Float32Array(Math.floor((secs + 2 * pad) * R));
  let p = 0;
  for (let i = 0; i < x.length; i++) {
    x[i] = Math.sin(i * 12.9898) * 0.0005;
    const t = i / R - pad;
    if (t < 0 || t > secs) continue;
    p += (2 * Math.PI * hz(t / secs)) / R;
    for (let k = 1; k < 6; k++) x[i] += (level * Math.sin(k * p)) / k / 1.8;
  }
  return x;
}
const tune = (hz, secs) => melody(trim(voice(hz, secs), R), R);
const falling = (t) => 150 - 50 * t, rising = (t) => 100 + 50 * t, flat = () => 120;

test('trim removes the silence around the voice', () => {
  const n = trim(voice(flat), R).length / R;
  assert.ok(n > 1.5 && n < 1.85, String(n));
});
/** The same voice in a noisy room, `db` below the voice, with a click before the first word. */
function noisy(x, db) {
  const y = x.slice(), top = 0.14 * 10 ** (-db / 20);
  let s = 1;
  for (let i = 0; i < y.length; i++) { s = (s * 48271) % 2147483647; y[i] += (s / 2147483647 - 0.5) * 3.4 * top; }
  for (let i = 0; i < R * 0.03; i++) y[Math.floor(R * 0.1) + i] += i % 2 ? 0.2 : -0.2;
  return y;
}
test('silence is cut in a noisy room, and a click is not speech', () => {
  for (const db of [30, 22, 15]) {
    const n = trim(noisy(voice(flat, 1.5, 0.3, 1.2), db), R).length / R;
    assert.ok(n > 1.45 && n < 1.85, `${db} dB: ${n}`);
  }
});
test('tighten shortens a long pause and leaves a short one', () => {
  const two = (pad) => { const a = voice(flat, 1, 0.3, pad), b = new Float32Array(a.length * 2); b.set(a); b.set(a, a.length); return noisy(b, 25); };
  const pause = (x) => { const p = speech(x, R); return (p[1][0] - p[0][1]) / R; };
  assert.ok(Math.abs(pause(two(0.5)) - 1) < 0.06);
  assert.ok(Math.abs(pause(tighten(two(0.5), R, 0.35)) - 0.35) < 0.06);
  assert.equal(tighten(two(0.12), R, 0.35).length, two(0.12).length);
});
test('a deep and a high voice with the same melody match', () => {
  assert.equal(advice(tune(falling), tune((t) => 1.7 * falling(t))).good, true);
});
test('a different melody is not called a match', () => {
  const wave = (n) => tune((t) => 120 + 30 * Math.sin(n * Math.PI * 2 * t));
  assert.ok(likeness(wave(1), wave(1)) > 0.95);
  assert.ok(likeness(wave(1), wave(3)) < 0.45);
  assert.doesNotMatch(advice(wave(1), wave(3)).text, /^Good/);
});
test('advice names a flat voice, a wrong ending, and the speed', () => {
  assert.match(advice(tune(falling), tune(flat)).text, /flat/);
  assert.match(advice(tune(falling), tune(rising)).text, /drop/);
  assert.match(advice(tune(rising), tune(falling)).text, /rise/);
  assert.match(advice(tune(falling, 2), tune(falling, 1)).text, /fast/);
});
test('recording problems are found', () => {
  assert.match(problem(new Float32Array(R), R), /almost nothing/);
  assert.match(problem(voice(flat).subarray(0.5 * R), R), /first word/);
  assert.equal(problem(voice(flat), R), '');
});
test('a soft voice in a normal room is kept, and its silence is cut', () => {
  // The voice is about 8 dB above the room.
  let seed = 1;
  const hiss = () => { seed = (seed * 16807) % 2147483647; return (seed / 2147483647 - 0.5) * 0.02; };
  const said = voice(flat, 1, 0.03), x = new Float32Array(said.length + 2 * R).map(hiss);
  said.forEach((v, i) => { x[R + i] += v; });
  assert.equal(problem(x, R), '');
  assert.ok(trim(x, R).length < said.length + 0.5 * R);
});
test('split makes lines for one breath and keeps every word', () => {
  assert.deepEqual(split('Dr. Bell called. It worked! "Really?" he said.\n\nNew part'), ['Dr. Bell called.', 'It worked!', '"Really?" he said.', 'New part']);
  assert.deepEqual(split('The U.S. economy grew at 5 p.m. today. It grew 3.5 percent.'), ['The U.S. economy grew at 5 p.m. today.', 'It grew 3.5 percent.']);
  assert.deepEqual(split('# Part 1\r\n---\r\n\u{1F600}\r\nHi.\r\n...'), ['# Part 1', 'Hi.']);
  assert.deepEqual(split(' \n --- '), []);
  assert.ok(split('word '.repeat(200)).every((l) => l.split(' ').length <= 40));
  const long = 'When the rain finally stopped after three long days of storms, the whole village walked down to the river, and nobody said a word.';
  const cut = split(long);
  assert.ok(cut.length > 1);
  assert.equal(cut.join(' '), long);
});
test('join evens the volume and gives the times', () => {
  const { sound, times } = join([{ text: 'a', sound: voice(flat, 1, 0.3) }, { text: 'b', sound: voice(flat, 1, 0.1) }], R);
  const top = (l) => Math.max(...sound.subarray(l.start * R, l.end * R).map(Math.abs));
  assert.ok(top(times[0]) / top(times[1]) < 2);
  assert.ok(times[1].start - times[0].end > 0.25);
  assert.match(srt(times), /^1\n00:00:00,300 --> /);
  assert.equal(wav(sound, R).byteLength, 44 + sound.length * 2);
});
