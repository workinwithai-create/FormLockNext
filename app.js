// FormLockNext — Full WorkinWithAI Audio Engine ship-gate + next-level multi-chair form desk
// Samples pinned to Meta Open Sound @514c926efecdb3c7812bf00eedf8e5c8d61dd681 (CC0 piano)
const SAMPLE_SHA = '514c926efecdb3c7812bf00eedf8e5c8d61dd681';
const BASE = `https://raw.githubusercontent.com/facebookincubator/Meta-open-sound/${SAMPLE_SHA}/systems/instruments/meta-piano/ogg/`;
const SAMPLES = {
  C3: 'INSPiano_Vel03_C3_01.ogg',
  E3: 'INSPiano_Vel03_E3_01.ogg',
  G3: 'INSPiano_Vel03_G3_01.ogg',
  A3: 'INSPiano_Vel03_A3_01.ogg',
  B3: 'INSPiano_Vel03_B3_01.ogg',
  C4: 'INSPiano_Vel03_C4_01.ogg',
  E4: 'INSPiano_Vel03_E4_01.ogg',
  G4: 'INSPiano_Vel03_G4_01.ogg'
};
const LOOKAHEAD_MS = 25;
const SCHEDULE_AHEAD = 0.12;
const SAMPLE_RATE = 48000;
let ctx, master, compressor, timerId, nextStepTime = 0, step = 0, activeSources = [];
let buffers = {};
let rawBuffers = {};
let state = {
  bpm: 92, key: 0, chords: 'Am F C G', form: 'standard', bars: 16,
  muteChords: false, muteNylon: false, muteMelody: false, muteBass: false, muteDrums: false,
  volChords: 0.48, volNylon: 0.42, volMelody: 0.68, volBass: 0.62, volDrums: 0.58,
  humanize: 6, playing: false
};
const noteMap = { C:0, 'C#':1, Db:1, D:2, 'D#':3, Eb:3, E:4, F:5, 'F#':6, Gb:6, G:7, 'G#':8, Ab:8, A:9, 'A#':10, Bb:10, B:11 };

function parseChord(ch) {
  ch = ch.trim();
  if (!ch) return { notes: [60, 64, 67], minor: false, root: 0 };
  const rootName = ch.replace(/m|maj|dim|aug|\d|sus|add/gi, '').slice(0, 2) || 'C';
  const isMinor = /m(?!aj)/i.test(ch);
  const root = noteMap[rootName] ?? 0;
  const third = isMinor ? 3 : 4;
  return { notes: [root + 48, root + 48 + third, root + 48 + 7], minor: isMinor, root };
}

function getScale(root, minor) {
  const intervals = minor ? [0, 2, 3, 5, 7, 8, 10] : [0, 2, 4, 5, 7, 9, 11];
  return intervals.map(i => (root + i) % 12);
}

function transposeNotes(notes, semitones) {
  return notes.map(n => n + semitones);
}

function getSampleForNote(midi) {
  const map = { 48: 'C3', 52: 'E3', 55: 'G3', 57: 'A3', 59: 'B3', 60: 'C4', 64: 'E4', 67: 'G4' };
  let bestName = 'C4', bestDiff = 99, bestMidi = 60;
  for (const [mStr, name] of Object.entries(map)) {
    const m = parseInt(mStr);
    const d = Math.abs(midi - m);
    if (d < bestDiff && d <= 4) {
      bestDiff = d;
      bestName = name;
      bestMidi = m;
    }
  }
  return { name: bestName, shift: midi - bestMidi };
}

function getSection(s) {
  const totalSteps = state.bars * 16;
  const pos = s / totalSteps;
  if (state.form === 'loop') return 'loop';
  if (state.form === 'versechorus') return pos < 0.5 ? 'verse' : 'chorus';
  if (state.form === 'crashbuild') {
    if (pos < 0.2) return 'intro';
    if (pos < 0.45) return 'verse';
    if (pos < 0.65) return 'build';
    if (pos < 0.8) return 'chorus';
    return 'outro';
  }
  if (pos < 0.15) return 'intro';
  if (pos < 0.4) return 'verse';
  if (pos < 0.65) return 'chorus';
  if (pos < 0.8) return 'bridge';
  return 'outro';
}

function playNote(midi, time, duration, velocity = 0.7, audioCtx = ctx, dest = master, trackSources = true) {
  if (!audioCtx || !buffers) return;
  const { name, shift } = getSampleForNote(midi);
  const buf = buffers[name];
  if (!buf) return;
  const src = audioCtx.createBufferSource();
  src.buffer = buf;
  src.playbackRate.value = Math.pow(2, shift / 12);
  const gain = audioCtx.createGain();
  const atk = 0.008;
  const rel = Math.max(0.01, Math.min(0.05, duration * 0.15));
  gain.gain.setValueAtTime(0, time);
  gain.gain.linearRampToValueAtTime(velocity, time + atk);
  gain.gain.setValueAtTime(velocity, time + Math.max(atk, duration - rel));
  gain.gain.linearRampToValueAtTime(0, time + duration);
  src.connect(gain);
  gain.connect(dest);
  src.start(time);
  src.stop(time + duration + 0.02);
  if (trackSources) activeSources.push(src);
}

function playSynth(freq, time, duration, velocity, type = 'sine', audioCtx = ctx, dest = master, track = true) {
  if (!audioCtx) return;
  const osc = audioCtx.createOscillator();
  const gain = audioCtx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, time);
  gain.gain.setValueAtTime(0, time);
  gain.gain.linearRampToValueAtTime(velocity, time + 0.01);
  gain.gain.linearRampToValueAtTime(0, time + duration);
  osc.connect(gain);
  gain.connect(dest);
  osc.start(time);
  osc.stop(time + duration + 0.02);
  if (track) activeSources.push(osc);
}

function scheduler() {
  while (nextStepTime < ctx.currentTime + SCHEDULE_AHEAD) {
    scheduleStep(step, nextStepTime);
    const stepDur = 60 / state.bpm / 4;
    nextStepTime += stepDur;
    step = (step + 1) % (state.bars * 16);
  }
}

function scheduleStep(s, time, audioCtx = ctx, dest = master, track = true, forExport = false) {
  const chordIdx = Math.floor(s / 16) % 4;
  const chordStrs = state.chords.split(/\s+/).filter(Boolean);
  const parsed = parseChord(chordStrs[chordIdx] || 'C');
  const notes = transposeNotes(parsed.notes, state.key);
  const scale = getScale(parsed.root + state.key, parsed.minor);
  const section = getSection(s);
  const density = section === 'intro' || section === 'outro' ? 0.4 : section === 'verse' ? 0.7 : section === 'build' ? 0.9 : 1.0;
  const humanizeMs = forExport || (s % 16 === 0) ? 0 : (Math.sin(s * 0.7) * state.humanize / 1000);
  const hTime = time + humanizeMs;

  if (!state.muteChords && s % 16 === 0 && density > 0.3) {
    notes.forEach(n => playNote(n, hTime, 60 / state.bpm * 3.5, state.volChords * density, audioCtx, dest, track));
  }
  if (!state.muteNylon && density > 0.5) {
    const arpStep = s % 4;
    if (arpStep === 0 || (section === 'chorus' && arpStep === 2)) {
      const n = notes[arpStep % 3] + 12;
      playNote(n, hTime, 0.25, state.volNylon * density, audioCtx, dest, track);
    }
  }
  if (!state.muteMelody && density > 0.6) {
    const barStep = s % 16;
    let m = null, dur = 0.3;
    if (section === 'chorus' && [0, 4, 8, 12].includes(barStep)) {
      m = notes[1] + 12;
      dur = 0.4;
    } else if (barStep % 4 === 0) {
      m = scale[barStep % 7] + 60;
    }
    if (m !== null) playNote(m, hTime, dur, state.volMelody * density, audioCtx, dest, track);
  }
  if (!state.muteBass && s % 4 === 0 && density > 0.4) {
    const root = notes[0] - 12;
    playSynth(440 * Math.pow(2, (root - 69) / 12), hTime, 0.4, state.volBass * density * 0.6, 'sawtooth', audioCtx, dest, track);
  }
  if (!state.muteDrums && density > 0.5) {
    const barStep = s % 16;
    if (barStep % 4 === 0) {
      playSynth(60, hTime, 0.15, state.volDrums * density * 0.8, 'sine', audioCtx, dest, track);
    }
    if (barStep % 4 === 2) {
      playSynth(180, hTime, 0.12, state.volDrums * density * 0.5, 'square', audioCtx, dest, track);
    }
    if (barStep % 2 === 1) {
      playSynth(8000, hTime, 0.05, state.volDrums * density * 0.3, 'square', audioCtx, dest, track);
    }
  }
  if (s % 16 === 0 && !forExport) {
    document.getElementById('currentChord').textContent = chordStrs[chordIdx] || '—';
    document.getElementById('sectionLabel').textContent = 'Section: ' + section;
  }
}

function start() {
  if (!ctx) {
    ctx = new AudioContext({ sampleRate: SAMPLE_RATE });
    master = ctx.createGain();
    compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = -1;
    compressor.knee.value = 0;
    compressor.ratio.value = 20;
    master.connect(compressor);
    compressor.connect(ctx.destination);
  }
  if (ctx.state === 'suspended') ctx.resume();
  state.playing = true;
  nextStepTime = ctx.currentTime + 0.1;
  step = 0;
  if (timerId) clearInterval(timerId);
  timerId = setInterval(scheduler, LOOKAHEAD_MS);
  document.getElementById('status').textContent = 'Playing';
  document.getElementById('stop').disabled = false;
  requestAnimationFrame(updatePlayhead);
}

function stop() {
  state.playing = false;
  if (timerId) clearInterval(timerId);
  timerId = null;
  activeSources.forEach(s => { try { s.stop(); } catch (e) {} });
  activeSources = [];
  document.getElementById('status').textContent = 'Stopped';
  document.getElementById('stop').disabled = true;
  document.getElementById('playhead').style.left = '0%';
  document.getElementById('currentChord').textContent = '—';
  document.getElementById('sectionLabel').textContent = 'Section: —';
}

function updatePlayhead() {
  if (!state.playing || !ctx) return;
  const stepDur = 60 / state.bpm / 4;
  const totalSteps = state.bars * 16;
  const totalDur = totalSteps * stepDur;
  const elapsed = ctx.currentTime - (nextStepTime - step * stepDur);
  const pos = ((elapsed % totalDur) / totalDur);
  document.getElementById('playhead').style.left = (Math.max(0, Math.min(1, pos)) * 100) + '%';
  requestAnimationFrame(updatePlayhead);
}

async function loadSamples() {
  const keys = Object.keys(SAMPLES);
  let loaded = 0;
  const missing = [];
  document.getElementById('status').textContent = 'Loading samples...';
  await Promise.all(keys.map(k => fetch(BASE + SAMPLES[k])
    .then(r => { if (!r.ok) throw new Error(k); return r.arrayBuffer(); })
    .then(ab => { rawBuffers[k] = ab; return ctx ? ctx.decodeAudioData(ab.slice(0)) : new AudioContext().decodeAudioData(ab.slice(0)); })
    .then(buf => { buffers[k] = buf; loaded++; document.getElementById('progressBar').style.width = (loaded / keys.length * 100) + '%'; })
    .catch(e => { missing.push(k); })
  ));
  if (missing.length) {
    document.getElementById('status').textContent = 'Missing instruments/samples: ' + missing.join(', ');
    throw new Error('Missing samples: ' + missing.join(', '));
  }
  document.getElementById('status').textContent = 'Ready — samples loaded';
  document.getElementById('progressBar').style.width = '100%';
}

async function exportWav(withTail = false) {
  document.getElementById('status').textContent = 'Rendering WAV…';
  const bars = state.bars;
  const bpm = state.bpm;
  const totalSamples = Math.round(bars * 4 * 60 / bpm * SAMPLE_RATE);
  const offline = new OfflineAudioContext(2, totalSamples + SAMPLE_RATE * 2, SAMPLE_RATE);
  const oComp = offline.createDynamicsCompressor();
  oComp.threshold.value = -1;
  oComp.ratio.value = 20;
  const oMaster = offline.createGain();
  oMaster.connect(oComp);
  oComp.connect(offline.destination);

  const offBufs = {};
  for (const [k, ab] of Object.entries(rawBuffers)) {
    offBufs[k] = await offline.decodeAudioData(ab.slice(0));
  }
  const origBuffers = buffers;
  buffers = offBufs;

  let t = 0;
  for (let s = 0; s < bars * 16; s++) {
    scheduleStep(s, t, offline, oMaster, false, true);
    t += 60 / bpm / 4;
  }
  const rendered = await offline.startRendering();
  buffers = origBuffers;

  if (!withTail) {
    for (let c = 0; c < 2; c++) {
      const ch = rendered.getChannelData(c);
      const tail = ch.subarray(totalSamples);
      for (let i = 0; i < Math.min(tail.length, totalSamples); i++) {
        ch[i] += tail[i] * 0.6;
      }
    }
  }
  let peak = 0;
  const len = withTail ? rendered.length : totalSamples;
  for (let c = 0; c < 2; c++) {
    const data = rendered.getChannelData(c);
    for (let i = 0; i < len; i++) peak = Math.max(peak, Math.abs(data[i]));
  }
  const scale = peak > 0.891 ? 0.891 / peak : 1;
  for (let c = 0; c < 2; c++) {
    const data = rendered.getChannelData(c);
    for (let i = 0; i < len; i++) data[i] *= scale;
  }
  const wav = audioBufferToWav(rendered, len);
  const blob = new Blob([wav], { type: 'audio/wav' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  const keyName = document.getElementById('key').options[document.getElementById('key').selectedIndex].text;
  a.download = `FormLockNext-form-${bpm}bpm-${keyName}${withTail ? '-withtail' : ''}.wav`;
  a.click();
  document.getElementById('status').textContent = `Exported ${len} samples. First transient at sample 0. Peak ≤ −1 dBFS. Exact length for ${bars} bars @ ${bpm} BPM.`;
}

function audioBufferToWav(buffer, length) {
  const numChannels = 2;
  const bytesPerSample = 3;
  const blockAlign = numChannels * bytesPerSample;
  const dataSize = length * blockAlign;
  const view = new DataView(new ArrayBuffer(44 + dataSize));
  const writeString = (o, s) => { for (let i = 0; i < s.length; i++) view.setUint8(o + i, s.charCodeAt(i)); };
  writeString(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeString(8, 'WAVE');
  writeString(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, numChannels, true);
  view.setUint32(24, SAMPLE_RATE, true);
  view.setUint32(28, SAMPLE_RATE * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 24, true);
  writeString(36, 'data');
  view.setUint32(40, dataSize, true);
  let offset = 44;
  for (let i = 0; i < length; i++) {
    for (let c = 0; c < numChannels; c++) {
      const s = Math.max(-1, Math.min(1, buffer.getChannelData(c)[i] || 0));
      const int = Math.floor(s * 0x7FFFFF);
      view.setUint8(offset, int & 0xFF);
      view.setUint8(offset + 1, (int >> 8) & 0xFF);
      view.setUint8(offset + 2, (int >> 16) & 0xFF);
      offset += 3;
    }
  }
  return view.buffer;
}

function exportMidi() {
  const bpm = state.bpm;
  const ticksPerBeat = 480;
  const stepTicks = ticksPerBeat / 4;
  const usPerBeat = Math.round(60000000 / bpm);
  const meta = [
    0x00, 0xFF, 0x51, 0x03, (usPerBeat >> 16) & 0xFF, (usPerBeat >> 8) & 0xFF, usPerBeat & 0xFF,
    0x00, 0xFF, 0x58, 0x04, 0x04, 0x02, 0x18, 0x08,
    0x00, 0xFF, 0x2F, 0x00
  ];
  const tracksData = { chords: [], nylon: [], melody: [], bass: [], drums: [] };
  for (let s = 0; s < state.bars * 16; s++) {
    const chordIdx = Math.floor(s / 16) % 4;
    const chordStrs = state.chords.split(/\s+/).filter(Boolean);
    const parsed = parseChord(chordStrs[chordIdx] || 'C');
    const notes = transposeNotes(parsed.notes, state.key);
    const scale = getScale(parsed.root + state.key, parsed.minor);
    const section = getSection(s);
    const density = section === 'intro' || section === 'outro' ? 0.4 : section === 'verse' ? 0.7 : 1.0;
    const tick = s * stepTicks;
    if (!state.muteChords && s % 16 === 0 && density > 0.3) {
      notes.forEach(n => {
        tracksData.chords.push({ tick, type: 'on', note: n, vel: Math.round(state.volChords * 127 * density) });
        tracksData.chords.push({ tick: tick + Math.round(stepTicks * 14), type: 'off', note: n, vel: 0 });
      });
    }
    if (!state.muteNylon && density > 0.5 && s % 4 === 0) {
      const n = notes[s % 3] + 12;
      tracksData.nylon.push({ tick, type: 'on', note: n, vel: Math.round(state.volNylon * 127 * density) });
      tracksData.nylon.push({ tick: tick + Math.round(stepTicks), type: 'off', note: n, vel: 0 });
    }
    if (!state.muteMelody && density > 0.6) {
      const barStep = s % 16;
      let m = null;
      if (section === 'chorus' && [0, 4, 8, 12].includes(barStep)) m = notes[1] + 12;
      else if (barStep % 4 === 0) m = scale[barStep % 7] + 60;
      if (m !== null) {
        tracksData.melody.push({ tick, type: 'on', note: m, vel: Math.round(state.volMelody * 127 * density) });
        tracksData.melody.push({ tick: tick + Math.round(stepTicks * 1.2), type: 'off', note: m, vel: 0 });
      }
    }
    if (!state.muteBass && s % 4 === 0 && density > 0.4) {
      const root = notes[0] - 12;
      tracksData.bass.push({ tick, type: 'on', note: root, vel: Math.round(state.volBass * 127 * density) });
      tracksData.bass.push({ tick: tick + Math.round(stepTicks * 1.5), type: 'off', note: root, vel: 0 });
    }
    if (!state.muteDrums && density > 0.5) {
      const barStep = s % 16;
      if (barStep % 4 === 0) tracksData.drums.push({ tick, type: 'on', note: 36, vel: Math.round(state.volDrums * 127 * density) }, { tick: tick + Math.round(stepTicks * 0.5), type: 'off', note: 36, vel: 0 });
      if (barStep % 4 === 2) tracksData.drums.push({ tick, type: 'on', note: 38, vel: Math.round(state.volDrums * 100 * density) }, { tick: tick + Math.round(stepTicks * 0.4), type: 'off', note: 38, vel: 0 });
      if (barStep % 2 === 1) tracksData.drums.push({ tick, type: 'on', note: 42, vel: Math.round(state.volDrums * 80 * density) }, { tick: tick + Math.round(stepTicks * 0.2), type: 'off', note: 42, vel: 0 });
    }
  }
  function eventsToTrack(events) {
    events.sort((a, b) => a.tick - b.tick || (a.type === 'off' ? 1 : -1));
    const track = [];
    let last = 0;
    events.forEach(ev => {
      const d = Math.max(0, ev.tick - last);
      track.push(...varLen(d));
      track.push(ev.type === 'on' ? 0x90 : 0x80, ev.note & 0x7F, ev.vel & 0x7F);
      last = ev.tick;
    });
    track.push(0x00, 0xFF, 0x2F, 0x00);
    return track;
  }
  const tracks = [meta, eventsToTrack(tracksData.chords), eventsToTrack(tracksData.nylon), eventsToTrack(tracksData.melody), eventsToTrack(tracksData.bass), eventsToTrack(tracksData.drums)];
  let file = [0x4D, 0x54, 0x68, 0x64, 0x00, 0x00, 0x00, 0x06, 0x00, 0x01, 0x00, 0x06, 0x01, 0xE0];
  tracks.forEach(t => {
    file.push(0x4D, 0x54, 0x72, 0x6B, (t.length >> 24) & 0xFF, (t.length >> 16) & 0xFF, (t.length >> 8) & 0xFF, t.length & 0xFF);
    file = file.concat(t);
  });
  const blob = new Blob([new Uint8Array(file)], { type: 'audio/midi' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  const keyName = document.getElementById('key').options[document.getElementById('key').selectedIndex].text;
  a.download = `FormLockNext-form-${bpm}bpm-${keyName}.mid`;
  a.click();
}

function varLen(value) {
  const bytes = [];
  let v = value;
  bytes.unshift(v & 0x7F);
  while (v >>= 7) bytes.unshift((v & 0x7F) | 0x80);
  return bytes;
}

function persist() {
  localStorage.setItem('formlocknext', JSON.stringify(state));
}

document.getElementById('play').onclick = async () => {
  if (!Object.keys(buffers).length) {
    try { await loadSamples(); } catch (e) { document.getElementById('status').textContent = e.message; return; }
  }
  start();
};
document.getElementById('stop').onclick = stop;
document.getElementById('bpm').onchange = e => { state.bpm = Math.max(60, Math.min(180, parseInt(e.target.value) || 92)); persist(); };
document.getElementById('key').onchange = e => { state.key = parseInt(e.target.value); persist(); };
document.getElementById('chords').onchange = e => { state.chords = e.target.value; persist(); };
document.getElementById('bars').onchange = e => { state.bars = parseInt(e.target.value) || 16; persist(); };
document.getElementById('form').onchange = e => { state.form = e.target.value; persist(); };
document.getElementById('humanize').oninput = e => { state.humanize = parseInt(e.target.value); document.getElementById('humanizeVal').textContent = e.target.value; persist(); };
document.getElementById('muteChords').onchange = e => { state.muteChords = e.target.checked; persist(); };
document.getElementById('muteNylon').onchange = e => { state.muteNylon = e.target.checked; persist(); };
document.getElementById('muteMelody').onchange = e => { state.muteMelody = e.target.checked; persist(); };
document.getElementById('muteBass').onchange = e => { state.muteBass = e.target.checked; persist(); };
document.getElementById('muteDrums').onchange = e => { state.muteDrums = e.target.checked; persist(); };
document.getElementById('volChords').oninput = e => { state.volChords = e.target.value / 100; persist(); };
document.getElementById('volNylon').oninput = e => { state.volNylon = e.target.value / 100; persist(); };
document.getElementById('volMelody').oninput = e => { state.volMelody = e.target.value / 100; persist(); };
document.getElementById('volBass').oninput = e => { state.volBass = e.target.value / 100; persist(); };
document.getElementById('volDrums').oninput = e => { state.volDrums = e.target.value / 100; persist(); };
document.getElementById('exportWav').onclick = () => exportWav(false);
document.getElementById('exportWavTail').onclick = () => exportWav(true);
document.getElementById('exportMid').onclick = exportMidi;

window.addEventListener('visibilitychange', () => { if (document.hidden) stop(); });

const saved = localStorage.getItem('formlocknext');
if (saved) {
  try { Object.assign(state, JSON.parse(saved)); } catch (e) {}
}
document.getElementById('bpm').value = state.bpm;
document.getElementById('key').value = state.key;
document.getElementById('chords').value = state.chords;
document.getElementById('bars').value = state.bars;
document.getElementById('form').value = state.form;
document.getElementById('humanize').value = state.humanize;
document.getElementById('humanizeVal').textContent = state.humanize;
document.getElementById('muteChords').checked = state.muteChords;
document.getElementById('muteNylon').checked = state.muteNylon;
document.getElementById('muteMelody').checked = state.muteMelody;
document.getElementById('muteBass').checked = state.muteBass;
document.getElementById('muteDrums').checked = state.muteDrums;
document.getElementById('volChords').value = state.volChords * 100;
document.getElementById('volNylon').value = state.volNylon * 100;
document.getElementById('volMelody').value = state.volMelody * 100;
document.getElementById('volBass').value = state.volBass * 100;
document.getElementById('volDrums').value = state.volDrums * 100;

const keyboard = document.getElementById('keyboard');
const notes = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
for (let oct = 3; oct <= 5; oct++) {
  notes.forEach(n => {
    const key = document.createElement('div');
    key.className = 'key' + (n.includes('#') ? ' black' : '');
    key.dataset.note = n + oct;
    keyboard.appendChild(key);
  });
}
if (navigator.requestMIDIAccess) {
  navigator.requestMIDIAccess().then(access => {
    document.getElementById('midiStatus').textContent = 'MIDI: connected (hardware keys preferred)';
    access.inputs.forEach(input => {
      input.onmidimessage = msg => {
        const [status, note, vel] = msg.data;
        if (status === 144 && vel > 0) {
          playNote(note, ctx ? ctx.currentTime : 0, 0.5, vel / 127);
        }
      };
    });
  }).catch(() => {});
}
