import { describe, expect, it } from 'vitest';
import { WebMidiTransport } from '../src/transport/webmidi';
import type { WebMidiEnvironment } from '../src/transport/webmidi';
import { TransportStateError } from '../src/transport/interface';
import type { MidiTransportState } from '../src/transport/interface';
import { buildRead } from '../src/sysex';
import type { PortMemory, PortSelection } from '../src/transport/port-memory';

// WebMidiTransport (plan step 26): access, permission states, and port
// selection.
//
// The repo runs Vitest in a bare Node environment — no DOM, no WebMIDI — so
// every test injects a hand-rolled `WebMidiEnvironment` fake (and a
// `PortMemory` fake, since Node's `localStorage` is inert without a backing
// file). The transport only touches `navigator.requestMIDIAccess`,
// `access.sysexEnabled`, the port maps, and `access.onstatechange`, so plain
// objects cast to `MIDIAccess`/`MIDIInput`/`MIDIOutput` suffice.

interface FakeAccessOptions {
  sysexEnabled?: boolean;
  inputs?: Array<MIDIInput | MIDIOutput>;
  outputs?: Array<MIDIInput | MIDIOutput>;
}

/** A fake `MIDIAccess`: just enough surface for the transport (and tests). */
function fakeAccess(options: FakeAccessOptions = {}): MIDIAccess {
  let onstatechange: ((ev: MIDIConnectionEvent) => any) | null = null;
  const access = {
    inputs: new Map<string, MIDIInput>(
      (options.inputs ?? []).map((p) => [p.id, p as MIDIInput]),
    ),
    outputs: new Map<string, MIDIOutput>(
      (options.outputs ?? []).map((p) => [p.id, p as MIDIOutput]),
    ),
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
  options: FakeAccessOptions = {},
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

/**
 * A fake WebMIDI port: the connection flips on open/close, `send` is
 * recorded, and `fireMessage` plays a `midimessage` event back into the
 * attached handler. (No `this` in the methods — the literal is cast.)
 */
function fakePort(
  id: string,
  overrides: {
    name?: string | null;
    manufacturer?: string | null;
    connection?: MIDIPortConnectionState;
  } = {},
): {
  port: MIDIInput | MIDIOutput;
  sent: number[][];
  opened: boolean;
  fireMessage(data: Uint8Array | null): void;
  firePortStateChange(): void;
  setConnection(state: MIDIPortConnectionState): void;
} {
  let connection = overrides.connection ?? 'open';
  let onmidimessage: ((ev: MIDIMessageEvent) => any) | null = null;
  let onstatechange: ((ev: MIDIConnectionEvent) => any) | null = null;
  const sent: number[][] = [];
  let opened = false;
  const base = {
    id,
    name: overrides.name ?? 'Kurzweil MIDIBoard',
    manufacturer: overrides.manufacturer ?? 'Kurzweil',
    get connection(): MIDIPortConnectionState {
      return connection;
    },
    open() {
      opened = true;
      connection = 'open';
      return Promise.resolve(base);
    },
    close() {
      connection = 'closed';
      return Promise.resolve(base);
    },
    get onmidimessage() {
      return onmidimessage;
    },
    set onmidimessage(handler: ((ev: MIDIMessageEvent) => any) | null) {
      onmidimessage = handler;
    },
    get onstatechange() {
      return onstatechange;
    },
    set onstatechange(handler: ((ev: MIDIConnectionEvent) => any) | null) {
      onstatechange = handler;
    },
    send(data: Iterable<number>) {
      sent.push(Array.from(data));
    },
  };
  const port = base as unknown as MIDIInput | MIDIOutput;
  return {
    port,
    sent,
    get opened() {
      return opened;
    },
    fireMessage(data: Uint8Array | null) {
      onmidimessage?.({ data } as unknown as MIDIMessageEvent);
    },
    firePortStateChange() {
      onstatechange?.({ port } as unknown as MIDIConnectionEvent);
    },
    setConnection(state: MIDIPortConnectionState) {
      connection = state;
    },
  };
}

/** An in-memory `PortMemory` that records every save. */
function fakePortMemory(initial: PortSelection | null = null) {
  let stored: PortSelection | null = initial;
  const saves: PortSelection[] = [];
  return {
    saves,
    load: () => stored,
    save: (selection: PortSelection) => {
      stored = { inputId: selection.inputId, outputId: selection.outputId };
      saves.push({ inputId: stored.inputId, outputId: stored.outputId });
    },
  } as PortMemory & { saves: PortSelection[] };
}

/** A `PortMemory` whose storage keeps throwing (a blocked store). */
const throwingPortMemory: PortMemory = {
  load: () => {
    throw new Error('storage blocked');
  },
  save: () => {
    throw new Error('storage blocked');
  },
};

describe('port listing', () => {
  it('lists input and output ports unfiltered after a grant', async () => {
    const a = fakePort('in-1', { name: 'MIDIBoard', manufacturer: 'Kurzweil' });
    const b = fakePort('in-9', {
      name: 'Synth X',
      manufacturer: 'OtherCo',
      connection: 'pending',
    });
    const c = fakePort('out-1');
    const { fn } = fakeRequestMIDIAccess('granted', {
      inputs: [a.port, b.port],
      outputs: [c.port],
    });
    const t = new WebMidiTransport({ environment: fakeEnvironment(fn) });
    await t.connect();
    expect(t.listInputPorts()).toEqual([
      { id: 'in-1', name: 'MIDIBoard', manufacturer: 'Kurzweil', connection: 'open' },
      { id: 'in-9', name: 'Synth X', manufacturer: 'OtherCo', connection: 'pending' },
    ]);
    expect(t.listOutputPorts()).toEqual([
      { id: 'out-1', name: 'Kurzweil MIDIBoard', manufacturer: 'Kurzweil', connection: 'open' },
    ]);
  });

  it('lists nothing before access is granted', () => {
    const { fn } = fakeRequestMIDIAccess('never');
    const t = new WebMidiTransport({ environment: fakeEnvironment(fn) });
    expect(t.listInputPorts()).toEqual([]);
    expect(t.listOutputPorts()).toEqual([]);
  });
});

describe('port selection', () => {
  it('selects by id and reflects the choice in the selection getters', async () => {
    const a = fakePort('in-1');
    const b = fakePort('out-1');
    const { fn } = fakeRequestMIDIAccess('granted', { inputs: [a.port], outputs: [b.port] });
    const t = new WebMidiTransport({
      environment: fakeEnvironment(fn),
      portMemory: fakePortMemory(),
    });
    await t.connect();
    expect(t.selectedInputId).toBeNull();
    expect(t.selectedOutputId).toBeNull();
    t.selectInput('in-1');
    t.selectOutput('out-1');
    expect(t.selectedInputId).toBe('in-1');
    expect(t.selectedOutputId).toBe('out-1');
    t.close();
  });

  it('settles ready once both selected ports are open, then accepts send()', async () => {
    const a = fakePort('in-1');
    const b = fakePort('out-1');
    const { fn } = fakeRequestMIDIAccess('granted', { inputs: [a.port], outputs: [b.port] });
    const t = new WebMidiTransport({
      environment: fakeEnvironment(fn),
      portMemory: fakePortMemory(),
    });
    const seen: MidiTransportState[] = [];
    t.onState((s) => seen.push(s));
    await t.connect();
    t.selectInput('in-1');
    expect(t.state).toBe('awaiting-ports');
    t.selectOutput('out-1');
    expect(seen).toEqual(['requesting', 'awaiting-ports', 'ready']);
    t.send([0xf0, 0x07, 0x32, 0x4d, 0x7f, 0xf7]);
    expect(b.sent).toEqual([[0xf0, 0x07, 0x32, 0x4d, 0x7f, 0xf7]]);
    t.close();
  });

  it('opens a pending port on selection and settles ready', async () => {
    const a = fakePort('in-1', { connection: 'pending' });
    const b = fakePort('out-1');
    const { fn } = fakeRequestMIDIAccess('granted', { inputs: [a.port], outputs: [b.port] });
    const t = new WebMidiTransport({
      environment: fakeEnvironment(fn),
      portMemory: fakePortMemory(),
    });
    await t.connect();
    t.selectInput('in-1');
    t.selectOutput('out-1');
    expect(a.opened).toBe(true);
    expect(t.state).toBe('ready');
    t.close();
  });

  it('throws for an unknown id', async () => {
    const a = fakePort('in-1');
    const { fn } = fakeRequestMIDIAccess('granted', { inputs: [a.port] });
    const t = new WebMidiTransport({
      environment: fakeEnvironment(fn),
      portMemory: fakePortMemory(),
    });
    await t.connect();
    expect(() => t.selectInput('nope')).toThrow(/no input port with id/);
    expect(() => t.selectOutput('nope')).toThrow(/no output port with id/);
    t.close();
  });

  it('refuses selection without a grant (TransportStateError)', async () => {
    const { fn } = fakeRequestMIDIAccess('never');
    const t = new WebMidiTransport({
      environment: fakeEnvironment(fn),
      portMemory: fakePortMemory(),
    });
    expect(() => t.selectInput('in-1')).toThrow(TransportStateError);
    const denied = new WebMidiTransport({
      environment: fakeEnvironment(fakeRequestMIDIAccess('denied').fn),
      portMemory: fakePortMemory(),
    });
    await denied.connect();
    expect(() => denied.selectInput('in-1')).toThrow(TransportStateError);
    t.close();
    denied.close();
  });

  it('replacing the input detaches the old stream and resets reassembly', async () => {
    const a = fakePort('in-1');
    const b = fakePort('in-2');
    const c = fakePort('out-1');
    const { fn } = fakeRequestMIDIAccess('granted', {
      inputs: [a.port, b.port],
      outputs: [c.port],
    });
    const t = new WebMidiTransport({
      environment: fakeEnvironment(fn),
      portMemory: fakePortMemory(),
    });
    await t.connect();
    t.selectInput('in-1');
    t.selectOutput('out-1');
    const received: Uint8Array[] = [];
    t.onMessage((m) => received.push(m));
    a.fireMessage(Uint8Array.from([0xf0, 0x07, 0x32, 0x4d]));
    expect(received).toHaveLength(0);
    t.selectInput('in-2');
    expect(t.state).toBe('ready');
    a.fireMessage(Uint8Array.from([0x7f, 0xf7])); // the old port is detached: a no-op
    expect(received).toHaveLength(0); // ... and the half-dump did not carry over
    b.fireMessage(Uint8Array.from([0xf0, 0x07, 0x32, 0x4d, 0x7f, 0xf7]));
    expect(received).toHaveLength(1);
    expect(received[0]).toEqual(new Uint8Array([0xf0, 0x07, 0x32, 0x4d, 0x7f, 0xf7]));
    t.close();
  });
});

describe('port persistence', () => {
  it('remembers the latest choice on every selection', async () => {
    const a = fakePort('in-1');
    const b = fakePort('out-1');
    const memory = fakePortMemory();
    const { fn } = fakeRequestMIDIAccess('granted', { inputs: [a.port], outputs: [b.port] });
    const t = new WebMidiTransport({ environment: fakeEnvironment(fn), portMemory: memory });
    await t.connect();
    t.selectInput('in-1');
    t.selectOutput('out-1');
    expect(memory.saves).toEqual([
      { inputId: 'in-1', outputId: null },
      { inputId: 'in-1', outputId: 'out-1' },
    ]);
    t.close();
  });

  it('re-applies a remembered choice on connect and settles ready', async () => {
    const a = fakePort('in-1');
    const b = fakePort('out-1');
    const memory = fakePortMemory({ inputId: 'in-1', outputId: 'out-1' });
    const { fn } = fakeRequestMIDIAccess('granted', { inputs: [a.port], outputs: [b.port] });
    const t = new WebMidiTransport({ environment: fakeEnvironment(fn), portMemory: memory });
    const seen: MidiTransportState[] = [];
    t.onState((s) => seen.push(s));
    await t.connect();
    expect(t.state).toBe('ready');
    expect(t.selectedInputId).toBe('in-1');
    expect(t.selectedOutputId).toBe('out-1');
    expect(seen).toEqual(['requesting', 'awaiting-ports', 'ready']);
    t.close();
  });

  it('skips remembered ports that are no longer present', async () => {
    const b = fakePort('out-1');
    const memory = fakePortMemory({ inputId: 'gone', outputId: 'out-1' });
    const { fn } = fakeRequestMIDIAccess('granted', { outputs: [b.port] });
    const t = new WebMidiTransport({ environment: fakeEnvironment(fn), portMemory: memory });
    await t.connect();
    expect(t.state).toBe('awaiting-ports');
    expect(t.selectedInputId).toBeNull();
    expect(t.selectedOutputId).toBe('out-1');
    t.close();
  });

  it('keeps working when the memory keeps throwing', async () => {
    const a = fakePort('in-1');
    const b = fakePort('out-1');
    const { fn } = fakeRequestMIDIAccess('granted', { inputs: [a.port], outputs: [b.port] });
    const t = new WebMidiTransport({
      environment: fakeEnvironment(fn),
      portMemory: throwingPortMemory,
    });
    await t.connect();
    expect(t.state).toBe('awaiting-ports');
    expect(() => {
      t.selectInput('in-1');
      t.selectOutput('out-1');
    }).not.toThrow();
    expect(t.state).toBe('ready');
    t.close();
  });
});

describe('incoming reassembly', () => {
  it('reassembles a split SysEx from separate midimessage events', async () => {
    const a = fakePort('in-1');
    const b = fakePort('out-1');
    const { fn } = fakeRequestMIDIAccess('granted', { inputs: [a.port], outputs: [b.port] });
    const t = new WebMidiTransport({
      environment: fakeEnvironment(fn),
      portMemory: fakePortMemory(),
    });
    await t.connect();
    t.selectInput('in-1');
    t.selectOutput('out-1');
    const message = buildRead(0x201f, 1, 0x00);
    const received: Uint8Array[] = [];
    t.onMessage((m) => received.push(m));
    a.fireMessage(message.slice(0, 5));
    expect(received).toHaveLength(0);
    a.fireMessage(message.slice(5));
    expect(received).toHaveLength(1);
    expect(received[0]).toEqual(message);
    t.close();
  });

  it('ignores events with null data', async () => {
    const a = fakePort('in-1');
    const b = fakePort('out-1');
    const { fn } = fakeRequestMIDIAccess('granted', { inputs: [a.port], outputs: [b.port] });
    const t = new WebMidiTransport({
      environment: fakeEnvironment(fn),
      portMemory: fakePortMemory(),
    });
    await t.connect();
    t.selectInput('in-1');
    const received: Uint8Array[] = [];
    t.onMessage((m) => received.push(m));
    expect(() => a.fireMessage(null)).not.toThrow();
    expect(received).toHaveLength(0);
    t.close();
  });
});
