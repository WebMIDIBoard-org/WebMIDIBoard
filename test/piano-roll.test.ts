// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { levelToMidi, midiToLevel } from '../src/ui/piano-roll/arp-engine';
import { REMOVE_DELAY_MS, createPianoRoll } from '../src/ui/piano-roll/piano-roll';

describe('velocity mapping', () => {
  it('round-trips all 16 stored levels and clamps to 1–127', () => {
    for (let level = 0; level < 16; level++) expect(midiToLevel(levelToMidi(level))).toBe(level);
    expect(levelToMidi(0)).toBe(1);
    expect(midiToLevel(999)).toBe(15);
    expect(midiToLevel(-5)).toBe(0);
  });
});

describe('piano roll', () => {
  const onToggle = vi.fn();
  const onVelocity = vi.fn();

  function mount() {
    const roll = createPianoRoll({ label: 'Test', columns: 16, numbered: true, onToggle, onVelocity });
    document.body.replaceChildren(roll.element);
    roll.setNotes([{ pitch: 60, time: 2, velocity: 9 }]);
    return roll;
  }
  const bar = () => document.querySelector<HTMLElement>('.pianoroll-note')!;
  const text = () => document.querySelector<HTMLInputElement>('.pianoroll-velocity-input')!;
  const slider = () => document.querySelector<HTMLInputElement>('.pianoroll-velocity-slider')!;
  const click = (node: Element, detail = 1) => node.dispatchEvent(new MouseEvent('click', { bubbles: true, detail }));
  const open = () => bar().dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
  const type = (value: string) => {
    text().value = value;
    text().dispatchEvent(new Event('input'));
  };
  const press = (node: Element, key: string) =>
    node.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));

  beforeEach(() => { vi.useFakeTimers(); onToggle.mockClear(); onVelocity.mockClear(); });
  afterEach(() => { vi.useRealTimers(); });

  it('names every key', () => {
    mount();
    const names = [...document.querySelectorAll('.pianoroll-key-name')].map(n => n.textContent);
    expect(names).toHaveLength(88);
    expect([names[0], names.at(-1)]).toEqual(['A0', 'C8']);
    expect(names.slice(39, 42)).toEqual(['C4', 'C#4', 'D4']);
  });

  it('numbers the slots and marks the filled ones', () => {
    mount();
    const heads = [...document.querySelectorAll<HTMLElement>('.pianoroll-head-col')];
    expect(heads.map(n => n.textContent)).toEqual(Array.from({ length: 16 }, (_, i) => String(i + 1)));
    expect(heads.map(n => n.dataset.filled).indexOf('true')).toBe(2);
    expect(heads.filter(n => n.dataset.filled === 'true')).toHaveLength(1);
  });

  it('clears a note only after the double-click window', () => {
    mount();
    click(bar());
    expect(onToggle).not.toHaveBeenCalled();
    vi.advanceTimersByTime(REMOVE_DELAY_MS);
    expect(onToggle).toHaveBeenCalledWith(60, 2);
  });

  it('opens the editor on double-click without clearing the note', () => {
    mount();
    click(bar());
    click(bar(), 2);
    open();
    vi.advanceTimersByTime(REMOVE_DELAY_MS * 2);
    expect(onToggle).not.toHaveBeenCalled();
    expect(text().value).toBe(String(levelToMidi(9)));
  });

  it('keeps text, slider and shade in step, and commits on an outside press', () => {
    mount();
    open();
    type('999');
    expect(text().value).toBe('127');
    expect(slider().value).toBe('127');
    expect(bar().dataset.vel).toBe('15');
    expect(text().dataset.vel).toBe('15');
    slider().value = '34';
    slider().dispatchEvent(new Event('input'));
    expect(text().value).toBe('34');
    expect(bar().dataset.vel).toBe('4');
    expect(onVelocity).not.toHaveBeenCalled();
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    expect(onVelocity).toHaveBeenCalledWith(2, 4);
    expect(text()).toBeNull();
  });

  it('cancels on Escape and commits on Enter', () => {
    mount();
    open();
    type('1');
    press(text(), 'Escape');
    expect(onVelocity).not.toHaveBeenCalled();
    expect(bar().dataset.vel).toBe('9');
    open();
    type('1');
    press(text(), 'Enter');
    expect(onVelocity).toHaveBeenCalledWith(2, 0);
  });

  it('commits when the roll is closed', () => {
    const roll = mount();
    open();
    type('127');
    roll.finish();
    expect(onVelocity).toHaveBeenCalledWith(2, 15);
  });

  it('appends and removes from the keyboard, and picks a note for velocity', () => {
    const onRemoveLast = vi.fn();
    const roll = createPianoRoll({ label: 'Test', columns: 16, onToggle, onRemoveLast, onVelocity });
    document.body.replaceChildren(roll.element);
    roll.setNotes([{ pitch: 64, time: 0, velocity: 9 }]);
    const viewport = document.querySelector('.pianoroll-viewport')!;
    press(viewport, 'Enter');
    expect(onToggle).toHaveBeenLastCalledWith(60, 1);
    press(viewport, 'Backspace');
    expect(onRemoveLast).toHaveBeenCalled();
    press(viewport, 'ArrowRight');
    press(viewport, 'v');
    expect(text().value).toBe(String(levelToMidi(9)));
  });
});
