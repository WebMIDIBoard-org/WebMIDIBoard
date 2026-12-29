// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { startApp } from '../src/ui/app';
import { createDemoImage } from '../src/ui/demo-memory';
import { CaptureController, MockBoardTransport } from '../src/ui/diagnostics/capture';

describe('application shell', () => {
  it('stages, writes, undoes and redoes from the top bar', async () => {
    const html = readFileSync('index.html', 'utf8');
    document.body.innerHTML = html.slice(html.indexOf('<body id="app">') + 15, html.indexOf('<script'));
    const transport = new MockBoardTransport({ allowWrites: true, region: createDemoImage() });
    const controller = new CaptureController(transport, { isMock: true });
    startApp(document.body, transport, controller, true);
    await controller.connect();
    await controller.readAll();
    const byId = <T extends HTMLElement>(id: string): T => document.querySelector<T>(`#${id}`)!;
    expect(byId('connection-status').textContent).toContain('SysEx ID: 16');
    expect(byId<HTMLButtonElement>('undo').disabled).toBe(true);

    byId('write-immediately').click();
    expect(byId('write-immediately').getAttribute('aria-checked')).toBe('false');
    const master = controller.snapshot.raw!;
    const setups = Array.from({ length: 3 }, (_, i) => ({ number: i + 1, setups: Array<number>(10).fill(i + 1) }));
    expect(await controller.saveBinBanks(setups)).toBe(true);
    expect(byId<HTMLButtonElement>('write-changes').disabled).toBe(false);
    expect(byId('edit-status').textContent).toContain('staged');
    byId('write-changes').click();
    await vi.waitFor(() => expect(controller.snapshot.hasPendingChanges).toBe(false));
    byId('write-immediately').click();

    byId('undo').click();
    await vi.waitFor(() => expect(controller.snapshot.raw).toEqual(master));
    expect(byId<HTMLButtonElement>('redo').disabled).toBe(false);
    byId('redo').click();
    await vi.waitFor(() => expect(controller.snapshot.raw).not.toEqual(master));
    controller.close();
  }, 30000);
});
