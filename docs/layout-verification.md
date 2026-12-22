# Offline layout verification

The generated layout is checked with `npm run check:layout-data`. The synthetic
vectors in `test/layout-vectors.test.ts` check record boundaries, shared setup
bytes, instrument button arrays and packed arpeggiator velocities. Expected
locations come from §1.5–1.6 of [the layout](memory-layout.md) and the storage
declarations at firmware commit `2989d47`. The packing rules come from
`MB_XPCMSUBS.A:MVTOSU` and `MB_ARPPEG.A:ARCAPTR`.

## Limits and follow-up

| Observation | Evidence | Resolution |
| --- | --- | --- |
| Setup P3–P9 and P15–P19 have no stored fields | §2.4.26 marks them not stored | Keep them unavailable in the editor. No byte vector applies. |
| The clear flag and maximum velocity pair are prose-labelled rows | §2.4.12 and §2.4.24; `MB_STORAGE.A:IFXDVEL`, `MB_ARPPEG.A:ARCAPTR` | Test clear and set flags and both velocity nibbles directly. Preserve the rows as documentation. |
| Hardware behavior remains unconfirmed | Source-derived layout and synthetic images only | Record live read, scratch write and restore results during the hardware verification steps. Keep writes unverified until then. |
