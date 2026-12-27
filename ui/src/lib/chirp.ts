// SPDX-License-Identifier: GPL-2.0-only
// Lightweight shared Web Audio synthesizer for the subtle "Meep!" arrival chime.
// Reuses a single suspended AudioContext to avoid OS WASAPI thread churn on low-spec Windows OPS boards.

let sharedCtx: AudioContext | null = null;
let suspendTimer: number | null = null;

function getAudioContext(): AudioContext | null {
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return null;
  if (!sharedCtx || sharedCtx.state === 'closed') {
    sharedCtx = new AudioCtx();
  }
  return sharedCtx;
}

export function playMeepChirp(): void {
  try {
    const ctx = getAudioContext();
    if (!ctx) return;

    const trigger = () => {
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      const filter = ctx.createBiquadFilter();

      osc.type = 'triangle';
      osc.frequency.setValueAtTime(640, now);
      osc.frequency.exponentialRampToValueAtTime(1180, now + 0.08);
      osc.frequency.exponentialRampToValueAtTime(920, now + 0.16);

      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(1100, now);
      filter.Q.setValueAtTime(2.5, now);

      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(0.14, now + 0.025);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.19);

      osc.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);

      osc.start(now);
      osc.stop(now + 0.21);

      if (suspendTimer !== null) window.clearTimeout(suspendTimer);
      suspendTimer = window.setTimeout(() => {
        suspendTimer = null;
        if (ctx.state === 'running') {
          void ctx.suspend();
        }
      }, 600);
    };

    if (ctx.state === 'suspended') {
      void ctx.resume().then(trigger).catch(() => {});
    } else {
      trigger();
    }
  } catch {
    // Audio playback is optional and silently skipped if blocked by autoplay policy.
  }
}
