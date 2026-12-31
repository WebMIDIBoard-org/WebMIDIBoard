// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { TAP_TEMPO_CONFIG, TapTempoTracker, bpmFromIntervalMs, clampBpm, createTapTempoButton } from '../src/ui/tap-tempo';

describe('clampBpm', () => {
  it('clamps to the 40–999 range and rounds', () => {
    expect(clampBpm(39.4)).toBe(40);
    expect(clampBpm(40)).toBe(40);
    expect(clampBpm(120.6)).toBe(121);
    expect(clampBpm(999.2)).toBe(999);
    expect(clampBpm(1000)).toBe(999);
    expect(clampBpm(0)).toBe(40);
    expect(clampBpm(Number.NaN)).toBe(40);
  });
});

describe('bpmFromIntervalMs', () => {
  it('converts an interval to bpm and clamps it', () => {
    expect(bpmFromIntervalMs(500)).toBe(120);
    expect(bpmFromIntervalMs(1000)).toBe(60);
    expect(bpmFromIntervalMs(10000)).toBe(40); // 6 bpm -> minimum
    expect(bpmFromIntervalMs(20)).toBe(999); // 3000 bpm -> maximum
    expect(bpmFromIntervalMs(0)).toBe(999);
    expect(bpmFromIntervalMs(Number.NaN)).toBe(999);
  });
});

describe('TapTempoTracker', () => {
  it('has no sample before the second tap', () => {
    const tracker = new TapTempoTracker();
    expect(tracker.hasSample).toBe(false);
    tracker.tap(0);
    expect(tracker.hasSample).toBe(false);
    expect(tracker.bpm).toBe(TAP_TEMPO_CONFIG.minBpm);
  });

  it('computes bpm from the interval between two taps', () => {
    const tracker = new TapTempoTracker();
    tracker.tap(0);
    expect(tracker.tap(500)).toBe(120);
  });

  it('averages the intervals of the rolls in the current window', () => {
    const tracker = new TapTempoTracker({ ...TAP_TEMPO_CONFIG, windowSize: 4, resetAfterMs: 1e9 });
    tracker.tap(0);
    tracker.tap(500);
    tracker.tap(1100); // intervals 500, 600
    // + 600 -> intervals 500, 600, 600; mean 566.7 ms -> 105.9 bpm -> 106
    expect(tracker.tap(1700)).toBe(106);
  });

  it('drops the oldest tap once the window is full', () => {
    const tracker = new TapTempoTracker({ ...TAP_TEMPO_CONFIG, windowSize: 3, resetAfterMs: 1e9 });
    tracker.tap(0);
    tracker.tap(500);
    tracker.tap(1100); // intervals 500, 600 -> mean 550 -> 109.1 -> 109
    expect(tracker.tap(1700)).toBe(100); // window [500, 1100, 1700]: intervals 600, 600 -> 100
  });

  it('resets the sequence after the inactivity timeout', () => {
    const tracker = new TapTempoTracker();
    tracker.tap(0);
    tracker.tap(500); // 120 bpm
    tracker.tap(500 + TAP_TEMPO_CONFIG.resetAfterMs + 100); // gap 2600 ms -> reset
    expect(tracker.hasSample).toBe(false);
    expect(tracker.tap(500 + TAP_TEMPO_CONFIG.resetAfterMs + 600)).toBe(120);
  });

  it('keeps the sequence for a gap under the timeout', () => {
    const tracker = new TapTempoTracker();
    tracker.tap(0);
    tracker.tap(500);
    tracker.tap(500 + TAP_TEMPO_CONFIG.resetAfterMs - 1); // gap 2499 ms -> continues
    expect(tracker.hasSample).toBe(true);
  });

  it('resets on request', () => {
    const tracker = new TapTempoTracker();
    tracker.tap(0);
    tracker.tap(500);
    tracker.reset();
    expect(tracker.hasSample).toBe(false);
    expect(tracker.bpm).toBe(TAP_TEMPO_CONFIG.minBpm);
  });
});

describe('createTapTempoButton', () => {
  it('reports the derived bpm on each tap after the first', () => {
    let now = 0;
    const seen: number[] = [];
    const { button } = createTapTempoButton(bpm => seen.push(bpm), () => now);
    button.click();
    expect(seen).toEqual([]);
    now = 500;
    button.click();
    expect(seen).toEqual([120]);
  });

  it('resets the sequence on request', () => {
    let now = 0;
    const seen: number[] = [];
    const tap = createTapTempoButton(bpm => seen.push(bpm), () => now);
    tap.button.click();
    now = 500;
    tap.button.click();
    tap.reset();
    now = 1000;
    tap.button.click();
    expect(seen).toEqual([120]);
  });

  it('cancels repeated keydown events', () => {
    const { button } = createTapTempoButton(() => {});
    const event = new KeyboardEvent('keydown', { key: 'Enter', repeat: true, cancelable: true });
    button.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
  });

  it('is a clickable button', () => {
    const { button } = createTapTempoButton(() => {});
    expect(button.tagName).toBe('BUTTON');
    expect(button.type).toBe('button');
    expect(button.textContent).toBe('Tap tempo');
  });
});
