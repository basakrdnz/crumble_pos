// node scripts/yardim-sound.mjs assets/sounds/yardim.wav
// Generates the help-call sound: a soft three-note bell arpeggio, played twice
// (~3 s). 44.1 kHz, 16-bit mono PCM WAV (iOS accepts linear PCM in .wav).
import { writeFileSync } from 'node:fs';

const out = process.argv[2];
const rate = 44100;
const seconds = 3.2;
const n = Math.floor(rate * seconds);
const buf = new Float64Array(n);
const notes = [659.25, 783.99, 1046.5]; // E5 G5 C6
const starts = [];
for (const rep of [0, 1.45]) notes.forEach((f, i) => starts.push({ t: rep + i * 0.17, f }));

for (const { t, f } of starts) {
  const s0 = Math.floor(t * rate);
  for (let i = 0; s0 + i < n; i++) {
    const x = i / rate;
    const attack = Math.min(1, x / 0.006);
    const env = attack * Math.exp(-x / 0.42);
    if (env < 1e-4 && x > 0.1) break;
    const v =
      Math.sin(2 * Math.PI * f * x) +
      0.28 * Math.sin(2 * Math.PI * f * 2.0 * x) * Math.exp(-x / 0.2) +
      0.12 * Math.sin(2 * Math.PI * f * 3.01 * x) * Math.exp(-x / 0.1);
    buf[s0 + i] += env * v;
  }
}
// Fade the tail and normalize to -3 dBFS.
const fade = Math.floor(0.25 * rate);
for (let i = 0; i < fade; i++) buf[n - 1 - i] *= i / fade;
let peak = 0;
for (const v of buf) peak = Math.max(peak, Math.abs(v));
const gain = (0.708 * 32767) / peak;

const data = Buffer.alloc(n * 2);
for (let i = 0; i < n; i++) data.writeInt16LE(Math.round(buf[i] * gain), i * 2);
const header = Buffer.alloc(44);
header.write('RIFF', 0);
header.writeUInt32LE(36 + data.length, 4);
header.write('WAVE', 8);
header.write('fmt ', 12);
header.writeUInt32LE(16, 16);
header.writeUInt16LE(1, 20);
header.writeUInt16LE(1, 22);
header.writeUInt32LE(rate, 24);
header.writeUInt32LE(rate * 2, 28);
header.writeUInt16LE(2, 32);
header.writeUInt16LE(16, 34);
header.write('data', 36);
header.writeUInt32LE(data.length, 40);
writeFileSync(out, Buffer.concat([header, data]));
console.log(`wrote ${out}: ${seconds}s, ${(44 + data.length) / 1024 | 0} KB`);
