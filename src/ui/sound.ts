let sharedAudioCtx: AudioContext | null = null;
let cachedChimeUrl: string | null = null;
let chimeAudioEl: HTMLAudioElement | null = null;

function buildChimeWavDataUrl(): string | null {
  if (typeof btoa !== 'function') return null;
  const sampleRate = 22050;
  const durationSec = 0.34;
  const numSamples = Math.floor(sampleRate * durationSec);
  const dataSize = numSamples * 2;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeAscii = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeAscii(36, 'data');
  view.setUint32(40, dataSize, true);

  // İki notalı net ve yumuşak bildirim sesi (C5 -> E5 -> G5 dokunuşu)
  for (let i = 0; i < numSamples; i++) {
    const t = i / sampleRate;
    let sample = 0;
    if (t < 0.16) {
      const env = Math.min(1, t / 0.012) * Math.exp(-t * 14);
      sample += Math.sin(2 * Math.PI * 523.25 * t) * env;
    }
    if (t >= 0.08) {
      const t2 = t - 0.08;
      const env2 = Math.min(1, t2 / 0.012) * Math.exp(-t2 * 10);
      sample += Math.sin(2 * Math.PI * 659.25 * t2) * env2 * 1.1;
    }
    const clamped = Math.max(-1, Math.min(1, sample * 0.42));
    view.setInt16(44 + i * 2, Math.round(clamped * 32767), true);
  }

  const bytes = new Uint8Array(buffer);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]!);
  }
  return `data:audio/wav;base64,${btoa(bin)}`;
}

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext;
  if (!Ctor) return null;
  if (!sharedAudioCtx) {
    try {
      sharedAudioCtx = new Ctor();
    } catch {
      return null;
    }
  }
  if (sharedAudioCtx.state === 'suspended') {
    sharedAudioCtx.resume().catch(() => {});
  }
  return sharedAudioCtx;
}

function getChimeAudioElement(): HTMLAudioElement | null {
  if (typeof Audio !== 'function') return null;
  if (!chimeAudioEl) {
    if (!cachedChimeUrl) cachedChimeUrl = buildChimeWavDataUrl();
    if (!cachedChimeUrl) return null;
    try {
      chimeAudioEl = new Audio(cachedChimeUrl);
      chimeAudioEl.preload = 'auto';
      chimeAudioEl.volume = 0.65;
    } catch {
      return null;
    }
  }
  return chimeAudioEl;
}

/**
 * Kullanıcı ilk tıkladığında ses bağlamını önceden açar; böylece başka sekmedeyken
 * sıra geldiğinde bildirim sesi tarayıcı tarafından engellenmeden çalar.
 */
export function unlockTurnAudio(): void {
  getAudioContext();
  getChimeAudioElement();
}

/**
 * Sıra oyuncuya geldiğinde çalınan net, yumuşak iki notalı bildirim sesi.
 * Arka plan sekmesinde de duyulur; ayarlardan kapatılabilir.
 */
export function playTurnChime(enabled: boolean): void {
  if (!enabled) return;

  // 1) HTMLAudioElement (arka plan sekmelerinde YouTube gibi güvenilir çalar)
  const el = getChimeAudioElement();
  if (el) {
    try {
      el.currentTime = 0;
      const p = el.play();
      if (p && typeof p.catch === 'function') {
        p.catch(() => {
          playViaWebAudio();
        });
      }
      return;
    } catch {
      // Web Audio fallback'e düş
    }
  }

  playViaWebAudio();
}

function playViaWebAudio(): void {
  const ctx = getAudioContext();
  if (!ctx) return;

  try {
    const now = ctx.currentTime;
    const notes = [523.25, 659.25]; // C5 -> E5
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + idx * 0.08);
      gain.gain.setValueAtTime(0.0001, now + idx * 0.08);
      gain.gain.exponentialRampToValueAtTime(0.22, now + idx * 0.08 + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.08 + 0.22);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.08);
      osc.stop(now + idx * 0.08 + 0.24);
    });
  } catch {
    // Ses çalma engellendiyse sessizce geç
  }
}
