// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { levelToMidi, midiToLevel } from '../src/ui/piano-roll/arp-engine';
import { DOUBLE_CLICK_DELAY_MS, createPianoRoll } from '../src/ui/piano-roll/piano-roll';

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
  const open = () => {
    click(bar());
    vi.advanceTimersByTime(DOUBLE_CLICK_DELAY_MS);
  };
  const doubleClick = (node: Element) => {
    click(node);
    click(node, 2);
    node.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, detail: 2 }));
  };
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

  it('does not draw a full-row cursor outline while keeping keyboard announcements', () => {
    const roll = mount();
    const viewport = roll.element.querySelector<HTMLElement>('.pianoroll-viewport')!;
    viewport.focus();
    expect(roll.element.querySelector('.pianoroll-cursor')).toBeNull();
    press(viewport, 'ArrowUp');
    expect(viewport.getAttribute('aria-label')).toContain('Cursor on C#4');
  });

  it('opens velocity editing on a single click without removing the note', () => {
    mount();
    click(bar());
    expect(onToggle).not.toHaveBeenCalled();
    vi.advanceTimersByTime(DOUBLE_CLICK_DELAY_MS);
    expect(onToggle).not.toHaveBeenCalled();
    expect(text().value).toBe(String(levelToMidi(9)));
  });

  it('deletes a note on double-click without opening velocity editing', () => {
    mount();
    doubleClick(bar());
    vi.advanceTimersByTime(DOUBLE_CLICK_DELAY_MS * 2);
    expect(onToggle).toHaveBeenCalledWith(60, 2);
    expect(document.querySelector('.pianoroll-velocity-input')).toBeNull();
  });

  it('keeps text, slider and shade in step, and commits on an outside press', () => {
    mount();
    open();
    type('999');
    expect(text().value).toBe('127');
    expect(slider().value).toBe('127');
    expect(bar().dataset.vel).toBe('15');
    expect(text().dataset.vel).toBe('15');
    expect(document.querySelector('.pianoroll-velocity-stored')).toBeNull();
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

  it('previews an empty cell but leaves an existing note visually unchanged', () => {
    const roll = mount();
    const page = roll.element.querySelector<HTMLElement>('.pianoroll-roll-page')!;
    vi.spyOn(page, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 640, 1408));
    const pointerMove = (x: number, y: number) =>
      page.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: x, clientY: y }));
    pointerMove(60, 48 * 16 + 8);
    const preview = document.querySelector<HTMLElement>('.pianoroll-preview')!;
    expect(preview.hidden).toBe(false);
    expect(preview.dataset.row).toBe('49');
    expect(preview.dataset.col).toBe('2');

    page.dispatchEvent(new MouseEvent('mousemove', {
      bubbles: true,
      clientX: 100,
      clientY: 48 * 16 + 8,
    }));
    expect(preview.hidden).toBe(true);
    expect(preview.textContent).toBe('');
  });

  it('highlights a column edge and inserts at its sequence position', () => {
    const onInsert = vi.fn();
    const roll = createPianoRoll({ label: 'Test', columns: 16, onToggle, onInsert, onVelocity });
    document.body.replaceChildren(roll.element);
    roll.setNotes([{ pitch: 60, time: 0, velocity: 9 }]);
    const page = roll.element.querySelector<HTMLElement>('.pianoroll-roll-page')!;
    vi.spyOn(page, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 640, 1408));
    const y = 48 * 16 + 8;
    page.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: 40, clientY: y }));

    const preview = document.querySelector<HTMLElement>('.pianoroll-preview')!;
    expect(preview.hidden).toBe(false);
    expect(preview.dataset.insertEdge).toBe('left');
    expect(preview.dataset.col).toBe('2');
    expect(preview.textContent).toBe('');
    page.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 40, clientY: y }));
    expect(onInsert).toHaveBeenCalledWith(60, 1);
    expect(onToggle).not.toHaveBeenCalled();
  });

  it('uses light text only for the darkest velocity shades and keeps the edge marker visible', () => {
    const positions = readFileSync('src/ui/piano-roll/positions.css', 'utf8');
    const styles = readFileSync('src/ui/piano-roll/piano-roll.css', 'utf8');
    const tokens = readFileSync('src/styles/tokens.css', 'utf8');
    const shadeRule = (level: number): string =>
      positions.split('\n').find(line => line.includes(`[data-vel='${level}']`)) ?? '';

    expect(shadeRule(10)).toContain('--roll-vel-text-dark');
    expect(shadeRule(11)).toContain('--roll-vel-text-light');
    expect(styles).toContain('--zoom-x: 40;');
    expect(styles).toContain('border-left: 3px solid var(--roll-insert-edge);');
    expect(styles).toContain('border-right: 3px solid var(--roll-insert-edge);');
    expect(styles).toContain('.pianoroll-preview:not([data-insert-edge])');
    expect(tokens).toContain('--roll-insert-edge: #E6D0A0;');
    expect(styles).not.toContain('.pianoroll-cursor');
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
