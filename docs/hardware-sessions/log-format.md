# Hardware session log format

This describes the logs the app's `recordTransport` produces at runtime
(`src/transport/`). For capture and storage instructions, see the
[hardware capture guide](../hardware-validation.md). A session log is the complete wire-level record of a
conversation with a MIDIBoard: every complete raw message, in both
directions, in the order it happened.

## What a session is

- `out` — a message the app queued to the device via `MidiTransport.send()`:
  the raw bytes as sent, framing included.
- `in` — a *complete* SysEx message the device sent back, as reported by
  `MidiTransport.onMessage`: reassembled into `F0…F7` by the transport, so
  the log records the whole message once, however WebMIDI chunked it.

The session starts when recording starts (the moment `recordTransport` wraps
a transport). In a capture from the deployed site, the first entry is
normally the app's first send.

## Format

JSON Lines: one JSON object per line, one line per message, chronological:

```text
{"t":0,"dir":"out","hex":"F0 07 32 4D 06 02 00 00 00 00 00 00 01 F7"}
{"t":118,"dir":"in","hex":"F0 07 32 4D 05 02 00 00 00 00 00 00 01 01 02 F7"}
{"t":340,"dir":"out","hex":"F0 07 32 4D 05 02 00 00 00 00 00 00 01 01 02 F7"}
{"t":512,"dir":"in","hex":"F0 07 32 4D 7F F7"}
```

| Field | Type | Meaning |
| --- | --- | --- |
| `t` | non-negative integer | milliseconds since the session start |
| `dir` | `"out"` or `"in"` | the message's direction |
| `hex` | string | the complete message: space-separated two-digit **uppercase** hex bytes, framing included (`F0` … `F7`) |

The example above is a constructed session (board MP2 `$32`): read one byte
at `$2000` — the device answers a read as a Write-framed message with the
stored value `$12` — then write that same value back, which earns the
six-byte Ack. It is **not** a real capture. The address/count field is the
`$2000`/`1` byte pair expanded as eight 4-bit nibble bytes, high nibble
first (`02 00 00 00 00 00 00 01` — the device's wire format per
`memory-layout.md` §4.2.2), and a read's reply echoes those same eight
bytes before the data.

## Rules the parser enforces

`parseSessionLog` (`src/transport/`) accepts the shape above under these
rules; `formatSessionLog` emits exactly it:

- `t` is a non-negative integer — milliseconds, not seconds, not a float.
- `dir` is exactly `"out"` or `"in"`.
- `hex` is space-separated two-digit hex bytes, or the empty string (an empty
  message). Either letter case is accepted and normalized to uppercase.
- A line that is not a JSON object, or that fails the checks above, rejects
  the whole log with the offending line number (1-based).
- Blank lines — including the trailing newline after the last entry — are
  tolerated.
- Unknown fields are ignored (forward compatibility).

Round trip: `parseSessionLog(formatSessionLog(entries))` returns the same
entries, and `formatSessionLog` of a canonical log reproduces the text
byte-for-byte (keys in the order `t`, `dir`, `hex`; one trailing newline).

## Replaying a log

`ReplayTransport` (`src/transport/`, same step) plays the device side of a
log: send the log's next `out` entry byte-exact and it emits the `in`
entries that followed it. The exact matching, strict-mode, and timing
semantics are documented in the source; the log format is the only contract
between a recorded session and a replay.

## Safety

A session log contains *everything the device said* — when a full read is
captured, that includes the unit's entire setup memory. Treat logs as user
data: never share or paste one without the unit owner's consent (the same
rule as the hardware-safety section of `AGENTS.md`).
