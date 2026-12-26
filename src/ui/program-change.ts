// Session-only Program Change sender (plan R27).
//
// Sends a two-byte general-MIDI Program Change (status `C0H + channel − 1`,
// data `program − 1`) into the MIDIBoard's *MIDI IN* — the same door a
// sequencer uses (docs/editing-capabilities.md §5.7):
//
//   - a channel that matches the unit's receive Program Change setting
//     (Master Parameter 1: that channel, or 99 = all channels) can be read
//     as a Setup change;
//   - otherwise the message reaches instruments downstream of the board
//     only through MIDI MERGE.
//
// The docs do not settle whether a Program Change on the mapped channel is
// *also* forwarded with the merge; confirming that is a hardware check.
//
// Transport: the send rides the capture controller's session recorder
// (`CaptureController.sendProgramChange`), so it appears in the recorded
// `.log` — the traffic that may explain a hardware result. It is allowed
// only while the transport is `ready` and the app is not busy with a
// connect, read, write, or restore. The board answers nothing on the wire
// for a PC, and the receiving reassembler drops non-SysEx input bytes, so a
// PC can only be *sent*, never observed back.
//
// Semantics: session-only. The tool never persists anything (no localStorage
// — not even the last channel/program) and never writes device memory.

import type { MidiTransportState } from '../transport';
import { TransportStateError } from '../transport';

/** General-MIDI Program Change status base (`C0H` = channel 1). */
export const PROGRAM_CHANGE_STATUS = 0xc0;

/** Panel channel numbers: 1–16 (docs/editing-capabilities.md §3.8). */
export const MIDI_CHANNEL_MIN = 1;
export const MIDI_CHANNEL_MAX = 16;

/** Panel program numbers: 1–128 as entered (the wire value is number − 1). */
export const PROGRAM_NUMBER_MIN = 1;
export const PROGRAM_NUMBER_MAX = 128;

/**
 * The two-byte Program Change message for a panel channel and program
 * number: status `C0H + (channel − 1)`, data `program − 1`
 * (channel 3, program 42 → `C2 29`).
 * @throws {RangeError} on a non-integer value or a value outside
 *   `MIDI_CHANNEL_MIN`–`MIDI_CHANNEL_MAX` / `PROGRAM_NUMBER_MIN`–`PROGRAM_NUMBER_MAX`.
 */
export function buildProgramChangeMessage(channel: number, program: number): Uint8Array {
  if (!Number.isInteger(channel) || channel < MIDI_CHANNEL_MIN || channel > MIDI_CHANNEL_MAX) {
    throw new RangeError(`MIDI channel must be an integer ${MIDI_CHANNEL_MIN}–${MIDI_CHANNEL_MAX}, got ${channel}`);
  }
  if (!Number.isInteger(program) || program < PROGRAM_NUMBER_MIN || program > PROGRAM_NUMBER_MAX) {
    throw new RangeError(`Program number must be an integer ${PROGRAM_NUMBER_MIN}–${PROGRAM_NUMBER_MAX}, got ${program}`);
  }
  return new Uint8Array([PROGRAM_CHANGE_STATUS + channel - 1, program - 1]);
}

function hexByte(value: number): string {
  return value.toString(16).toUpperCase().padStart(2, '0');
}

/**
 * Human-readable description of a Program Change, with the exact wire bytes,
 * e.g. `channel 3, program 42 (C2 29)`. Takes the same panel values as
 * {@link buildProgramChangeMessage} (which validates them).
 */
export function programChangeDescription(channel: number, program: number): string {
  const [status, data] = buildProgramChangeMessage(channel, program);
  return `channel ${channel}, program ${program} (${hexByte(status)} ${hexByte(data)})`;
}

/**
 * Whether a Program Change can be sent in the given transport state. Only
 * `ready`: the probe must have confirmed the port is a MIDIBoard. (`probing`
 * no longer qualifies, so a send can never go to a port that has not yet
 * been confirmed; the app's busy lock, checked separately, is what keeps
 * sends off during operations.)
 */
export function isSendableTransportState(state: MidiTransportState): boolean {
  return state === 'ready';
}

/**
 * The narrow surface the panel needs from the capture controller: enough to
 * gate and perform a send, plus a change subscription. The panel depends on
 * this interface rather than the whole controller, so it stays decoupled
 * from the diagnostics module and is trivially testable with a double.
 */
export interface ProgramChangeSender {
  /** The transport state; sending requires `ready`. */
  readonly state: MidiTransportState;
  /** `true` while the app has an operation in flight (connect, read, write, or restore). */
  readonly busy: boolean;
  /** Queue the message to the unit. @throws {TransportStateError} when `busy` or not `ready`. */
  send(message: Uint8Array): void;
  /** Subscribe to state or busy changes; returns the unsubscribe. */
  onChange(callback: () => void): () => void;
}

export interface ProgramChangePanelOptions {
  /** Initial channel, 1–16 (default 1). */
  channel?: number;
  /** Initial program number, 1–128 (default 1). */
  program?: number;
}

/**
 * The shell-level Program Change tool: channel + program pickers, a Send
 * button, and a status line. Bound to a {@link ProgramChangeSender} (the
 * capture controller, adapted in `main.ts`), it enables itself only while
 * the unit is `ready` and the app is not busy, and its sends ride the
 * session recorder. Nothing here touches storage or device memory.
 */
export function createProgramChangePanel(
  sender: ProgramChangeSender,
  options: ProgramChangePanelOptions = {},
): HTMLElement {
  const section = document.createElement('section');
  section.id = 'program-change';
  section.insertAdjacentHTML(
    'afterbegin',
    '<h2>Program Change</h2>' +
    `<p>Sends a Program Change to the MIDIBoard’s MIDI IN. With MIDI MERGE on, it is passed to MIDI OUT. ` +
    `If the channel matches the unit’s receive Program Change setting (MP1), it can change the unit’s Setup. ` +
    `The app saves nothing.</p>`,
  );

  const channelSelect = document.createElement('select');
  channelSelect.setAttribute('aria-label', 'MIDI channel');
  const channelOptions = Array.from(
    { length: MIDI_CHANNEL_MAX - MIDI_CHANNEL_MIN + 1 },
    (_, index) => MIDI_CHANNEL_MIN + index,
  );
  channelSelect.replaceChildren(
    ...channelOptions.map((channel) => {
      const node = document.createElement('option');
      node.value = String(channel);
      node.textContent = String(channel);
      return node;
    }),
  );
  if (options.channel !== undefined) channelSelect.value = String(options.channel);

  const programInput = document.createElement('input');
  programInput.type = 'number';
  programInput.min = String(PROGRAM_NUMBER_MIN);
  programInput.max = String(PROGRAM_NUMBER_MAX);
  programInput.step = '1';
  programInput.setAttribute('aria-label', 'Program number');
  programInput.value = String(options.program ?? PROGRAM_NUMBER_MIN);

  const sendButton = document.createElement('button');
  sendButton.textContent = 'Send Program Change';
  const status = document.createElement('p');
  status.setAttribute('role', 'status');
  status.id = 'program-change-status';

  const disconnectedText = 'Connect a unit to send Program Changes.';
  const busyText =
    'The app is busy — Program Change sending is locked until the current operation finishes.';
  const invalidProgramText = `Program number must be an integer ${PROGRAM_NUMBER_MIN}–${PROGRAM_NUMBER_MAX}.`;

  const render = (): void => {
    const program = Number(programInput.value);
    const programValid =
      Number.isInteger(program) &&
      program >= PROGRAM_NUMBER_MIN &&
      program <= PROGRAM_NUMBER_MAX;
    const sendable = isSendableTransportState(sender.state) && !sender.busy;
    channelSelect.disabled = !sendable;
    programInput.disabled = !sendable;
    sendButton.disabled = !sendable || !programValid;
    if (!sendable) delete status.dataset.note;
    status.textContent = sender.busy
      ? busyText
      : !isSendableTransportState(sender.state)
        ? disconnectedText
        : !programValid
          ? invalidProgramText
          : status.dataset.note ?? '';
  };

  channelSelect.addEventListener('change', () => {
    delete status.dataset.note;
    render();
  });
  programInput.addEventListener('input', () => {
    delete status.dataset.note;
    render();
  });
  sendButton.addEventListener('click', () => {
    const channel = Number(channelSelect.value);
    const program = Number(programInput.value);
    let message: Uint8Array;
    try {
      message = buildProgramChangeMessage(channel, program);
    } catch (error) {
      status.textContent = error instanceof RangeError ? invalidProgramText : 'Invalid channel or program.';
      return;
    }
    delete status.dataset.note;
    try {
      sender.send(message);
    } catch (error) {
      status.textContent =
        error instanceof TransportStateError
          ? 'The unit is not available to receive the Program Change — reconnect, or wait for the current operation to finish.'
          : 'Could not send the Program Change.';
      return;
    }
    status.dataset.note = `Sent ${programChangeDescription(channel, program)} to the unit.`;
    render();
  });

  sender.onChange(render);

  section.append(
    channelSelect,
    programInput,
    sendButton,
    status,
  );
  render();
  return section;
}
