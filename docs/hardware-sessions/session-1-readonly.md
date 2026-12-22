# Read-only hardware check

Use this check for the browser, interface and unit connection. Layout and
encoding checks run offline. See [hardware validation](../hardware-validation.md).

1. Note the unit software version and app commit. Connect MIDI OUT to MIDI IN
   in both directions and leave Memory Protect ON.
2. Open the [deployed capture page](https://webmidiboard-org.github.io/WebMIDIBoard/),
   select the ports and connect. Confirm the unit ID appears.
3. Select **Read all** once. Confirm the read completes with the expected
   8192-byte image and no checksum error. Save a `.bin` privately if a backup
   is needed. Do not change panel values for this check.
4. Record pass or fail and the version information in a short report. On a
   failure, stop and note the error. Use **Read ×3** only to investigate
   inconsistent reads after checking the connection.

No parameter-by-parameter captures or panel inventory are required. A targeted
capture is useful only for a specific unresolved discrepancy. Keep raw data
private and restore any deliberate panel change afterward.
