import { describe, expect, it } from 'vitest';
import { siteStorageKey } from '../src/site-storage-key';

describe('siteStorageKey()', () => {
  it('keeps the existing key names on the production site', () => {
    expect(siteStorageKey('webmidiboard.write-gate.v1', '/WebMIDIBoard/'))
      .toBe('webmidiboard.write-gate.v1');
  });

  it('scopes keys by base path everywhere else', () => {
    expect(siteStorageKey('webmidiboard.write-gate.v1', '/WebMIDIBoard-dev/'))
      .toBe('webmidiboard.write-gate.v1@/WebMIDIBoard-dev/');
  });
});
