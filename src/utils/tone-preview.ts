/**
 * Web Audio preview for tone assets (IR convolution + dry synth pluck).
 */

export async function decodeDataUrlToAudioBuffer(
  dataUrl: string,
  audioContext: AudioContext,
): Promise<AudioBuffer | null> {
  const raw = String(dataUrl || "").trim();
  if (!raw.startsWith("data:")) return null;
  try {
    const res = await fetch(raw);
    const ab = await res.arrayBuffer();
    return await audioContext.decodeAudioData(ab.slice(0));
  } catch {
    return null;
  }
}

export type TonePreviewHandle = {
  stop: () => void;
};

/** Short preview note through optional IR convolver. */
export function previewToneAsset(options: {
  audioContext: AudioContext;
  irBuffer: AudioBuffer | null;
  frequency?: number;
  gain?: number;
  wetMix?: number;
  waveform?: OscillatorType;
}): TonePreviewHandle {
  const ac = options.audioContext;
  void ac.resume().catch(() => undefined);
  const freq = options.frequency ?? 220;
  const gain = Math.max(0.05, Math.min(2, options.gain ?? 1));
  const wet = Math.max(0, Math.min(1, options.wetMix ?? 0.42));
  const dry = 1 - wet * 0.85;

  const osc = ac.createOscillator();
  const env = ac.createGain();
  osc.type = options.waveform ?? "triangle";
  osc.frequency.value = freq;
  const t0 = ac.currentTime;
  env.gain.setValueAtTime(0.0001, t0);
  env.gain.exponentialRampToValueAtTime(gain * dry, t0 + 0.008);
  env.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.55);

  osc.connect(env);

  const nodes: AudioNode[] = [env];
  if (options.irBuffer && wet > 0.01) {
    const conv = ac.createConvolver();
    conv.buffer = options.irBuffer;
    const wetGain = ac.createGain();
    wetGain.gain.value = gain * wet;
    env.connect(conv);
    conv.connect(wetGain);
    wetGain.connect(ac.destination);
    nodes.push(conv, wetGain);
  } else {
    env.connect(ac.destination);
  }

  osc.start(t0);
  osc.stop(t0 + 0.6);
  const stop = (): void => {
    nodes.forEach((n) => {
      try {
        n.disconnect();
      } catch {
        /* ignore */
      }
    });
    try {
      osc.stop();
    } catch {
      /* ignore */
    }
  };
  window.setTimeout(stop, 700);
  return { stop };
}
