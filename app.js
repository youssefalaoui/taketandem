import { advice, highpass, join, melody, problem, split, srt, tighten, trim, wav } from './audio.js';

const $ = (id) => document.getElementById(id);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const VOICES = { af_heart: 'Heart, warm', af_bella: 'Bella, bright', am_fenrir: 'Fenrir, strong', am_michael: 'Michael, calm', am_puck: 'Puck, playful', bf_emma: 'Emma, British', bm_george: 'George, British' };
const SAMPLE = `Did you know that your brain edits what you see?
Every time you move your eyes, you go blind for a moment.
You never notice, because your brain fills the gap with a guess.
So right now, part of what you see is not really there!`;
const LOW = 12000; // enough for melody and checks
const FULL = 48000; // for the saved file
const MEASURE = 2; // goes up when the melody is measured in a new way, so that older takes are measured again

let lines = [], at = 0, settings = {};
let recorder = null, busy = false, turn = 0;
let run = null; // the automatic run that is going on
let waiting = null; // the line whose example the reader is waiting for
const current = () => lines[at];
const auto = () => settings.mode !== 'manual';
const open = (l) => !l.take;

/**
 * The large words that tell what is going on right now.
 * `kind` is "work" (please wait), "hear" (a sound is playing), "turn" (speak now), or nothing.
 */
function say(text, kind = '') {
  $('say').textContent = text;
  $('now').dataset.kind = kind;
}

// ---------- What is kept in this browser: one take per line, found again by its words, and the example sounds ----------
function shelf(name, store) {
  let db;
  const get = () => (db ??= new Promise((ok, no) => {
    const q = indexedDB.open(name, 1);
    q.onupgradeneeded = () => q.result.createObjectStore(store);
    q.onsuccess = () => ok(q.result);
    q.onerror = () => no(q.error);
  }));
  return async (mode, work) => {
    const d = await get();
    return new Promise((ok, no) => {
      const t = d.transaction(store, mode), q = work(t.objectStore(store));
      t.oncomplete = () => ok(q?.result);
      t.onerror = t.onabort = () => no(t.error);
    });
  };
}
// "say-it-back" was the first name of this tool. It stays here, so that recordings made before are still found.
const disk = shelf('say-it-back', 'takes'), heard = shelf('say-it-back-examples', 'sounds');

// ---------- The two helpers that work in the background: the example voice, and the cleaning ----------
function helper(file, news = () => {}) {
  const jobs = new Map();
  let worker = null, n = 0;
  return (data, move = []) => new Promise((ok, no) => {
    if (!worker) {
      worker = new Worker(file, { type: 'module' });
      worker.onmessage = ({ data: d }) => {
        const j = jobs.get(d.id);
        if (!j) return news(d);
        jobs.delete(d.id);
        d.error ? j.no(Error(d.error)) : j.ok(d);
      };
      // A worker that broke is thrown away, so that the next try gets a new one.
      worker.onerror = () => { worker.terminate(); worker = null; for (const j of jobs.values()) j.no(Error(file)); jobs.clear(); };
    }
    jobs.set(++n, { ok, no });
    worker.postMessage({ ...data, id: n }, move);
  });
}
const speak = helper('voice.js', (d) => {
  if (waiting && waiting === current()) say(d.loaded < d.total ? `Downloading the voice, ${Math.round((100 * d.loaded) / d.total)}%. Only this once.` : 'Waking up the voice', 'work');
});
const scrub = helper('clean.js');

// ---------- Example sounds, prepared before they are needed ----------
const examples = new Map(), waiters = new Map();
const name = (l) => `${settings.voice}|${settings.speed}|${l.text}`;
const sample = (l) => examples.get(name(l));
let making = false;

/** The line on the page first, then the ones that come after it. */
function plan() {
  const after = [...lines.slice(at + 1), ...lines.slice(0, at)];
  return [current(), ...(auto() ? after.filter(open) : after)].slice(0, 7).filter(Boolean);
}
async function prepare() {
  if (making) return;
  const l = plan().find((x) => !examples.has(name(x)));
  if (!l) return;
  const id = name(l);
  making = true;
  let e, wrong;
  try {
    let d = await heard('readonly', (s) => s.get(id)).catch(() => null);
    if (!d) {
      d = await speak({ text: l.text, voice: settings.voice, speed: +settings.speed });
      const small = Int16Array.from(d.sound, (v) => Math.max(-1, Math.min(1, v)) * 32767);
      heard('readwrite', (s) => s.put({ small, rate: d.rate }, id)).catch(() => {});
      d = { small, rate: d.rate };
    }
    const x = trim(Float32Array.from(d.small, (v) => v / 32767), d.rate);
    e = { sound: x, rate: d.rate, tune: melody(await resample(x, d.rate, LOW), LOW) };
    examples.set(id, e);
    if (examples.size > 60) examples.delete(examples.keys().next().value);
  } catch (error) { console.error(error); wrong = error; }
  making = false;
  if (lines.length && name(current()) === id && e) draw();
  for (const w of waiters.get(id) || []) wrong ? w.no(wrong) : w.ok(e);
  waiters.delete(id);
  if (!wrong || waiters.size) prepare();
}
function example(l) {
  const e = sample(l);
  if (e) return Promise.resolve(e);
  const p = new Promise((ok, no) => { waiters.set(name(l), [...(waiters.get(name(l)) || []), { ok, no }]); });
  prepare();
  return p;
}

// ---------- Cleaning ----------
/** The take at full quality, cleaned the way the reader chose. The recording itself is never changed. */
function voice(take) {
  const limit = +$('clean').value;
  if (take.ready?.limit === limit) return take.ready.sound;
  const sound = decode(take.blob, FULL).then(async (x) => (limit ? (await scrub({ sound: x, limit }, [x.buffer])).sound : x));
  const mine = take.ready = { limit, sound, done: false };
  sound.then(() => { mine.done = true; }, () => { if (take.ready === mine) take.ready = null; });
  return sound;
}

// ---------- Sound in and out ----------
let context;
const speakers = () => (context ??= new AudioContext());
async function resample(x, from, to) {
  const c = new OfflineAudioContext(1, Math.max(1, Math.ceil((x.length * to) / from)), to), s = c.createBufferSource();
  s.buffer = c.createBuffer(1, x.length, from);
  s.buffer.copyToChannel(x, 0);
  s.connect(c.destination);
  s.start();
  return (await c.startRendering()).getChannelData(0);
}
const decode = async (blob, rate) => (await new OfflineAudioContext(1, 1, rate).decodeAudioData(await blob.arrayBuffer())).getChannelData(0);

let playing, all = false;
function hush() { turn++; try { playing?.stop(); } catch {} playing = null; mouth(0); }
/** Plays a sound and answers true if it was heard to its end. */
async function play(x, rate, robot) {
  hush();
  const c = speakers(), me = turn;
  await c.resume();
  if (turn !== me) return false;
  const s = c.createBufferSource(), a = c.createAnalyser(), buf = new Float32Array(512);
  s.buffer = c.createBuffer(1, x.length, rate);
  s.buffer.copyToChannel(x, 0);
  s.connect(a).connect(c.destination);
  a.fftSize = 512;
  playing = s;
  const done = new Promise((r) => { s.onended = r; });
  s.start();
  if (robot) (function move() { if (turn !== me || playing !== s) return; a.getFloatTimeDomainData(buf); mouth(Math.hypot(...buf) / 22); requestAnimationFrame(move); })();
  // Without a sound device some browsers never say that the sound has ended.
  await Promise.race([done, wait((x.length / rate) * 1000 + 3000)]);
  if (playing === s) { playing = null; mouth(0); }
  return turn === me;
}
function mouth(wide) {
  const h = 4 + Math.min(1, wide * 5) * 14;
  $('mouth').setAttribute('height', h);
  $('mouth').setAttribute('y', 96 - h / 2);
}

async function listen() {
  const l = current();
  hush();
  const me = turn;
  try {
    if (!sample(l)) { waiting = l; say('Preparing the example', 'work'); }
    const e = await example(l);
    if (turn !== me || l !== current()) return false;
    say('Listen', 'hear');
    const whole = await play(e.sound, e.rate, true);
    if (whole && !run) say(l.take ? 'That was the example.' : 'Press Record, and say it back.');
    return whole;
  } catch (e) {
    if (l === current() && turn === me) say('The example voice did not load. Check your connection and try again. You can still record one line at a time.');
    return false;
  } finally { if (waiting === l) waiting = null; }
}

async function hearMine() {
  const l = current(), t = l.take;
  if (!t) return;
  hush();
  const me = turn;
  if (!t.ready?.done) say(+$('clean').value ? 'Cleaning your recording' : 'Opening your recording', 'work');
  let raw = false;
  // The recording is still there when the cleaning fails.
  const x = await voice(t).catch(() => { raw = true; return decode(t.blob, FULL); }).catch(() => null);
  if (turn !== me || l !== current()) return;
  if (!x) { say('This recording could not be opened. Record the line again.'); return; }
  say(raw ? 'Your recording, not cleaned' : 'Your recording', 'hear');
  if (await play(tighten(trim(highpass(x, FULL), FULL, t.edge), FULL, +$('voids').value), FULL)) say(t.advice || 'That was your recording.');
}

// ---------- Recording ----------
let stream, resting, toss;
async function microphone() {
  if (stream?.getAudioTracks()[0]?.readyState === 'live') return stream;
  const id = $('mic').value;
  // The browser's own cleaning is off: it hurts a voiceover more than it helps.
  stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1, ...(id ? { deviceId: { ideal: id } } : {}) } });
  const found = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'audioinput' && d.deviceId);
  const used = stream.getAudioTracks()[0].getSettings().deviceId;
  $('mic').replaceChildren(...found.map((d) => new Option(d.label, d.deviceId, false, d.deviceId === used)));
  $('mics').hidden = found.length < 2;
  return stream;
}
/** Turns the microphone off when it has not been used for a while. */
function rest() {
  clearTimeout(resting);
  resting = setTimeout(() => { if (recorder || run) return rest(); stream?.getTracks().forEach((t) => t.stop()); stream = null; }, 20000);
}

/** Records one take of the current line. Answers with the advice, or null if nothing was kept. */
async function record(mine) {
  if (recorder || busy) return null;
  hush();
  busy = true;
  clearTimeout(resting);
  const l = current();
  let m;
  try {
    say('Opening the microphone', 'work');
    const s = await microphone();
    // Paused, or gone to another page, while the browser was asking for the microphone.
    if ((mine && run !== mine) || $('studio').hidden) { rest(); return null; }
    const type = ['audio/webm;codecs=opus', 'audio/mp4'].find((t) => MediaRecorder.isTypeSupported(t));
    m = new MediaRecorder(s, { ...(type ? { mimeType: type } : {}), audioBitsPerSecond: 192000 });
  } catch (e) {
    say(e.name === 'NotFoundError' ? 'No microphone was found. Connect one and try again.' : 'The microphone is not available. Allow it for this page, then try again.');
    return null;
  } finally { busy = false; }
  const parts = [];
  let began = 0, why = '';
  const giveUp = (reason) => { why ||= reason; if (m.state !== 'inactive') m.stop(); };
  toss = giveUp;
  stream.getAudioTracks()[0].onended = () => giveUp('The microphone was disconnected. Connect it and record this line again.');
  recorder = m;
  const stopped = new Promise((r) => { m.onstop = r; });
  // A microphone can need a second to wake up. "Your turn" is shown only when sound is really coming in.
  m.ondataavailable = (e) => {
    if (!e.data.size) return;
    parts.push(e.data);
    if (began) return;
    began = performance.now();
    $('studio').classList.add('live');
    say('Your turn. Speak now.', 'turn');
    if (mine) try { ears(m, giveUp); } catch (e) { console.error(e); giveUp('Automatic does not work with this microphone. Choose One line at a time.'); }
  };
  m.start(100);
  paint();
  await stopped;
  recorder = null;
  rest();
  $('studio').classList.remove('live');
  const secs = (performance.now() - began) / 1000;
  if (why || !began || secs < 0.7) { say(why || 'That was too short. Try again.'); paint(); return null; }
  say('Saving your recording', 'work');
  const blob = new Blob(parts, { type: m.mimeType });
  let x;
  busy = true;
  paint();
  try { x = await decode(blob, LOW); } catch (e) {
    console.error(e);
    say('This recording could not be read, so it was not kept. Try again.');
    return null;
  } finally { busy = false; paint(); }
  const edge = 0.12, e = sample(l), take = { blob, edge, made: Date.now(), measured: MEASURE, tune: melody(trim(x, LOW, edge), LOW) };
  const wrong = problem(x, LOW);
  take.advice = wrong || (e ? advice(e.tune, take.tune).text : 'Kept.');
  l.take = take;
  voice(take).catch(() => {}); // cleaned now, so that it is ready when the reader wants to hear it
  const { ready, ...plain } = take;
  const kept = await disk('readwrite', (s) => s.put(plain, l.key)).then(() => true, () => false);
  if (l === current()) say(kept ? take.advice : take.advice + ' This browser could not store the recording, so save your file before you close the page.');
  paint();
  return { again: !!wrong };
}
const stop = () => { const m = recorder; if (m?.state === 'recording') setTimeout(() => m.state === 'recording' && m.stop(), 150); };

/** Automatic: stops the take when the voice has been quiet for a moment. */
function ears(m, giveUp) {
  const c = speakers(), s = c.createMediaStreamSource(stream), a = c.createAnalyser(), f = c.createBiquadFilter(), buf = new Float32Array(2048);
  a.fftSize = 2048;
  // Rumble below the voice would hide somebody who speaks softly.
  f.type = 'highpass';
  f.frequency.value = 150;
  s.connect(f).connect(a);
  const t0 = performance.now(), room = [];
  let top = 0, first = 0, last = 0, loudFor = 0;
  (function tick() {
    if (recorder !== m || m.state !== 'recording') { s.disconnect(); f.disconnect(); return; }
    a.getFloatTimeDomainData(buf);
    const e = Math.hypot(...buf) / Math.sqrt(buf.length), now = performance.now();
    if (room.length < 200) room.push(e);
    const quiet = [...room].sort((p, q) => p - q)[Math.floor(room.length * 0.05)];
    top = Math.max(top * 0.999, e);
    // A soft voice is only a little louder than the room, so the limit never goes below the room itself.
    const loud = top > quiet * 2.2 && e > Math.max(quiet * 1.4, Math.min(quiet * 3, top * 0.12), top * 0.07, 0.0008);
    loudFor = loud ? loudFor + 1 : 0;
    if (loudFor >= 3) { first ||= now; last = now; }
    if (first && now - last > (top > quiet * 8 ? 1100 : 1400) && last - first > 150) m.stop();
    else if (now - t0 > (first ? 30000 : 9000)) giveUp(first ? 'I could not hear where you stopped. Is there noise in the room?' : 'I did not hear you. Press Continue when you are ready.');
    setTimeout(tick, 50);
  })();
}

// ---------- Automatic: hear a line, say it, and the next one comes ----------
function pause() {
  run = null;
  hush();
  // Half a line is not a take, and an older take of this line stays as it was.
  if (recorder) toss('Paused. This line was not kept.');
  else say('Paused');
  paint();
}
async function automatic() {
  if (run) return pause();
  if (recorder || busy || !lines.some(open)) return;
  const mine = run = {}, on = () => run === mine;
  if (current().take) go(following(), true);
  let tries = 0;
  while (on()) {
    paint();
    if (!(await listen()) || !on()) break;
    const a = await record(mine);
    if (!a || !on()) break;
    await wait(a.again ? 2000 : 1200);
    if (!on()) break;
    // Only a recording problem asks for the line again. Advice about the melody is advice.
    if (a.again && ++tries < 2) continue;
    tries = 0;
    const n = following();
    if (n < 0) { say('Every line is recorded. Listen to your voiceover below.'); $('play').scrollIntoView({ block: 'center', behavior: 'smooth' }); break; }
    go(n, true);
  }
  if (on()) { run = null; paint(); }
}
/** The next line without a take, or -1. */
function following() {
  const n = lines.findIndex((l, i) => i > at && open(l));
  return n < 0 ? lines.findIndex(open) : n;
}

// ---------- The finished voiceover ----------
async function finished() {
  const takes = [];
  for (const [i, l] of lines.entries()) {
    if (!l.take) continue;
    if (!l.take.ready?.done) made(`Preparing line ${i + 1} of ${lines.length}`, true);
    takes.push({ text: l.text, edge: l.take.edge, sound: await voice(l.take) });
  }
  return join(takes, FULL, { most: +$('voids').value });
}
function made(text, work) { $('made').textContent = text; $('made').dataset.kind = work ? 'work' : ''; }
/** Makes the voiceover, then does something with it. */
async function make(use) {
  if (busy) return;
  busy = true;
  hush();
  paint();
  try {
    made('Putting your lines together', true);
    const f = await finished(), secs = Math.round(f.sound.length / FULL);
    made(`Your voiceover is ${secs < 60 ? secs + ' seconds' : Math.floor(secs / 60) + ' min ' + (secs % 60) + ' s'} long.`);
    use(f);
  } catch (e) {
    console.error(e);
    made($('clean').value === '0' ? 'The voiceover could not be made. Reload the page and try again.' : 'The cleaning did not work. Set it to Off, or reload the page and try again.');
  } finally { busy = false; paint(); }
}
const NAME = () => (lines[0].text.toLowerCase().match(/[a-z0-9]+/g) || ['voiceover']).slice(0, 5).join('-');
function download(data, type, file) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([data], { type }));
  a.download = file;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}

// ---------- The page ----------
function draw() {
  const s = $('tune'), w = s.clientWidth || 600, h = 130, l = current(), e = sample(l);
  s.setAttribute('viewBox', `0 0 ${w} ${h}`);
  const path = (m, cls) => {
    // Both are drawn to the same width: the shape is what matters, and speed has its own advice.
    let d = '', pen = false;
    m.line.forEach((v, i) => {
      if (v === null) { pen = false; return; }
      d += (pen ? 'L' : 'M') + (10 + ((w - 20) * i) / m.line.length).toFixed(1) + ' ' + (h / 2 - (v * (h / 2 - 12)) / 11).toFixed(1);
      pen = true;
    });
    const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    p.setAttribute('d', d);
    p.setAttribute('class', cls);
    return p;
  };
  s.replaceChildren(...(e ? [path(e.tune, 'e')] : []), ...(l.take ? [path(l.take.tune, 'y')] : []));
}

/** ", today at 2:21 PM", or nothing for a take from before the time was kept. */
function when(ms) {
  if (!ms) return '';
  const d = new Date(ms), today = d.toDateString() === new Date().toDateString();
  return `, ${today ? 'today' : d.toLocaleDateString('en-US', { month: 'long', day: 'numeric' })} at ${d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}`;
}

function paint() {
  const l = current(), n = lines.filter((x) => x.take).length, live = !!recorder, off = live || !!run, a = auto(), next = following();
  $('line').textContent = l.text;
  $('count').textContent = `Line ${at + 1} of ${lines.length}, ${n} recorded`;
  $('state').textContent = live ? 'Recording this line' : l.take ? `\u2713 Already recorded${when(l.take.made)}` : 'New line, not recorded yet';
  $('state').classList.toggle('done', !live && !!l.take);
  $('you').textContent = l.take ? 'You, your saved recording' : 'You: your melody appears after you record';

  // Only the buttons that fit the way of working are shown.
  $('automatic').checked = a;
  $('manual').checked = !a;
  $('automatic').disabled = $('manual').disabled = off || busy;
  $('flow').hidden = !a;
  $('record').hidden = $('listen').hidden = a;
  $('flow').disabled = next < 0 && !run;
  $('flow').textContent = run ? 'Pause' : next < 0 ? 'Every line is recorded' : !n ? 'Start' : `Continue with line ${(l.take ? next : at) + 1}`;
  $('record').textContent = live ? 'Stop' : l.take ? 'Record again' : 'Record';
  $('record').disabled = busy;
  $('mine').hidden = $('erase').hidden = !l.take || !!run;
  $('back').hidden = $('next').hidden = !!run;
  $('help').textContent = a ? 'I say a line, you say it back, and the next line comes by itself.' : 'You decide when to listen, when to record, and when to go on.';
  $('keys').textContent = a ? 'Space: start or pause. M: hear your recording. Arrows: change line.' : 'Space: record or stop. L: listen. M: hear your recording. Arrows: change line.';

  $('listen').disabled = $('mine').disabled = $('erase').disabled = $('restart').disabled = $('new').disabled = $('mic').disabled = off || busy;
  $('clean').disabled = $('voids').disabled = off || busy;
  $('back').disabled = off || busy || at === 0;
  $('next').disabled = off || busy || at === lines.length - 1;
  $('restart').hidden = !n;
  $('play').textContent = all ? 'Stop' : 'Play all';
  for (const id of ['play', 'save', 'captions']) $(id).disabled = off || busy || !n;
  $('ready').textContent = !n ? 'Record your first line, and it starts here.' : n < lines.length ? `${n} of ${lines.length} lines so far. The pauses and the volume are set for you.` : 'Every line is recorded. The pauses and the volume are set for you.';
  [...$('all').children].forEach((li, i) => { li.firstChild.textContent = (lines[i].take ? '\u2713 ' : '') + lines[i].text; li.firstChild.setAttribute('aria-current', i === at); li.firstChild.disabled = off || busy; });
  draw();
}

function go(i, quiet) {
  if (recorder || busy || i < 0 || i >= lines.length) return;
  hush();
  at = i;
  const l = current();
  say(l.take ? l.take.advice || 'This line is recorded.' : auto() ? 'Press Start when you are ready.' : 'Listen, or record right away.');
  paint();
  prepare();
  if (!quiet && !auto()) listen();
}

async function erase(some) {
  hush();
  try {
    await disk('readwrite', (s) => { let q; for (const l of some) q = s.delete(l.key); return q; });
    for (const l of some) l.take = undefined;
    return true;
  } catch (e) {
    say('The recording could not be erased. Reload the page and try again.');
    return false;
  }
}

async function start(script) {
  const seen = new Map();
  const list = split(script).map((text) => {
    // The same words can come twice in a script, and each of them has its own take.
    const n = (seen.get(text) || 0) + 1;
    seen.set(text, n);
    return { text, key: n > 1 ? `${text}\n${n}` : text };
  });
  for (const l of list) {
    const t = l.take = await disk('readonly', (s) => s.get(l.key)).catch(() => undefined);
    if (!t || t.measured === MEASURE) continue;
    try {
      t.tune = melody(trim(await decode(t.blob, LOW), LOW, t.edge), LOW);
      t.measured = MEASURE;
      await disk('readwrite', (s) => s.put(t, l.key));
    } catch (e) { console.error(e); }
  }
  lines = list;
  $('all').replaceChildren(...lines.map((l, i) => { const li = document.createElement('li'), b = document.createElement('button'); b.onclick = () => go(i); li.append(b); return li; }));
  $('start').hidden = true;
  $('studio').hidden = false;
  made('');
  go(Math.max(0, lines.findIndex(open)), true);
}

const remember = () => { try { localStorage.setItem('say-it-back', JSON.stringify(settings)); } catch {} };
const choose = (id, value) => { if ([...$(id).options].some((o) => o.value === value)) $(id).value = value; };
let saved = {};
try { saved = JSON.parse(localStorage.getItem('say-it-back')) || {}; } catch {}
$('voice').replaceChildren(...Object.entries(VOICES).map(([id, label]) => new Option(label, id)));
choose('voice', VOICES[saved.voice] ? saved.voice : 'af_heart');
choose('speed', saved.speed);
$('script').value = saved.script || SAMPLE;
// Safari needs more than a minute and several gigabytes to start the example voice.
$('safari').hidden = !/Safari/.test(navigator.userAgent) || /Chrom|Android/.test(navigator.userAgent);

const choices = () => ({ mode: settings.mode || saved.mode, clean: $('clean').value, voids: $('voids').value, script: $('script').value.trim(), voice: $('voice').value, speed: $('speed').value });
$('form').onsubmit = async (e) => {
  e.preventDefault();
  const { script } = choices();
  if (!split(script).length) { $('wrong').textContent = 'There are no words to say yet. Paste your script here.'; $('script').focus(); return; }
  $('wrong').textContent = '';
  settings = choices();
  remember();
  navigator.storage?.persist?.().catch(() => {}); // asks the browser not to clear the takes when the disk is full
  $('go').disabled = true;
  $('go').textContent = 'Opening';
  await start(script);
  $('go').disabled = false;
  $('go').textContent = 'Start';
};
$('new').onclick = () => { hush(); $('studio').hidden = true; $('start').hidden = false; $('count').textContent = ''; };
for (const id of ['automatic', 'manual']) $(id).onchange = () => {
  hush();
  settings.mode = id;
  remember();
  say(current().take ? current().take.advice || 'This line is recorded.' : auto() ? 'Press Start when you are ready.' : 'Listen, or record right away.');
  paint();
  prepare();
};
$('flow').onclick = automatic;
$('record').onclick = () => (recorder ? stop() : record());
$('listen').onclick = listen;
$('mine').onclick = hearMine;
for (const id of ['clean', 'voids']) {
  choose(id, saved[id]);
  $(id).onchange = () => { settings[id] = $(id).value; remember(); made('Changed. Press Play all to hear it.'); };
}
// Erasing asks for a second press, because it can't be undone.
for (const [id, some, after] of [
  ['erase', () => [current()], () => say('Erased. This line is new again.')],
  ['restart', () => lines.filter((l) => l.take), () => { go(0, true); say('All recordings are erased.'); }],
]) {
  const b = $(id), label = b.textContent;
  let sure = 0;
  const calm = () => { clearTimeout(sure); sure = 0; b.textContent = label; };
  b.onblur = calm;
  b.onclick = async () => {
    if (!sure) { b.textContent = 'Press again to erase'; sure = setTimeout(calm, 5000); return; }
    calm();
    if (await erase(some())) { made(''); paint(); after(); }
  };
}
$('back').onclick = () => go(at - 1);
$('next').onclick = () => go(at + 1);
$('play').onclick = () => {
  if (all) { hush(); return; }
  make(async (f) => { all = true; const done = play(f.sound, FULL); paint(); await done; all = false; paint(); });
};
$('save').onclick = () => make((f) => download(wav(f.sound, FULL), 'audio/wav', NAME() + '.wav'));
$('captions').onclick = () => make((f) => download(srt(f.times), 'text/plain', NAME() + '.srt'));
$('mic').onchange = () => { stream?.getTracks().forEach((t) => t.stop()); stream = null; };
new ResizeObserver(() => lines.length && draw()).observe($('tune'));
addEventListener('keydown', (e) => {
  // Somebody who moves with the Tab key uses Space to press the button they are on.
  if (e.key === ' ' && e.target.matches?.('button:focus-visible, input:focus-visible')) return;
  if ($('studio').hidden || e.metaKey || e.ctrlKey || e.altKey || e.repeat || /^(SELECT|TEXTAREA|SUMMARY)$/.test(e.target.tagName)) return;
  const id = { ' ': auto() ? 'flow' : 'record', l: 'listen', m: 'mine', ArrowLeft: 'back', ArrowRight: 'next' }[e.key.length > 1 ? e.key : e.key.toLowerCase()];
  if (!id) return;
  e.preventDefault();
  if (!$(id).hidden) $(id).click();
});

// Somebody who was here before most likely goes on with the same script, so its first example is prepared already.
if (saved.script) {
  settings = choices();
  const first = split(saved.script)[0];
  if (first) heard('readonly', (s) => s.get(name({ text: first }))).then((d) => d || speak({ text: 'Hello.', voice: settings.voice, speed: 1 })).catch(() => {});
}
