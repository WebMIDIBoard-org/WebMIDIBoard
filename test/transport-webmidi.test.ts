import { describe, expect, it } from 'vitest';
import { WebMidiTransport } from '../src/transport/webmidi';
import type { WebMidiEnvironment } from '../src/transport/webmidi';
import { TransportStateError } from '../src/transport/interface';
import type { MidiTransportState } from '../src/transport/interface';

// WebMidiTransport (plan step 26): access and permission states.
//
// The repo runs Vitest in a bare Node environment — no DOM, no WebMIDI — so
// every test injects a hand-rolled `WebMidiEnvironment` fake. The transport
// only touches `navigator.requestMIDIAccess`, `access.sysexEnabled`, and
// `access.onstatechange`, so a plain object cast to `MIDIAccess` suffices.

/** A fake `MIDIAccess`: just enough surface for the transport (and tests). */
function fakeAccess(options: { sysexEnabled?: boolean } = {}): MIDIAccess {
  let onstatechange: ((ev: MIDIConnectionEvent) => any) | null = null;
  const access = {
    inputs: new Map<string, MIDIInput>(),
    outputs: new Map<string, MIDIOutput>(),
    sysexEnabled: options.sysexEnabled ?? true,
    get onstatechange() {
      return onstatechange;
    },
    set onstatechange(handler: ((ev: MIDIConnectionEvent) => any) | null) {
      onstatechange = handler;
    },
  } as unknown as MIDIAccess;
  return access;
}

function fakeEnvironment(
  requestMIDIAccess: ((options?: MIDIOptions) => Promise<MIDIAccess>) | undefined,
  isSecureContext = true,
): WebMidiEnvironment {
  return { navigator: requestMIDIAccess ? { requestMIDIAccess } : null, isSecureContext };
}

/** A `requestMIDIAccess` that records calls and settles per script. */
function fakeRequestMIDIAccess(
  settle: 'granted' | 'denied' | 'never',
  options: { sysexEnabled?: boolean } = {},
): { fn: (options?: MIDIOptions) => Promise<MIDIAccess>; calls: number } {
  let calls = 0;
  const fn: (options?: MIDIOptions) => Promise<MIDIAccess> = () => {
    calls++;
    if (settle === 'never') return new Promise<MIDIAccess>(() => {}); // hang
    const access = fakeAccess(options);
    return settle === 'granted' ? Promise.resolve(access) : Promise.reject(new Error('denied'));
  };
  return { fn, get calls() { return calls; } };
}

describe('constructor — environment states', () => {
  it('classifies a non-secure context as insecure without requesting', async () => {
    const { fn, calls } = fakeRequestMIDIAccess('granted');
    const t = new WebMidiTransport({ environment: fakeEnvironment(fn, false) });
    expect(t.state).toBe('insecure');
    await t.connect();
    expect(calls).toBe(0);
    expect(t.state).toBe('insecure');
  });

  it('classifies a secure host without requestMIDIAccess as unsupported', async () => {
    const t = new WebMidiTransport({ environment: fakeEnvironment(undefined) });
    expect(t.state).toBe('unsupported');
    await t.connect();
    expect(t.state).toBe('unsupported');
  });

  it('defaults to unsupported on a bare Node host (secure, no WebMIDI)', () => {
    const t = new WebMidiTransport();
    expect(t.state).toBe('unsupported');
  });

  it('starts idle on a secure host with requestMIDIAccess', () => {
    const { fn } = fakeRequestMIDIAccess('never');
    const t = new WebMidiTransport({ environment: fakeEnvironment(fn) });
    expect(t.state).toBe('idle');
  });
});

describe('connect()', () => {
  it('walks idle → requesting → denied when the browser denies', async () => {
    const request = fakeRequestMIDIAccess('denied');
    const t = new WebMidiTransport({ environment: fakeEnvironment(request.fn) });
    const seen: MidiTransportState[] = [];
    t.onState((s) => seen.push(s));
    const done = t.connect();
    expect(t.state).toBe('requesting');
    await done;
    expect(t.state).toBe('denied');
    expect(seen).toEqual(['requesting', 'denied']);
    expect(request.calls).toBe(1);
  });

  it('grants with sysex enabled and settles at awaiting-ports', async () => {
    const { fn } = fakeRequestMIDIAccess('granted', { sysexEnabled: true });
    const t = new WebMidiTransport({ environment: fakeEnvironment(fn) });
    await t.connect();
    expect(t.state).toBe('awaiting-ports');
  });

  it('treats a grant without sysex as denied', async () => {
    const { fn } = fakeRequestMIDIAccess('granted', { sysexEnabled: false });
    const t = new WebMidiTransport({ environment: fakeEnvironment(fn) });
    await t.connect();
    expect(t.state).toBe('denied');
  });

  it('requests once when connect() is called again while in flight', async () => {
    let calls = 0;
    const fn = (): Promise<MIDIAccess> => {
      calls++;
      return Promise.resolve(fakeAccess());
    };
    const t = new WebMidiTransport({ environment: fakeEnvironment(fn) });
    await Promise.all([t.connect(), t.connect()]);
    expect(calls).toBe(1);
    expect(t.state).toBe('awaiting-ports');
  });

  it('re-requests from denied (the user may have allowed the site)', async () => {
    let calls = 0;
    let release: (access: MIDIAccess) => void = () => {};
    const fn = (): Promise<MIDIAccess> => {
      calls++;
      if (calls === 1) return Promise.reject(new Error('denied'));
      return new Promise<MIDIAccess>((resolve) => (release = resolve));
    };
    const t = new WebMidiTransport({ environment: fakeEnvironment(fn) });
    await t.connect();
    expect(t.state).toBe('denied');
    const second = t.connect();
    expect(calls).toBe(2);
    release(fakeAccess());
    await second;
    expect(t.state).toBe('awaiting-ports');
  });

  it('throws when called on a closed transport', () => {
    const { fn } = fakeRequestMIDIAccess('never');
    const t = new WebMidiTransport({ environment: fakeEnvironment(fn) });
    t.close();
    expect(() => t.connect()).toThrow(TransportStateError);
  });
});

describe('close()', () => {
  it('moves to the terminal closed state, once', () => {
    const { fn } = fakeRequestMIDIAccess('never');
    const t = new WebMidiTransport({ environment: fakeEnvironment(fn) });
    const seen: MidiTransportState[] = [];
    t.onState((s) => seen.push(s));
    t.close();
    t.close();
    expect(t.state).toBe('closed');
    expect(seen).toEqual(['closed']);
  });

  it('does not resurrect if a request granted while closing', async () => {
    // The permission prompt is still open when close() runs; the grant
    // settles afterwards and must be ignored.
    let release: (access: MIDIAccess) => void = () => {};
    const fn = () => new Promise<MIDIAccess>((resolve) => (release = resolve));
    const t = new WebMidiTransport({ environment: fakeEnvironment(fn) });
    const pending = t.connect();
    t.close();
    release(fakeAccess());
    await pending;
    expect(t.state).toBe('closed');
  });
});

describe('send()', () => {
  it('refuses every non-ready state with a TransportStateError', () => {
    const { fn } = fakeRequestMIDIAccess('never');
    const t = new WebMidiTransport({ environment: fakeEnvironment(fn) });
    const byte = new Uint8Array([0xf0, 0x07, 0x32, 0x4d, 0x7f, 0xf7]);
    expect(() => t.send(byte)).toThrow(TransportStateError);
    expect(() => t.send(byte)).toThrow('cannot send while "idle"');
  });
});

describe('subscribers', () => {
  it('onState unsubscribes', () => {
    const { fn } = fakeRequestMIDIAccess('never');
    const t = new WebMidiTransport({ environment: fakeEnvironment(fn) });
    const seen: MidiTransportState[] = [];
    const off = t.onState((s) => seen.push(s));
    off();
    t.close();
    expect(seen).toHaveLength(0);
  });

  it('onMessage returns an unsubscribe; a closed transport emits nothing', async () => {
    const { fn } = fakeRequestMIDIAccess('never');
    const t = new WebMidiTransport({ environment: fakeEnvironment(fn) });
    const received: Uint8Array[] = [];
    const off = t.onMessage((m) => received.push(m));
    off();
    t.close();
    await Promise.resolve();
    expect(received).toHaveLength(0);
  });
});
