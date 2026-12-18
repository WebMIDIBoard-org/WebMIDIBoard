// Application entry: mount the read-only hardware capture page (plan step 29)
// at the site root and mark the page ready for the smoke test. The shell step
// (plan step 63) moves the capture page under Diagnostics.
import { versionFooterText } from './version';
import { WebMidiTransport } from './transport';
import { createCapturePage, MockBoardTransport } from './ui/diagnostics/capture';

const app = document.getElementById('app');
if (app) {
  // `?mock` runs the page against the scripted in-memory board instead of a
  // real unit — for local development, where WebMIDI SysEx cannot work
  // (http://localhost is not a secure origin). Dev-only: Vite replaces
  // `import.meta.env.DEV` with `false` with tree-shaking removing the mock
  // from the shipped page.
  const useMock =
    import.meta.env.DEV &&
    new URLSearchParams(window.location.search).has('mock');
  const footer = document.createElement('footer');
  footer.id = 'version-footer';
  footer.replaceChildren(versionFooterText());
  const transport = useMock ? new MockBoardTransport() : new WebMidiTransport();
  const page = createCapturePage(transport, { isMock: useMock });
  app.replaceChildren(page, footer);
  // Pages-safe contract (plan step 17): once initialization has completed,
  // the root element carries data-app-ready="true". The CI site job
  // (tools/smoke-site.mjs) and the Pages deploy check (plan step 18) assert
  // this marker on the deployed document; a build whose entry script fails
  // to run will be missing it.
  app.setAttribute('data-app-ready', 'true');
}
