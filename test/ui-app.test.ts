// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { startApp } from '../src/ui/app';
import { createDemoImage } from '../src/ui/demo-memory';
import { CaptureController, MockBoardTransport } from '../src/ui/diagnostics/capture';
import type { CaptureTransport } from '../src/ui/diagnostics/capture';
import type { MidiTransportState } from '../src/transport';

describe('application shell', () => {
  const windowListeners: Array<[string, EventListenerOrEventListenerObject]> = [];
  const origAddEventListener = window.addEventListener.bind(window);

  beforeEach(() => {
    vi.spyOn(window, 'addEventListener').mockImplementation((type, listener, options) => {
      if (listener) windowListeners.push([type, listener]);
      origAddEventListener(type, listener, options);
    });
  });

  afterEach(() => {
    for (const [type, listener] of windowListeners.splice(0)) {
      window.removeEventListener(type, listener);
    }
    vi.restoreAllMocks();
  });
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

  it('renders Editor Pages and Tools sidebar sections, GitHub new-tab link, and 0-127 Unit IDs', () => {
    const html = readFileSync('index.html', 'utf8');
    document.body.innerHTML = html.slice(html.indexOf('<body id="app">') + 15, html.indexOf('<script'));
    const transport = new MockBoardTransport({ allowWrites: true, region: createDemoImage() });
    const controller = new CaptureController(transport, { isMock: true });
    startApp(document.body, transport, controller, true);

    const sections = [...document.querySelectorAll('.sidebar > section')];
    expect(sections.map((section) => section.querySelector('.nav-title')?.textContent)).toEqual([
      'Editor Pages',
      'Tools',
    ]);
    const editorRoutes = [...sections[0]!.querySelectorAll('.nav-link')].map((a) => a.getAttribute('data-route'));
    const toolRoutes = [...sections[1]!.querySelectorAll('.nav-link')].map((a) => a.getAttribute('data-route'));
    expect(editorRoutes).toEqual(['master', 'setups', 'instruments', 'lists']);
    expect(toolRoutes).toEqual(['import-export', 'diagnostics']);
    expect(sections[1]!.querySelector('[data-route="diagnostics"]')?.textContent).toBe('Diagnostic');

    const repoLink = document.querySelector<HTMLAnchorElement>('#repo-link')!;
    expect(repoLink.target).toBe('_blank');
    expect(repoLink.rel).toContain('noopener');
    expect(repoLink.rel).toContain('noreferrer');

    const unitSelect = document.querySelector<HTMLSelectElement>('#unit-id')!;
    expect(unitSelect.options).toHaveLength(129);
    expect(unitSelect.options[0]?.textContent).toBe('Any unit');
    expect(unitSelect.options[1]?.textContent).toBe('0');
    expect(unitSelect.options[128]?.textContent).toBe('127');

    const masterUnitId = document.querySelector<HTMLInputElement>('#master-MP2')!;
    expect(masterUnitId.min).toBe('0');
    expect(masterUnitId.max).toBe('127');

    controller.close();
  });

  it('redirects a former list-page bookmark to the matching list type', () => {
    const html = readFileSync('index.html', 'utf8');
    document.body.innerHTML = html.slice(html.indexOf('<body id="app">') + 15, html.indexOf('<script'));
    window.location.hash = '#/arp-lists';
    const transport = new MockBoardTransport({ allowWrites: true, region: createDemoImage() });
    const controller = new CaptureController(transport, { isMock: true });
    startApp(document.body, transport, controller, true);

    expect(window.location.hash).toBe('#/lists');
    expect(document.body.dataset.route).toBe('lists');
    expect(document.querySelector<HTMLInputElement>('input[value="arp"]')!.checked).toBe(true);
    window.location.hash = '#/';
    controller.close();
  });

  it('toggles Connect/Disconnect in the header and updates the Diagnostic page', async () => {
    const html = readFileSync('index.html', 'utf8');
    document.body.innerHTML = html.slice(html.indexOf('<body id="app">') + 15, html.indexOf('<script'));
    const transport = new MockBoardTransport({ allowWrites: true, region: createDemoImage() });
    const controller = new CaptureController(transport, { isMock: true });
    startApp(document.body, transport, controller, true);

    const connectBtn = document.querySelector<HTMLButtonElement>('#connect')!;
    const diagnosticPage = document.querySelector<HTMLElement>('section.diag-page')!;
    expect(connectBtn.textContent).toBe('Connect');
    expect(connectBtn.disabled).toBe(false);
    expect(diagnosticPage.querySelector('h1')?.textContent).toBe('Diagnostic');
    expect(diagnosticPage.querySelector('#diagnostics-capture-input')).toBeNull();
    expect(diagnosticPage.querySelector('#diagnostics-capture-output')).toBeNull();
    expect(diagnosticPage.querySelector('#diagnostics-capture-unit-id')).toBeNull();
    expect(diagnosticPage.dataset.connected).toBe('false');
    expect(diagnosticPage.textContent).toContain('Use Connect in the top bar');

    const prepareBtn = [...diagnosticPage.querySelectorAll('button')].find((b) => b.textContent === 'Prepare backup')!;
    expect(prepareBtn.disabled).toBe(true);

    connectBtn.click();
    await vi.waitFor(() => expect(controller.snapshot.transportState).toBe('ready'));
    expect(connectBtn.textContent).toBe('Disconnect');
    expect(connectBtn.disabled).toBe(false);
    expect(diagnosticPage.dataset.connected).toBe('true');
    expect(prepareBtn.disabled).toBe(false);

    connectBtn.click();
    expect(controller.snapshot.transportState).toBe('idle');
    expect(connectBtn.textContent).toBe('Connect');
    expect(connectBtn.disabled).toBe(false);
    expect(diagnosticPage.dataset.connected).toBe('false');
    expect(prepareBtn.disabled).toBe(true);

    // Reconnecting after disconnect works cleanly
    connectBtn.click();
    await vi.waitFor(() => expect(controller.snapshot.transportState).toBe('ready'));
    expect(connectBtn.textContent).toBe('Disconnect');

    controller.close();
  });

  it('creates and closes an offline image from the Connect split button', async () => {
    const html = readFileSync('index.html', 'utf8');
    document.body.innerHTML = html.slice(html.indexOf('<body id="app">') + 15, html.indexOf('<script'));
    const transport = new MockBoardTransport({ allowWrites: true, region: createDemoImage() });
    const controller = new CaptureController(transport, { isMock: true });
    startApp(document.body, transport, controller, true);

    const connect = document.querySelector<HTMLButtonElement>('#connect')!;
    const toggle = document.querySelector<HTMLButtonElement>('#connect-options-toggle')!;
    const menu = document.querySelector<HTMLElement>('#connect-options-menu')!;
    const create = document.querySelector<HTMLButtonElement>('#create-memory-image')!;
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    const status = document.querySelector<HTMLElement>('#connection-status')!;
    const statusText = status.querySelector<HTMLElement>('.status-text')!;
    const masterLink = document.querySelector<HTMLAnchorElement>('.nav-link[data-route="master"]')!;
    const masterUnitId = document.querySelector<HTMLInputElement>('#master-MP2')!;

    connect.click();
    await vi.waitFor(() => expect(controller.snapshot.transportState).toBe('ready'));
    await controller.readAll();
    masterUnitId.value = '25';
    masterUnitId.dispatchEvent(new Event('change'));
    expect(masterLink.dataset.dirty).toBe('true');
    toggle.focus();
    toggle.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
    expect(menu.hidden).toBe(false);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement).toBe(create);
    expect([...menu.querySelectorAll('[role="menuitem"]')].map(item => item.textContent))
      .toEqual(['Create new memory image']);

    create.click();
    expect(controller.snapshot.workspaceMode).toBe('offline');
    expect(controller.snapshot.workspaceName).toBe('new-memory');
    expect(controller.snapshot.transportState).toBe('ready');
    expect(controller.snapshot.canConnect).toBe(false);
    expect(connect.textContent).toBe('Disconnect');
    expect(statusText.textContent).toBe('Offline memory image');
    expect(status.dataset.state).toBe('offline');
    expect(masterLink.dataset.dirty).toBe('false');
    expect(menu.hidden).toBe(true);
    expect(document.activeElement).toBe(toggle);

    masterUnitId.value = '26';
    masterUnitId.dispatchEvent(new Event('change'));
    expect(masterLink.dataset.dirty).toBe('true');
    toggle.click();
    expect(menu.hidden).toBe(false);
    connect.click();
    expect(menu.hidden).toBe(true);
    expect(controller.snapshot.workspaceMode).toBe('device');
    expect(controller.snapshot.transportState).toBe('ready');
    expect(connect.textContent).toBe('Disconnect');
    expect(statusText.textContent).toContain('Connected (SysEx ID:');
    expect(status.dataset.state).toBe('ready');
    expect(masterLink.dataset.dirty).toBe('false');
    connect.click();
    expect(controller.snapshot.transportState).toBe('idle');
    expect(connect.textContent).toBe('Connect');
    expect(statusText.textContent).toBe('Not connected');
    expect(status.dataset.state).toBe('idle');

    const backupButtons = [...document.querySelectorAll<HTMLElement>('.io-page button')].map(button => button.textContent);
    expect(backupButtons).not.toContain('Create new memory image');
    expect(backupButtons).not.toContain('Close offline image');
    expect(confirm).toHaveBeenCalledTimes(2);
    controller.close();
  });

  it('reports starter-image creation errors in the edit status', () => {
    const html = readFileSync('index.html', 'utf8');
    document.body.innerHTML = html.slice(html.indexOf('<body id="app">') + 15, html.indexOf('<script'));
    const transport = new MockBoardTransport({ allowWrites: true, region: createDemoImage() });
    const controller = new CaptureController(transport, { isMock: true });
    startApp(document.body, transport, controller, true);

    vi.spyOn(window, 'confirm').mockReturnValue(true);
    vi.spyOn(controller, 'createNewEditorImage').mockImplementation(() => {
      throw new Error('Starter image could not be created.');
    });
    document.querySelector<HTMLButtonElement>('#connect-options-toggle')!.click();
    document.querySelector<HTMLButtonElement>('#create-memory-image')!.click();

    expect(document.querySelector<HTMLOutputElement>('#edit-status')!.textContent)
      .toBe('Starter image could not be created.');
    controller.close();
  });

  it('guards hash navigation when a page has unsaved drafts', async () => {
    window.history.replaceState(null, '', '#/');
    const html = readFileSync('index.html', 'utf8');
    document.body.innerHTML = html.slice(html.indexOf('<body id="app">') + 15, html.indexOf('<script'));
    const transport = new MockBoardTransport({ allowWrites: true, region: createDemoImage() });
    const controller = new CaptureController(transport, { isMock: true });
    startApp(document.body, transport, controller, true);
    await controller.connect();
    await controller.readAll();

    const masterLink = document.querySelector<HTMLAnchorElement>('.nav-link[data-route="master"]')!;
    const masterPage = document.querySelector<HTMLElement>('#workspace > section')!;
    const setupsPage = document.querySelectorAll<HTMLElement>('#workspace > section')[1]!;
    const unitIdInput = document.querySelector<HTMLInputElement>('#master-MP2')!;
    const dialog = document.querySelector<HTMLDialogElement>('#confirm-dialog')!;

    const originalValue = unitIdInput.value;
    unitIdInput.value = '25';
    unitIdInput.dispatchEvent(new Event('change'));
    expect(masterLink.dataset.dirty).toBe('true');

    // Attempt navigation with unsaved edits -> rejected and URL restored while prompting
    window.location.hash = '#/setups';
    await vi.waitFor(() => expect(dialog.hasAttribute('open') || dialog.open).toBe(true));
    expect(window.location.hash).toBe('#/');
    expect(document.body.dataset.route).toBe('master');
    expect(masterPage.hidden).toBe(false);
    expect(setupsPage.hidden).toBe(true);

    // Cancelling keeps the draft dirty and values intact
    dialog.returnValue = 'cancel';
    dialog.dispatchEvent(new Event('close'));
    dialog.removeAttribute('open');
    await Promise.resolve();
    expect(window.location.hash).toBe('#/');
    expect(document.body.dataset.route).toBe('master');
    expect(masterPage.hidden).toBe(false);
    expect(masterLink.dataset.dirty).toBe('true');
    expect(unitIdInput.value).toBe('25');

    // Confirming discard clears drafts and completes navigation
    window.location.hash = '#/setups';
    await vi.waitFor(() => expect(dialog.hasAttribute('open') || dialog.open).toBe(true));
    dialog.returnValue = 'confirm';
    dialog.dispatchEvent(new Event('close'));
    dialog.removeAttribute('open');
    await vi.waitFor(() => expect(document.body.dataset.route).toBe('setups'));
    expect(window.location.hash).toBe('#/setups');
    expect(masterPage.hidden).toBe(true);
    expect(setupsPage.hidden).toBe(false);
    expect(masterLink.dataset.dirty).toBe('false');

    // Returning to Master shows the original value rather than the discarded draft
    window.location.hash = '#/';
    await vi.waitFor(() => expect(document.body.dataset.route).toBe('master'));
    expect(unitIdInput.value).toBe(originalValue);

    controller.close();
    window.history.replaceState(null, '', '#/');
  });

  it('keeps the header button as Connect until a device is actively connected (ready)', async () => {
    const html = readFileSync('index.html', 'utf8');
    document.body.innerHTML = html.slice(html.indexOf('<body id="app">') + 15, html.indexOf('<script'));
    let state: MidiTransportState = 'idle';
    const stateListeners = new Set<(s: MidiTransportState) => void>();
    const setState = (next: MidiTransportState) => {
      state = next;
      for (const listener of stateListeners) listener(next);
    };
    const transport: CaptureTransport = {
      get state() { return state; },
      get unitId() { return state === 'ready' ? 0x10 : null; },
      get selectedUnitId() { return null; },
      get selectedInputId() { return null; },
      get selectedOutputId() { return null; },
      listInputPorts: () => [],
      listOutputPorts: () => [],
      selectInput: () => {},
      selectOutput: () => {},
      selectUnitId: () => {},
      async connect() { setState('awaiting-ports'); },
      disconnect() { setState('idle'); },
      send: () => {},
      onMessage: () => () => {},
      onState: (cb) => { stateListeners.add(cb); return () => stateListeners.delete(cb); },
      onPorts: () => () => {},
      close: () => { setState('closed'); },
    };
    const controller = new CaptureController(transport, { isMock: false });
    startApp(document.body, transport, controller, true);

    const connectBtn = document.querySelector<HTMLButtonElement>('#connect')!;
    expect(connectBtn.textContent).toBe('Connect');
    expect(connectBtn.dataset.state).toBe('disconnected');

    // Clicking Connect when no device is connected transitions to awaiting-ports;
    // button must stay Connect (not Disconnect).
    connectBtn.click();
    await vi.waitFor(() => expect(controller.snapshot.transportState).toBe('awaiting-ports'));
    expect(connectBtn.textContent).toBe('Connect');
    expect(connectBtn.dataset.state).toBe('disconnected');

    // Probing without a confirmed device still keeps the button as Connect.
    setState('probing');
    expect(connectBtn.textContent).toBe('Connect');
    expect(connectBtn.dataset.state).toBe('disconnected');

    // Only once the device is actively connected (ready) does it toggle to Disconnect.
    setState('ready');
    expect(connectBtn.textContent).toBe('Disconnect');
    expect(connectBtn.dataset.state).toBe('connected');
    expect(connectBtn.disabled).toBe(false);

    // If the device is lost, it toggles back to Connect.
    setState('device-lost');
    expect(connectBtn.textContent).toBe('Connect');
    expect(connectBtn.dataset.state).toBe('disconnected');
    expect(connectBtn.disabled).toBe(false);
    connectBtn.click();
    await vi.waitFor(() => expect(controller.snapshot.transportState).toBe('idle'));
    expect(connectBtn.textContent).toBe('Connect');

    controller.close();
  });
});
