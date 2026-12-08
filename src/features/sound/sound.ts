import { useSettings } from '../settings/store';

/**
 * Coin / button / drop effects synthesized with WebAudio (no audio files, no network).
 * Silently does nothing when sound is OFF or WebAudio is unavailable.
 */
export type SoundId = 'coin' | 'button' | 'drop';

let ctx: AudioContext | null = null;

function getCtx(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AC) return null;
  if (!ctx) {
    try {
      ctx = new AC();
    } catch {
      return null;
    }
  }
  return ctx;
}

function tone(ac: AudioContext, freq: number, start: number, dur: number, type: OscillatorType, vol = 0.12) {
  const o = ac.createOscillator();
  const g = ac.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, ac.currentTime + start);
  g.gain.setValueAtTime(0, ac.currentTime + start);
  g.gain.linearRampToValueAtTime(vol, ac.currentTime + start + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, ac.currentTime + start + dur);
  o.connect(g).connect(ac.destination);
  o.start(ac.currentTime + start);
  o.stop(ac.currentTime + start + dur + 0.02);
}

export function playSound(id: SoundId) {
  if (!useSettings.getState().sound) return;
  const ac = getCtx();
  if (!ac) return;
  try {
    if (ac.state === 'suspended') void ac.resume();
    if (id === 'coin') {
      tone(ac, 1318, 0, 0.12, 'square', 0.06);
      tone(ac, 1760, 0.08, 0.25, 'square', 0.06);
    } else if (id === 'button') {
      tone(ac, 520, 0, 0.08, 'triangle');
    } else {
      tone(ac, 330, 0, 0.12, 'sine', 0.18);
      tone(ac, 196, 0.1, 0.25, 'sine', 0.18);
    }
  } catch {
    /* ignore */
  }
}
