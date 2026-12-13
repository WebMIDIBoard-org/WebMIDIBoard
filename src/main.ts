// Minimal application entry (plan step 12). It only proves the Vite +
// TypeScript + Vitest toolchain runs end to end and is replaced by the real
// shell when the UI lands (plan step 55).
const app = document.getElementById('app');
if (app) {
  app.replaceChildren('WebMIDIBoard — editor under construction');
  // Pages-safe contract (plan step 17): once initialization has completed,
  // the root element carries data-app-ready="true". The CI site job
  // (tools/smoke-site.mjs) and the Pages deploy check (plan step 18) assert
  // this marker on the deployed document; a build whose entry script fails
  // to run will be missing it.
  app.setAttribute('data-app-ready', 'true');
}
