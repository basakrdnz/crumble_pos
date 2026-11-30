// node scripts/yardim-sound.mjs assets/sounds/yardim.wav
// The help-call sound (2026-11-30, kullanıcı seçti "Kesik bip", 10 sn): three
// quick beeps like a pager every 1.2 s, a little louder over the first rings.
// 22.05 kHz, 16-bit mono PCM WAV (iOS notification sounds: linear PCM, < 30 s).
import { writeFileSync } from 'node:fs';

const out = process.argv[2];
const RATE = 22050;
const seconds = 10;
const n = Math.floor(RATE * seconds);
const buf = new Float64Array(n);
const TAU = 2 * Math.PI;
const f = 1568; // G6

for (let c = 0; c < 8; c++) {
  const amp = Math.min(1, 0.55 + c * 0.1);
  for (let b = 0; b < 3; b++) {
    const s0 = Math.floor((c * 1.2 + b * 0.16) * RATE);
    const len = Math.floor(0.1 * RATE);
    for (let i = 0; i < len && s0 + i < n; i++) {
      const x = i / RATE;
      const env = Math.min(1, x / 0.004) * Math.min(1, (len - i) / (0.01 * RATE));
      buf[s0 + i] += amp * env * (Math.sin(TAU * f * x) + 0.25 * Math.sin(TAU * f * 2 * x) + 0.12 * Math.sin(TAU * f * 3 * x)) * 0.7;
    }
  }
}

// Soft clip for loudness, then -1 dBFS.
let peak = 0;
for (let i = 0; i < n; i++) {
  buf[i] = Math.tanh(buf[i] * 1.6);
  peak = Math.max(peak, Math.abs(buf[i]));
}
const gain = (0.89 * 32767) / peak;
const data = Buffer.alloc(n * 2);
for (let i = 0; i < n; i++) data.writeInt16LE(Math.round(buf[i] * gain), i * 2);
const h = Buffer.alloc(44);
h.write('RIFF', 0); h.writeUInt32LE(36 + data.length, 4); h.write('WAVE', 8);
h.write('fmt ', 12); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22);
h.writeUInt32LE(RATE, 24); h.writeUInt32LE(RATE * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34);
h.write('data', 36); h.writeUInt32LE(data.length, 40);
writeFileSync(out, Buffer.concat([h, data]));
console.log(`wrote ${out}: ${seconds}s, ${((44 + data.length) / 1024) | 0} KB`);
