/** Short reference sine for tuning by ear (tap a string target). */

let ctx: AudioContext | null = null;
let activeOsc: OscillatorNode | null = null;
let activeGain: GainNode | null = null;

export function playReferenceTone(hz: number, durationMs = 900): void {
  if (!Number.isFinite(hz) || hz <= 0) return;
  if (!ctx) ctx = new AudioContext();
  void ctx.resume();

  stopReferenceTone();

  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = "sine";
  osc.frequency.value = hz;
  gain.gain.value = 0.0001;
  osc.connect(gain);
  gain.connect(ctx.destination);

  const now = ctx.currentTime;
  gain.gain.exponentialRampToValueAtTime(0.22, now + 0.04);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + durationMs / 1000);

  osc.start(now);
  osc.stop(now + durationMs / 1000 + 0.05);
  activeOsc = osc;
  activeGain = gain;
  osc.onended = () => {
    if (activeOsc === osc) {
      activeOsc = null;
      activeGain = null;
    }
  };
}

export function stopReferenceTone(): void {
  try {
    activeOsc?.stop();
  } catch {
    /* already stopped */
  }
  activeOsc = null;
  activeGain = null;
}
