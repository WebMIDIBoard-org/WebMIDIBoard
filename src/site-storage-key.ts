// Project sites under one GitHub Pages domain share an origin, and therefore
// localStorage. Every key is scoped by the deployment base path so a preview
// or other copy cannot read or overwrite the production site's state.
// Production keeps the unscoped names, so existing saved state still loads.
const PRODUCTION_BASE = '/WebMIDIBoard/';

export function siteStorageKey(name: string, base: string = import.meta.env.BASE_URL): string {
  return base === PRODUCTION_BASE ? name : `${name}@${base}`;
}
