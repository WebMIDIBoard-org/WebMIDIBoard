# Hardware sessions

Runbooks for sessions against a real MIDIBOARD. A session is one sitting with
the capture page: connect, read, change a few front-panel values, read again,
and keep the files.

- [`log-format.md`](log-format.md) — the JSON Lines format of a recorded
  session (the `.log` files).
- [`session-1-readonly.md`](session-1-readonly.md) — session 1: the baseline
  read plus the parameter capture list.
- `reports/` — one report per session, written as sessions run.

## Roles

- **Agents** write the tools and the runbooks in this directory. An agent has
  no hardware and must never touch a unit.
- **The maintainer** owns the unit: runs each session exactly as its runbook
  says, and commits the capture files and the session report.

## Safety rules (every session)

1. **Back up first.** Use the capture page to download the unit's current
   state and save the files under `backups/`. That folder is gitignored — it
   holds the unit's personal data and is never committed, shared, or quoted in
   a report.
2. **Read-only sessions run with the unit's protect switch on.** The capture
   page never sends a write, and the protect switch is the extra gate between
   the unit and anything that could write to it.
3. **Stop on any unexpected reply.** An error, a protection warning, a read
   that fails or never finishes: stop the session, leave the unit alone, and
   record the raw exchange in the session report. Do not retry blindly.

## Where files live

| Location | Contents | Committed? |
| --- | --- | --- |
| `test/fixtures/hw/` | capture files (`.bin` / `.syx` / `.log`), one set per capture | maintainer's discretion — they contain the unit's *current* data; commit only what you are willing to share |
| `backups/` | full backups of the unit, taken before each session | never (gitignored) |
| `docs/hardware-sessions/reports/` | one report per session: software version, what was captured, anything unexpected | yes |

## Where sessions run

All sessions run on the deployed site: <https://webmidiboard-org.github.io/WebMIDIBoard/>.

The capture page (the site's main page) is strictly read-only: it can only
read from the unit. WebMIDI SysEx does not work from `localhost` or `file://`,
so no local copy of the app can be used for a hardware session. The deployed
site tracks the current `main` — start a session only when you know what
`main` contains.
