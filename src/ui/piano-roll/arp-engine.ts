// Illustrative arpeggiator for the preview (rules: docs/editing-capabilities.md §5.5).
// Pure. Seeded, so the same settings always draw the same picture.

export interface RollNote {
  readonly pitch: number;
  readonly time: number;
  /** Stored 4-bit velocity level (0–15). Absent in the read-only preview. */
  readonly velocity?: number;
}

// The unit stores one of 16 velocity levels per note (docs/memory-layout.md §2.4.24).
// The roll shows them as MIDI 1–127, with the same mapping as the MIDI import and export.
export const clampMidiVelocity = (value: number): number => Math.min(127, Math.max(1, Math.round(value)));
export const levelToMidi = (level: number): number => Math.max(1, Math.round((level / 15) * 127));
export const midiToLevel = (midi: number): number => Math.round((clampMidiVelocity(midi) / 127) * 15);

export interface ArpSettings {
  readonly order: number; // P23
  readonly glissando: number; // P24
  readonly shift: number; // P25
  readonly limit: number; // P29
  readonly option: number; // P30
}

function seeded(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return state / 2147483648;
  };
}

function cycle(notes: readonly number[], order: number, random: () => number): number[] {
  const up = [...notes].sort((a, b) => a - b);
  const n = up.length;
  switch (order) {
    case 1: return up;
    case 2: return up.reverse();
    case 3: return [...up, ...up.slice(1, -1).reverse()];
    case 4: return [...up, ...[...up].reverse()];
    case 5: return up.map(() => up[Math.floor(random() * n)]);
    case 6: {
      const bag = [...up];
      return up.map(() => bag.splice(Math.floor(random() * bag.length), 1)[0]);
    }
    case 7: {
      let index = 0;
      return up.map(() => {
        const note = up[index];
        index = (index + (random() < 0.5 ? n - 1 : 1)) % n;
        return note;
      });
    }
    default: return [...notes];
  }
}

/** Returns the transpose for each successive cycle; returns null when the arpeggio stops. */
function shifter(shift: number, limit: number, option: number): () => number | null {
  let offset = 0;
  let direction = Math.sign(shift);
  let first = true;
  const size = Math.abs(shift);
  const bipolar = option === 4 || option === 7;
  const low = bipolar || shift < 0 ? -limit : 0;
  const high = bipolar || shift > 0 ? limit : 0;
  return () => {
    if (first) { first = false; return 0; }
    if (!size) return 0;
    const next = offset + direction * size;
    if (next >= -limit && next <= limit && (option === 1 || option === 2 || option === 5 || (next >= low && next <= high))) {
      return offset = next;
    }
    if (option === 1) return null;
    if (option === 2) return offset = 0;
    if (option === 5) return offset = Math.sign(shift) * (Math.abs(next) - limit);
    const bound = direction > 0 ? high : low;
    direction = -direction;
    offset = option >= 6 ? bound - (next - bound) : offset + direction * size;
    return offset = Math.max(low, Math.min(high, offset));
  };
}

/**
 * Expand latched notes (in the order played) into one note per time step.
 * Notes outside 21–108 are left out but still take a step, as on the unit.
 */
export function arpeggiate(played: readonly number[], settings: ArpSettings, steps = 64): RollNote[] {
  if (!played.length) return [];
  const random = seeded(1);
  const nextShift = shifter(settings.shift, settings.limit, settings.option);
  const out: RollNote[] = [];
  let time = 0;
  const emit = (pitch: number): void => {
    if (time < steps && pitch >= 21 && pitch <= 108) out.push({ pitch, time });
    time++;
  };
  while (time < steps) {
    const shift = nextShift();
    if (shift === null) break;
    const notes = cycle(played, settings.order, random).map(n => n + shift);
    notes.forEach((note, i) => {
      emit(note);
      const following = notes[i + 1];
      if (settings.glissando && following !== undefined) {
        const step = Math.sign(following - note);
        for (let p = note + step; p !== following && time < steps; p += step) emit(p);
      }
    });
  }
  return out;
}
