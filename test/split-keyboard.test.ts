// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { BLACK_LENGTH, KEY_HIGH, KEY_LOW, PAD, SEMITONE, WHITE_LENGTH, createSplitKeyboard,
  keyExtent, laneCentre } from '../src/ui/components/split-keyboard';
import { parseNoteName, parseNoteValue } from '../src/ui/components/labels';

/** jsdom has no PointerEvent and no layout: clientX and clientY are drawing units. */
function pointer(target: Element, type: string, x: number, y = 90): void {
  const event = new MouseEvent(type, { bubbles: true, clientX: x, clientY: y, button: 0 });
  Object.defineProperty(event, 'pointerId', { value: 1 });
  target.dispatchEvent(event);
}

function setup() {
  const onChange = vi.fn();
  const keyboard = createSplitKeyboard(onChange);
  keyboard.set(48, 72);
  const svg = keyboard.element.querySelector('svg')!;
  const handle = (which: string): Element => svg.querySelector(`[data-handle="${which}"]`)!;
  return { onChange, keyboard, svg, handle };
}

describe('split keyboard', () => {
  it('draws 88 named keys', () => {
    const { svg } = setup();
    const names = [...svg.querySelectorAll('.split-key-name')].map(n => n.textContent);
    expect(names).toHaveLength(88);
    expect(names).toContain('A0');
    expect(names).toContain('C#4');
    expect(names).toContain('C8');
  });

  it('enlarges the Setup split keyboard by 20% and preserves piano-roll column width', () => {
    const css = readFileSync('src/ui/piano-roll/piano-roll.css', 'utf8');
    const tokens = readFileSync('src/styles/tokens.css', 'utf8');
    const { svg } = setup();
    expect(css).toContain('--zoom-x: 40;');
    expect(tokens).toContain('--split-key-font: 0.6rem;');
    const width = Number(svg.getAttribute('width'));
    expect(width).toBeCloseTo((2 * 62 + 88 * 10) * 1.2);
    expect(SEMITONE).toBeCloseTo(10 * 1.2);
    expect(svg.querySelector('.split-key[data-color="white"] rect')?.getAttribute('height')).toBe(String(WHITE_LENGTH));
    expect(svg.querySelector('.split-key[data-color="black"] rect')?.getAttribute('height')).toBe(String(BLACK_LENGTH));
    expect(keyExtent(60).width).toBeCloseTo(SEMITONE * 5 / 3);
    expect(keyExtent(65).width).toBeCloseTo(SEMITONE * 7 / 4);
    expect(keyExtent(61)).toMatchObject({ width: SEMITONE, black: true });
    expect(keyExtent(KEY_LOW).x).toBe(PAD);
    const last = keyExtent(KEY_HIGH);
    expect(last.x + last.width).toBeCloseTo(PAD + 88 * SEMITONE);
  });

  it('places white-key labels below black-key overlap and near the key bottom', () => {
    const { svg } = setup();
    const whiteRect = svg.querySelector('.split-key[data-color="white"] rect')!;
    const whiteLabel = svg.querySelector('.split-key[data-color="white"] .split-key-name')!;
    const blackRect = svg.querySelector('.split-key[data-color="black"] rect')!;
    const whiteBottom = Number(whiteRect.getAttribute('y')) + Number(whiteRect.getAttribute('height'));
    const blackBottom = Number(blackRect.getAttribute('y')) + Number(blackRect.getAttribute('height'));
    const labelBaseline = Number(whiteLabel.getAttribute('y'));
    expect(whiteBottom - labelBaseline).toBeCloseTo(4 * 1.2);
    expect(labelBaseline - blackBottom).toBeGreaterThan(6);
  });

  it('parses MIDI values and sharp or enharmonic note names within split bounds', () => {
    expect(parseNoteValue('21', KEY_LOW, KEY_HIGH)).toBe(KEY_LOW);
    expect(parseNoteValue('108', KEY_LOW, KEY_HIGH)).toBe(KEY_HIGH);
    expect(parseNoteValue('A0', KEY_LOW, KEY_HIGH)).toBe(KEY_LOW);
    expect(parseNoteValue('C8', KEY_LOW, KEY_HIGH)).toBe(KEY_HIGH);
    expect(parseNoteValue('C#4', KEY_LOW, KEY_HIGH)).toBe(61);
    expect(parseNoteValue('db4', KEY_LOW, KEY_HIGH)).toBe(61);
    expect(parseNoteName('B#7')).toBe(KEY_HIGH);
    expect(parseNoteName('Cb8')).toBe(107);
    for (const invalid of ['20', '109', 'A-1', 'C#9', 'C##4', '60.5', '']) {
      expect(parseNoteValue(invalid, KEY_LOW, KEY_HIGH), invalid).toBeNull();
    }
  });

  it('drags a handle by its tag, keeping the grab offset', () => {
    const { onChange, svg, handle } = setup();
    const start = laneCentre(48) - 40; // on the lower tag, left of the note
    pointer(handle('lower').querySelector('rect')!, 'pointerdown', start);
    expect(onChange).not.toHaveBeenCalled();
    pointer(svg, 'pointermove', start + SEMITONE * 2);
    expect(onChange).toHaveBeenLastCalledWith('lower', 50);
    pointer(svg, 'pointerup', start);
    pointer(svg, 'pointermove', start + SEMITONE * 5);
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('jumps the nearer handle to a press on the rail, and ignores presses on keys', () => {
    const { onChange, svg } = setup();
    pointer(svg, 'pointerdown', laneCentre(84));
    expect(onChange).toHaveBeenLastCalledWith('upper', 84);
    pointer(svg, 'pointerup', 0);
    pointer(svg, 'pointerdown', laneCentre(30), 20);
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('stops one handle at the other', () => {
    const { onChange, handle } = setup();
    handle('lower').dispatchEvent(new KeyboardEvent('keydown', { key: 'End' }));
    expect(onChange).toHaveBeenLastCalledWith('lower', 72);
    expect(handle('upper').getAttribute('aria-valuenow')).toBe('72');
    handle('upper').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft' }));
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('highlights Lower and Upper splits with matching bands and omits handle vertical bars', () => {
    const { svg, handle } = setup();
    expect(svg.querySelectorAll('.split-key[data-region="lower"]')).toHaveLength(28);
    expect(svg.querySelectorAll('.split-key[data-region="middle"]')).toHaveLength(23);
    expect(svg.querySelectorAll('.split-key[data-region="upper"]')).toHaveLength(37);
    const lowerBand = svg.querySelector('.split-band[data-region="lower"]')!;
    const upperBand = svg.querySelector('.split-band[data-region="upper"]')!;
    expect(lowerBand.getAttribute('x')).toBe(String(PAD));
    expect(lowerBand.getAttribute('width')).toBe(String(28 * SEMITONE));
    expect(upperBand.getAttribute('x')).toBe(String(PAD + (72 - KEY_LOW) * SEMITONE));
    expect(upperBand.getAttribute('width')).toBe(String(37 * SEMITONE));
    expect(handle('lower').querySelector('line')).toBeNull();
    expect(handle('upper').querySelector('line')).toBeNull();
  });

  it('highlights A0 when the lower split is A0 (#138)', () => {
    const { keyboard, svg } = setup();
    keyboard.set(KEY_LOW, 72);
    const lower = [...svg.querySelectorAll('.split-key[data-region="lower"]')];
    expect(lower.map(key => key.getAttribute('data-midi'))).toEqual([String(KEY_LOW)]);
    expect(svg.querySelector('.split-band[data-region="lower"]')!.getAttribute('width')).toBe(String(SEMITONE));
  });

  it('ignores input while disabled', () => {
    const { onChange, keyboard, svg, handle } = setup();
    keyboard.setDisabled(true);
    handle('lower').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft' }));
    pointer(svg, 'pointerdown', laneCentre(30));
    expect(onChange).not.toHaveBeenCalled();
    expect(handle('lower').getAttribute('aria-disabled')).toBe('true');
  });
});
