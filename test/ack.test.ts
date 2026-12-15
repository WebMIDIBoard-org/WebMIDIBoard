import { describe, expect, it } from 'vitest';
import {
  EOX,
  MANUFACTURER_ID,
  MSG_BULK_DUMP,
  PRODUCT_ID,
  SOX,
} from '../src/sysex/dump';
import { MSG_WRITE } from '../src/sysex/write';
import {
  ACK_SIZE,
  ERROR_MEMORY_PROTECT,
  MSG_ACK,
  parseAck,
} from '../src/sysex/ack';

// Acknowledge (plan step 24) — the §4.1.4 hex example parses, every other
// frame is refused (there is no negative Ack, §4.1.5), and the documented
// error-reply facts are locked.

const ack32 = [SOX, 0x07, 0x32, PRODUCT_ID, MSG_ACK, EOX];

describe('parseAck', () => {
  it('parses the §4.1.4 example (F0 07 32 4D 7F F7)', () => {
    expect(parseAck(ack32)).toEqual({ mp2: 0x32 });
  });

  it('accepts the $00 wildcard MP2 (a device at $00 answers any unit)', () => {
    expect(parseAck([SOX, 0x07, 0x00, PRODUCT_ID, MSG_ACK, EOX])).toEqual({ mp2: 0 });
  });

  it('accepts the MP2 byte freely (the caller applies the match rule)', () => {
    expect(parseAck([SOX, 0x07, 0x7f, PRODUCT_ID, MSG_ACK, EOX])).toEqual({ mp2: 0x7f });
    // A > $7F ID would be a malformed frame, but the byte is returned as-is:
    // parseAck extracts, the reassembler decides.
    expect(parseAck([SOX, 0x07, 0x80, PRODUCT_ID, MSG_ACK, EOX])).toEqual({ mp2: 0x80 });
  });

  it('refuses a wrong length (a failed message is silence, not an error)', () => {
    expect(parseAck(ack32.slice(0, 5))).toBeNull(); // EOX never arrived
    expect(parseAck(ack32.concat(0x00))).toBeNull(); // payload would be unexpected
    expect(parseAck([])).toBeNull();
  });

  it('refuses a wrong message type (Read/Write/dump frames are not Acks)', () => {
    const read = [SOX, 0x07, 0x32, PRODUCT_ID, 0x06, EOX];
    const writeHdr = [SOX, 0x07, 0x32, PRODUCT_ID, MSG_WRITE];
    const dump = [SOX, 0x07, 0x32, PRODUCT_ID, MSG_BULK_DUMP, EOX];
    expect(parseAck(read)).toBeNull();
    expect(parseAck(writeHdr)).toBeNull();
    expect(parseAck(dump)).toBeNull();
  });

  it('refuses a non-MIDIBoard or non-SysEx header', () => {
    expect(parseAck([SOX, 0x08, 0x32, PRODUCT_ID, MSG_ACK, EOX])).toBeNull(); // wrong maker
    expect(parseAck([SOX, 0x07, 0x32, 0x4e, MSG_ACK, EOX])).toBeNull(); // wrong product
    expect(parseAck([0xf1, 0x07, 0x32, PRODUCT_ID, MSG_ACK, EOX])).toBeNull(); // no SOX
    expect(parseAck([SOX, 0x07, 0x32, PRODUCT_ID, MSG_ACK, 0xf8])).toBeNull(); // no EOX
  });
});

describe('documented error-reply facts (§4.1.5)', () => {
  it('exposes error 40 (Memory Protect) as the panel-display number', () => {
    // Panel display only — never on the wire; the real protection is
    // Ack + read-back, so the app names the state instead of parsing it.
    expect(ERROR_MEMORY_PROTECT).toBe(40);
  });

  it('locks the wire geometry of an Ack', () => {
    expect(MSG_ACK).toBe(0x7f);
    expect(ACK_SIZE).toBe(6);
  });
});
