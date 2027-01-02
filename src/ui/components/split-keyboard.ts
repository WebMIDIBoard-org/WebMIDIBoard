// Horizontal 88-key split display with a two-handle slider (#103). The key geometry is the
// piano roll's (piano-roll.css) turned on its side. Drawn in SVG so that positions are
// attributes: scripts never set element.style.
import { h } from './dom';
import { noteName } from './labels';

export const KEY_LOW = 21; // A0
export const KEY_HIGH = 108; // C8
const SPLIT_KEY_SCALE = 1.2;
/** Horizontal pitch spacing in the Setup split keyboard. */
export const SEMITONE = 10 * SPLIT_KEY_SCALE;
export const WHITE_LENGTH = 36 * SPLIT_KEY_SCALE;
export const BLACK_LENGTH = 24 * SPLIT_KEY_SCALE;
/** Room at each end for a handle's name tag. */
export const PAD = 62 * SPLIT_KEY_SCALE;

const BAND = 5 * SPLIT_KEY_SCALE; // range marker above the keys
const TAG_WIDTH = 54 * SPLIT_KEY_SCALE;
const TAG_HEIGHT = 16 * SPLIT_KEY_SCALE;
const KEYS_BOTTOM = BAND + WHITE_LENGTH;
const WHITE_LABEL_BOTTOM_GAP = 4 * SPLIT_KEY_SCALE;
const RAIL_Y = KEYS_BOTTOM + 12 * SPLIT_KEY_SCALE;
const HEIGHT = RAIL_Y + TAG_HEIGHT / 2 + 2 * SPLIT_KEY_SCALE;
const WIDTH = PAD * 2 + (KEY_HIGH - KEY_LOW + 1) * SEMITONE;

/** White key extents in semitones above C: C D E are 5/3 wide, F G A B are 7/4. */
const WHITE: Readonly<Record<number, readonly [number, number]>> = {
  0: [0, 5 / 3], 2: [5 / 3, 10 / 3], 4: [10 / 3, 5],
  5: [5, 6.75], 7: [6.75, 8.5], 9: [8.5, 10.25], 11: [10.25, 12],
};

export function keyExtent(midi: number): { x: number; width: number; black: boolean } {
  const c = midi - (midi % 12);
  const white = WHITE[midi % 12];
  // The end keys are clipped to the 88 semitones, as on the roll.
  const from = Math.max(white ? c + white[0] : midi, KEY_LOW);
  const to = Math.min(white ? c + white[1] : midi + 1, KEY_HIGH + 1);
  return { x: PAD + (from - KEY_LOW) * SEMITONE, width: (to - from) * SEMITONE, black: !white };
}

/** Horizontal centre of a note's semitone lane, where its handle points. */
export const laneCentre = (midi: number): number => PAD + (midi - KEY_LOW + 0.5) * SEMITONE;

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));
const noteAt = (x: number): number => clamp(Math.floor((x - PAD) / SEMITONE) + KEY_LOW, KEY_LOW, KEY_HIGH);

function s(tag: string, attrs: Readonly<Record<string, string | number>> = {}, ...children: (Node | string)[]): SVGElement {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, String(value));
  node.append(...children);
  return node;
}

export type SplitHandle = 'lower' | 'upper';

export interface SplitKeyboard {
  readonly element: HTMLElement;
  /** `lower` is the last key of the lower region (P1); `upper` is the first key of the upper region (P2). */
  /** Identifies the pointer drag in progress; undefined for keyboard steps. */
  gesture(): number | undefined;
  set(lower: number, upper: number): void;
  setDisabled(disabled: boolean): void;
}

export function createSplitKeyboard(onChange: (handle: SplitHandle, note: number) => void): SplitKeyboard {
  const values: Record<SplitHandle, number> = { lower: KEY_LOW, upper: KEY_HIGH };
  let disabled = false;

  const whites: SVGElement[] = [];
  const blacks: SVGElement[] = [];
  const keys = new Map<number, SVGElement>();
  for (let midi = KEY_LOW; midi <= KEY_HIGH; midi++) {
    const { x, width, black } = keyExtent(midi);
    const centre = x + width / 2;
    const label = black
      ? s('text', { class: 'split-key-name', x: centre, y: BAND + BLACK_LENGTH - 4,
        transform: `rotate(-90 ${centre} ${BAND + BLACK_LENGTH - 4})` }, noteName(midi))
      : s('text', { class: 'split-key-name', x: centre, y: KEYS_BOTTOM - WHITE_LABEL_BOTTOM_GAP,
        'text-anchor': 'middle' }, noteName(midi));
    const key = s('g', { class: 'split-key', 'data-midi': midi, 'data-color': black ? 'black' : 'white' },
      s('rect', { x, y: BAND, width, height: black ? BLACK_LENGTH : WHITE_LENGTH }), label);
    keys.set(midi, key);
    (black ? blacks : whites).push(key);
  }

  const lowerBand = s('rect', { class: 'split-band', 'data-region': 'lower', x: PAD, y: 0, height: BAND - 2 });
  const upperBand = s('rect', { class: 'split-band', 'data-region': 'upper', y: 0, height: BAND - 2 });

  // Each handle lies wholly to one side of its note, so equal splits never hide one.
  const handle = (which: SplitHandle): { node: SVGElement; text: SVGElement } => {
    const left = which === 'lower' ? -TAG_WIDTH : 0;
    const text = s('text', { x: left + TAG_WIDTH / 2, y: RAIL_Y, 'text-anchor': 'middle' });
    const node = s('g', {
      class: 'split-handle', 'data-handle': which, role: 'slider', tabindex: 0,
      'aria-label': which === 'lower' ? 'Lower split' : 'Upper split',
      'aria-valuemin': KEY_LOW, 'aria-valuemax': KEY_HIGH,
    },
    s('rect', { x: left, y: RAIL_Y - TAG_HEIGHT / 2, width: TAG_WIDTH, height: TAG_HEIGHT, rx: 3 }),
    text);
    return { node, text };
  };
  const handles = { lower: handle('lower'), upper: handle('upper') };

  const svg = s('svg', { width: WIDTH, height: HEIGHT, viewBox: `0 0 ${WIDTH} ${HEIGHT}`,
    role: 'group', 'aria-label': 'Keyboard split points' },
  ...whites, ...blacks, lowerBand, upperBand,
  s('line', { class: 'split-rail', x1: PAD, x2: WIDTH - PAD, y1: RAIL_Y, y2: RAIL_Y }),
  handles.lower.node, handles.upper.node) as SVGSVGElement;
  const element = h('section', { class: 'split-keyboard' });
  element.append(svg);

  function set(lower: number, upper: number): void {
    values.lower = lower;
    values.upper = upper;
    for (const which of ['lower', 'upper'] as const) {
      const value = values[which];
      const { node, text } = handles[which];
      node.setAttribute('transform', `translate(${laneCentre(value)} 0)`);
      node.setAttribute('aria-valuenow', String(value));
      node.setAttribute('aria-valuetext', noteName(value));
      text.textContent = `${which === 'lower' ? 'Lower' : 'Upper'} ${noteName(value)}`;
    }
    // Highlight Lower (<= lower) and Upper (>= upper) splits; Middle remains unhighlighted.
    // When both splits share a key, Upper takes it.
    lowerBand.setAttribute('width', String(Math.max(0, Math.min(lower, upper - 1) - KEY_LOW + 1) * SEMITONE));
    upperBand.setAttribute('x', String(PAD + (upper - KEY_LOW) * SEMITONE));
    upperBand.setAttribute('width', String(Math.max(0, KEY_HIGH + 1 - upper) * SEMITONE));
    for (const [midi, key] of keys) {
      key.setAttribute('data-region', midi >= upper ? 'upper' : midi <= lower ? 'lower' : 'middle');
    }
  }

  function move(which: SplitHandle, note: number): void {
    const next = which === 'lower'
      ? clamp(note, KEY_LOW, Math.min(values.upper, KEY_HIGH))
      : clamp(note, Math.max(values.lower, KEY_LOW), KEY_HIGH);
    if (next === values[which]) return;
    set(which === 'lower' ? next : values.lower, which === 'upper' ? next : values.upper);
    onChange(which, next);
  }

  /** Pointer position in drawing units. */
  const point = (event: MouseEvent): { x: number; y: number } => {
    const box = svg.getBoundingClientRect();
    const scale = box.width ? WIDTH / box.width : 1;
    return { x: (event.clientX - box.left) * scale, y: (event.clientY - box.top) * scale };
  };

  let drag: { which: SplitHandle; offset: number; pointer: number } | null = null;
  let gestures = 0;

  svg.addEventListener('pointerdown', event => {
    if (disabled || event.button !== 0) return;
    const { x, y } = point(event);
    const grabbed = (event.target as Element).closest('.split-handle')?.getAttribute('data-handle') as SplitHandle | undefined;
    // Presses on the keys are left alone, so a touch there scrolls the keyboard.
    if (!grabbed && y < KEYS_BOTTOM) return;
    const middle = (laneCentre(values.lower) + laneCentre(values.upper)) / 2;
    const which = grabbed ?? (x < middle ? 'lower' : 'upper');
    // Dragging a name tag keeps its distance from the pointer; a press on the rail jumps there.
    drag = { which, offset: grabbed ? x - laneCentre(values[which]) : 0, pointer: event.pointerId };
    gestures += 1;
    // Capture keeps the drag alive outside the drawing; it can refuse a pointer that has already gone.
    try { svg.setPointerCapture?.(event.pointerId); } catch { /* drag without capture */ }
    handles[which].node.focus?.();
    event.preventDefault();
    if (!grabbed) move(which, noteAt(x));
  });
  svg.addEventListener('pointermove', event => {
    if (disabled || !drag || event.pointerId !== drag.pointer) return;
    const view = element.getBoundingClientRect();
    if (view.width && event.clientX > view.right - SEMITONE) element.scrollLeft += SEMITONE;
    else if (view.width && event.clientX < view.left + SEMITONE) element.scrollLeft -= SEMITONE;
    move(drag.which, noteAt(point(event).x - drag.offset));
  });
  const release = (): void => { drag = null; };
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) svg.addEventListener(type, release);

  const STEPS: Readonly<Record<string, number>> = {
    ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1, PageDown: -12, PageUp: 12, Home: -88, End: 88,
  };
  for (const which of ['lower', 'upper'] as const) {
    handles[which].node.addEventListener('keydown', event => {
      const { key } = event as KeyboardEvent;
      const step = STEPS[key];
      if (disabled || step === undefined) return;
      event.preventDefault();
      move(which, values[which] + step);
      handles[which].node.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    });
  }

  set(KEY_LOW, KEY_HIGH);

  return {
    element,
    set,
    gesture: () => drag ? gestures : undefined,
    setDisabled(next) {
      disabled = next;
      if (next) release();
      svg.setAttribute('data-disabled', String(next));
      for (const which of ['lower', 'upper'] as const) {
        handles[which].node.setAttribute('aria-disabled', String(next));
        handles[which].node.setAttribute('tabindex', next ? '-1' : '0');
      }
    },
  };
}
