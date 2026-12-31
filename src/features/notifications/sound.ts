export type Chime = "warning" | "expiry" | "reminder";

const notes: Record<Chime, [number, number, number][]> = {
  warning: [[640, 0, 0.17], [810, 0.14, 0.20]],
  expiry: [[620, 0, 0.24], [915, 0.23, 0.29]],
  reminder: [[740, 0, 0.15], [915, 0.12, 0.16]],
};

export function playChime(context: AudioContext, kind: Chime, volume: number) {
  if (context.state !== "running" || volume <= 0) return;
  const start = context.currentTime + 0.01;
  for (const [frequency, delay, length] of notes[kind]) {
    const at = start + delay;
    const tone = context.createOscillator();
    const envelope = context.createGain();
    tone.type = "sine";
    tone.frequency.value = frequency;
    envelope.gain.setValueAtTime(0.0001, at);
    envelope.gain.exponentialRampToValueAtTime(0.12 * volume + 0.0001, at + 0.018);
    envelope.gain.exponentialRampToValueAtTime(0.0001, at + length);
    tone.connect(envelope);
    envelope.connect(context.destination);
    tone.onended = () => { tone.disconnect(); envelope.disconnect(); };
    tone.start(at);
    tone.stop(at + length);
  }
}
