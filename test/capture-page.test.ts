// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { CaptureController, MOCK_UNIT_ID, MockBoardTransport, createCapturePage } from '../src/ui/diagnostics/capture';

describe('capture page unit selection', () => {
  it('lets the user choose a specific unit before connecting', async () => {
    const transport = new MockBoardTransport();
    const controller = new CaptureController(transport, { isMock: true });
    const page = createCapturePage(transport, { isMock: true, controller });
    const unitSelect = page.querySelector<HTMLSelectElement>('[aria-label="SysEx Unit ID"]')!;

    expect(unitSelect.options).toHaveLength(129);
    expect(unitSelect.options[0]?.textContent).toBe('Any unit (wildcard)');
    expect(unitSelect.options[1]?.textContent).toBe('0');
    expect(unitSelect.options[128]?.textContent).toBe('127');
    expect(unitSelect.value).toBe('');
    expect(unitSelect.disabled).toBe(false);

    unitSelect.value = String(MOCK_UNIT_ID);
    unitSelect.dispatchEvent(new Event('change'));
    expect(controller.snapshot.selectedUnitId).toBe(MOCK_UNIT_ID);

    await controller.connect();
    expect(controller.snapshot.unitId).toBe(MOCK_UNIT_ID);
    expect(transport.sent[0]?.[2]).toBe(MOCK_UNIT_ID);
    await controller.readAll();
    expect(transport.sent.slice(1).length).toBeGreaterThan(0);
    expect(transport.sent.slice(1).every((message) => message[2] === MOCK_UNIT_ID)).toBe(true);
    controller.close();
  });
});
