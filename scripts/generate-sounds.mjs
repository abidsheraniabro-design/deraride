// Generates the two small synthetic sound assets bundled by Dera Ride:
//   assets/sounds/new-ride.mp3   — looping two-phrase bell chime
//   assets/sounds/car-start.mp3  — short starter crank + engine rev
// Pure Node synthesis (no samples/third-party audio) + ffmpeg MP3 encoding.
// Usage: node scripts/generate-sounds.mjs
import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SAMPLE_RATE = 44100;
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = resolve(ROOT, 'assets/sounds');

function clamp(value, min = -1, max = 1) {
  return Math.max(min, Math.min(max, value));
}

function normalize(samples, peak = 0.9) {
  let max = 0;
  for (const value of samples) max = Math.max(max, Math.abs(value));
  if (!max) return samples;
  const scale = peak / max;
  for (let i = 0; i < samples.length; i += 1) samples[i] *= scale;
  return samples;
}

function fadeEdges(samples, fadeSeconds = 0.02) {
  const count = Math.max(1, Math.floor(fadeSeconds * SAMPLE_RATE));
  for (let i = 0; i < count && i < samples.length; i += 1) {
    const gain = i / count;
    samples[i] *= gain;
    samples[samples.length - 1 - i] *= gain;
  }
  return samples;
}

function writeWavMono(samples) {
  const bytesPerSample = 2;
  const dataSize = samples.length * bytesPerSample;
  const buffer = Buffer.alloc(44 + dataSize);
  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write('WAVE', 8);
  buffer.write('fmt ', 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20); // PCM
  buffer.writeUInt16LE(1, 22); // mono
  buffer.writeUInt32LE(SAMPLE_RATE, 24);
  buffer.writeUInt32LE(SAMPLE_RATE * bytesPerSample, 28);
  buffer.writeUInt16LE(bytesPerSample, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36);
  buffer.writeUInt32LE(dataSize, 40);
  for (let i = 0; i < samples.length; i += 1) {
    const int16 = Math.round(clamp(samples[i], -1, 1) * 32767);
    buffer.writeInt16LE(int16, 44 + i * bytesPerSample);
  }
  return buffer;
}

function encodeMp3(samples, filePath) {
  const wav = writeWavMono(samples);
  const result = spawnSync(
    'ffmpeg',
    [
      '-hide_banner',
      '-loglevel',
      'error',
      '-y',
      '-f',
      'wav',
      '-i',
      'pipe:0',
      '-codec:a',
      'libmp3lame',
      '-b:a',
      '96k',
      filePath,
    ],
    { input: wav, encoding: 'utf8' },
  );
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`ffmpeg failed for ${filePath}: ${result.stderr || 'unknown error'}`);
  }
}

function makeNewRideChime() {
  const duration = 1.32;
  const samples = new Float32Array(Math.floor(duration * SAMPLE_RATE));
  const strikes = [
    { at: 0.0, freq: 880.0, gain: 0.52, decay: 6.0, length: 0.62 },
    { at: 0.16, freq: 1174.66, gain: 0.46, decay: 6.5, length: 0.58 },
    { at: 0.32, freq: 1567.98, gain: 0.42, decay: 7.0, length: 0.55 },
    { at: 0.7, freq: 880.0, gain: 0.4, decay: 6.4, length: 0.56 },
    { at: 0.86, freq: 1174.66, gain: 0.36, decay: 6.8, length: 0.46 },
  ];

  for (let i = 0; i < samples.length; i += 1) {
    const t = i / SAMPLE_RATE;
    let sum = 0;
    for (const strike of strikes) {
      if (t < strike.at || t >= strike.at + strike.length) continue;
      const local = t - strike.at;
      const attack = 1 - Math.exp(-local * 150);
      const release = Math.exp(-local * strike.decay);
      const fade = clamp((strike.length - local) / 0.08, 0, 1);
      const env = attack * release * fade;
      const phase = 2 * Math.PI * strike.freq * local;
      const bell =
        Math.sin(phase) +
        0.34 * Math.sin(phase * 2.01) * Math.exp(-local * 3.2) +
        0.16 * Math.sin(phase * 3.02) * Math.exp(-local * 5.0);
      sum += strike.gain * env * bell;
    }
    samples[i] = sum;
  }
  normalize(samples, 0.9);
  fadeEdges(samples, 0.012);
  return samples;
}

function makeCarStart() {
  const duration = 1.65;
  const samples = new Float32Array(Math.floor(duration * SAMPLE_RATE));
  let seed = 0x51a7c0de;
  const noise = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return (seed / 0xffffffff) * 2 - 1;
  };
  const smoothNoise = { value: 0 };

  let phase = 0;
  for (let i = 0; i < samples.length; i += 1) {
    const t = i / SAMPLE_RATE;
    // Starter motor cranking 0.00–0.46s: pulsing mid-low whine + gear noise.
    let starter = 0;
    if (t < 0.48) {
      const local = t / 0.48;
      const attack = Math.min(1, t / 0.03);
      const tail = Math.min(1, (0.48 - t) / 0.08);
      const starterEnv = attack * tail;
      const freq = 108 + local * 26;
      const p = 2 * Math.PI * freq * t;
      const pulse = 0.55 + 0.45 * Math.sin(2 * Math.PI * 13.5 * t);
      starter =
        starterEnv *
        pulse *
        (0.5 * Math.sin(p) + 0.28 * Math.sin(p * 2) + 0.2 * Math.sin(p * 3) + 0.12 * noise());
    }

    // Engine catches around 0.34s, revs up, then settles into idle.
    let engine = 0;
    if (t >= 0.32) {
      const local = t - 0.32;
      const revT = clamp(local / 0.55, 0, 1);
      const settleT = clamp((local - 0.55) / 0.78, 0, 1);
      const revFreq = 62 + 90 * Math.sin(revT * Math.PI * 0.5) - 28 * settleT;
      const firing = revFreq * 2;
      phase += (2 * Math.PI * revFreq) / SAMPLE_RATE;
      smoothNoise.value = smoothNoise.value * 0.86 + noise() * 0.14;
      const engineEnv = clamp(local / 0.09, 0, 1) * clamp((duration - t) / 0.2, 0, 1);
      const harmonic =
        0.6 * Math.sin(phase) +
        0.34 * Math.sin(phase * 2 + 0.3) +
        0.22 * Math.sin(phase * 3.01) +
        0.14 * Math.sin(phase * 4.02) +
        0.09 * Math.sin(phase * 5.03);
      const rumble = 0.1 * Math.sin(phase * 0.5);
      const exhaust = 0.11 * smoothNoise.value * (0.6 + 0.4 * Math.sin(2 * Math.PI * firing * local));
      engine = engineEnv * (harmonic * 0.72 + rumble + exhaust);
    }

    samples[i] = starter * 0.58 + engine * 0.95;
  }
  normalize(samples, 0.88);
  fadeEdges(samples, 0.015);
  return samples;
}

mkdirSync(OUT_DIR, { recursive: true });
const outputs = [
  ['new-ride.mp3', makeNewRideChime()],
  ['car-start.mp3', makeCarStart()],
];
for (const [name, samples] of outputs) {
  const target = resolve(OUT_DIR, name);
  encodeMp3(samples, target);
  const seconds = (samples.length / SAMPLE_RATE).toFixed(2);
  console.log(`Generated ${name} (${seconds}s)`);
}
