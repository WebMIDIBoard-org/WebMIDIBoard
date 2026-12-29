// One static Pages entry point. Hash navigation works on GitHub Pages without
// server rewrites and keeps a single MIDI connection across views.
import { WebMidiTransport } from './transport';
import { CaptureController, MockBoardTransport } from './ui/diagnostics/capture';
import { startApp } from './ui/app';
import { createDemoImage } from './ui/demo-memory';

const app = document.getElementById('app');
if (app) {
  const useMock = import.meta.env.DEV && new URLSearchParams(window.location.search).has('mock');
  const transport = useMock
    ? new MockBoardTransport({ allowWrites: true, region: createDemoImage() })
    : new WebMidiTransport();
  startApp(app, transport, new CaptureController(transport, { isMock: useMock }), useMock);
}
