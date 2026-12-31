// Tap tempo for the arpeggiator's fixed-rate tempo source (Setup P26, 40–999 bpm).
// The user taps a button in time; the BPM derives from the intervals between taps.
// Each tap updates the tempo draft only — undo/redo history is created when the
// Setup is saved, so rapid tapping never spams the edit history.

export interface TapTempoConfig {
  readonly minBpm: number;
  readonly maxBpm: number;
  /** A gap longer than this starts a fresh tap sequence instead of averaging with stale taps. */
  readonly resetAfterMs: number;
  /** How many recent taps the rolling window keeps for the BPM average. */
  readonly windowSize: number;
}

/** The BPM bounds match the P26 fixed-rate range (40–999). */
export const TAP_TEMPO_CONFIG: TapTempoConfig = {
  minBpm: 40,
  maxBpm: 999,
  resetAfterMs: 2500,
  windowSize: 8,
};

/** Clamp and round an arbitrary number into the valid fixed-rate BPM range. */
export function clampBpm(value: number, config: TapTempoConfig = TAP_TEMPO_CONFIG): number {
  if (!Number.isFinite(value) || value <= 0) return config.minBpm;
  return Math.min(config.maxBpm, Math.max(config.minBpm, Math.round(value)));
}

/** BPM implied by one average interval in milliseconds, clamped to the config range. */
export function bpmFromIntervalMs(intervalMs: number, config: TapTempoConfig = TAP_TEMPO_CONFIG): number {
  if (!Number.isFinite(intervalMs) || intervalMs <= 0) return config.maxBpm;
  return clampBpm(60000 / intervalMs, config);
}

/** Rolling tap-sequence tracker: keeps recent stamps and resets after inactivity. */
export class TapTempoTracker {
  private readonly config: TapTempoConfig;
  private stamps: number[] = [];

  constructor(config: TapTempoConfig = TAP_TEMPO_CONFIG) {
    this.config = config;
  }

  /** True once the current sequence holds enough taps to produce a BPM. */
  get hasSample(): boolean {
    return this.stamps.length >= 2;
  }

  /**
   * BPM from the mean interval of the taps in the current window.
   * Before the second tap this is the minimum so a lone tap never
   * jumps the BPM field.
   */
  get bpm(): number {
    if (this.stamps.length < 2) return this.config.minBpm;
    let total = 0;
    for (let i = 1; i < this.stamps.length; i++) total += this.stamps[i]! - this.stamps[i - 1]!;
    return bpmFromIntervalMs(total / (this.stamps.length - 1), this.config);
  }

  /** Register a tap at timestamp `now` (ms) and return the current BPM. */
  tap(now: number): number {
    const last = this.stamps[this.stamps.length - 1];
    if (last === undefined || now - last > this.config.resetAfterMs) this.stamps = [];
    this.stamps.push(now);
    if (this.stamps.length > this.config.windowSize) this.stamps.shift();
    return this.bpm;
  }

  /** Start fresh: drop the current sequence. */
  reset(): void {
    this.stamps = [];
  }
}

/**
 * Button the user taps in time. `click` covers both mouse and keyboard
 * activation (Enter/Space on the focused button fire `click`).
 * `now` and `config` are injectable for tests.
 */
export function createTapTempoButton(
  onBpm: (bpm: number) => void,
  now: () => number = () => performance.now(),
  config: TapTempoConfig = TAP_TEMPO_CONFIG,
): { button: HTMLButtonElement; reset: () => void } {
  const tracker = new TapTempoTracker(config);
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'button tap-tempo';
  button.textContent = 'Tap tempo';
  button.addEventListener('keydown', event => {
    if (event.repeat) event.preventDefault();
  });
  button.addEventListener('click', () => {
    const bpm = tracker.tap(now());
    if (tracker.hasSample) onBpm(bpm);
  });
  return { button, reset: () => tracker.reset() };
}
