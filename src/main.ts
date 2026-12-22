// One static Pages entry point. Hash navigation works on GitHub Pages without
// server rewrites and keeps a single MIDI connection across views.
import { versionFooterText } from './version';
import { WebMidiTransport } from './transport';
import { createCapturePage, CaptureController, MockBoardTransport } from './ui/diagnostics/capture';

const app = document.getElementById('app');
if (app) {
  const useMock = import.meta.env.DEV && new URLSearchParams(window.location.search).has('mock');
  const transport = useMock ? new MockBoardTransport({ allowWrites: true }) : new WebMidiTransport();
  const controller = new CaptureController(transport, { isMock: useMock });
  const nav = document.createElement('nav');
  nav.setAttribute('aria-label', 'Main navigation');
  const homeLink = document.createElement('a');
  homeLink.href = '#/';
  homeLink.textContent = 'Editor';
  const diagnosticLink = document.createElement('a');
  diagnosticLink.href = '#/diagnostics';
  diagnosticLink.textContent = 'Hardware verification';
  nav.append(homeLink, ' | ', diagnosticLink);
  const home = createCapturePage(transport, { isMock: useMock, controller });
  const diagnostics = createCapturePage(transport, { isMock: useMock, controller, verification: true });
  const footer = document.createElement('footer');
  footer.id = 'version-footer';
  footer.replaceChildren(versionFooterText());
  let activeRoute = '#/';
  function navigate(): void {
    const requested = window.location.hash === '#/diagnostics' ? '#/diagnostics' : '#/';
    if (controller.snapshot.busy && requested !== activeRoute) {
      window.history.replaceState(null, '', activeRoute);
      return;
    }
    activeRoute = requested;
    app!.dataset.route = requested === '#/diagnostics' ? 'diagnostics' : 'editor';
    home.hidden = requested !== '#/';
    diagnostics.hidden = requested !== '#/diagnostics';
    homeLink.setAttribute('aria-current', requested === '#/' ? 'page' : 'false');
    diagnosticLink.setAttribute('aria-current', requested === '#/diagnostics' ? 'page' : 'false');
  }
  window.addEventListener('hashchange', navigate);
  window.addEventListener('beforeunload', (event) => {
    if (controller.snapshot.busy) { event.preventDefault(); event.returnValue = ''; }
  });
  app.replaceChildren(nav, home, diagnostics, footer);
  navigate();
  app.setAttribute('data-app-ready', 'true');
}
