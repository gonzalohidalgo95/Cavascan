const WEB_ORDERS_MUTE_STORAGE_KEY = "cavascan_web_orders_muted_v1";

export function loadWebOrdersSoundMuted(): boolean {
  if (typeof localStorage === "undefined") return false;
  try {
    return localStorage.getItem(WEB_ORDERS_MUTE_STORAGE_KEY) === "true";
  } catch {
    return false;
  }
}

export function saveWebOrdersSoundMuted(muted: boolean): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(WEB_ORDERS_MUTE_STORAGE_KEY, String(muted));
  } catch {
    // Ignore storage errors
  }
}

/**
 * Plays a pleasant two-tone store bell chime synthesized with native Web Audio API.
 * Safe in browsers where AudioContext is suspended before user interaction.
 */
export function playNewWebOrderChime(): void {
  if (typeof window === "undefined") return;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) return;

    const ctx = new AudioCtx();
    if (ctx.state === "suspended") {
      void ctx.resume().catch(() => undefined);
    }

    const now = ctx.currentTime;
    const notes: Array<{ freq: number; start: number; duration: number; gain: number }> = [
      { freq: 783.99, start: 0, duration: 0.24, gain: 0.14 }, // G5
      { freq: 1046.5, start: 0.14, duration: 0.42, gain: 0.16 }, // C6
      { freq: 1318.51, start: 0.3, duration: 0.52, gain: 0.11 }, // E6
    ];

    for (const note of notes) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(note.freq, now + note.start);

      gain.gain.setValueAtTime(0.0001, now + note.start);
      gain.gain.exponentialRampToValueAtTime(note.gain, now + note.start + 0.02);
      gain.gain.exponentialRampToValueAtTime(
        0.0001,
        now + note.start + note.duration
      );

      osc.connect(gain);
      gain.connect(ctx.destination);

      osc.start(now + note.start);
      osc.stop(now + note.start + note.duration + 0.02);
    }

    window.setTimeout(() => {
      void ctx.close().catch(() => undefined);
    }, 1100);
  } catch {
    // Ignore audio context restriction errors
  }
}
