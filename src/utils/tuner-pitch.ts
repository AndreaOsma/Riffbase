/** Pitch detection helpers (autocorrelation + harmonic scoring). */

export function bufferRms(buffer: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < buffer.length; i++) sum += buffer[i] * buffer[i];
  return Math.sqrt(sum / buffer.length);
}

/** McLeod-style autocorrelation peak → Hz, or -1. */
export function autoCorrelatePitch(
  buffer: Float32Array,
  sampleRate: number,
  minHz: number,
  maxHz: number,
): number {
  const size = buffer.length;
  const rms = bufferRms(buffer);
  if (rms < 0.006) return -1;

  let r1 = 0;
  let r2 = size - 1;
  const threshold = 0.15;
  for (let i = 0; i < size / 2; i++) {
    if (Math.abs(buffer[i]) < threshold) {
      r1 = i;
      break;
    }
  }
  for (let i = 1; i < size / 2; i++) {
    if (Math.abs(buffer[size - i]) < threshold) {
      r2 = size - i;
      break;
    }
  }

  const trimmed = buffer.subarray(r1, r2);
  const trimmedSize = trimmed.length;
  if (trimmedSize < 64) return -1;

  const c = new Float64Array(trimmedSize);
  for (let i = 0; i < trimmedSize; i++) {
    let sum = 0;
    for (let j = 0; j < trimmedSize - i; j++) sum += trimmed[j] * trimmed[j + i];
    c[i] = sum;
  }

  let d = 0;
  while (d + 1 < c.length && c[d] > c[d + 1]) d++;

  const minLag = Math.floor(sampleRate / maxHz);
  const maxLag = Math.ceil(sampleRate / minHz);
  let maxval = -1;
  let maxpos = -1;
  for (let i = Math.max(d, minLag); i < Math.min(trimmedSize, maxLag); i++) {
    if (c[i] > maxval) {
      maxval = c[i];
      maxpos = i;
    }
  }
  if (maxpos <= 0 || maxpos + 1 >= c.length) return -1;

  let t0 = maxpos;
  const x1 = c[t0 - 1];
  const x2 = c[t0];
  const x3 = c[t0 + 1];
  const a = (x1 + x3 - 2 * x2) / 2;
  const b = (x3 - x1) / 2;
  if (a) t0 -= b / (2 * a);

  const freq = sampleRate / t0;
  if (!Number.isFinite(freq) || freq < minHz || freq > maxHz) return -1;
  return freq;
}

/** Prefer fundamental over detected harmonics using FFT energy at H1…H4. */
export function refineFundamentalHz(
  hz: number,
  freqDb: Float32Array,
  sampleRate: number,
  fftSize: number,
  minHz: number,
  maxHz: number,
): number {
  const binHz = sampleRate / fftSize;

  const harmonicScore = (f: number): number => {
    if (f < minHz || f > maxHz) return 0;
    let score = 0;
    for (let h = 1; h <= 5; h++) {
      const bin = Math.round((f * h) / binHz);
      if (bin >= 1 && bin < freqDb.length) {
        score += Math.max(0, freqDb[bin] + 90);
      }
    }
    return score;
  };

  let best = hz;
  let bestScore = harmonicScore(hz);
  for (const div of [2, 3, 4]) {
    const candidate = hz / div;
    if (candidate < minHz) break;
    const s = harmonicScore(candidate);
    if (s > bestScore * 1.12) {
      bestScore = s;
      best = candidate;
    }
  }
  return best;
}
