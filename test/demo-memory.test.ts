import { it, expect } from 'vitest';
import { createDemoImage } from '../src/ui/demo-memory';
import { decodeDeviceMemory } from '../src/codec/memory';
it('builds a decodable demo image', () => { const m = decodeDeviceMemory(createDemoImage()); expect(m.setups[0].params.P23).toBe(3); expect(m.lists[0].kind).toBe('arp'); });
