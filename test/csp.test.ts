import { describe, expect, it } from 'vitest';
import type {
  HtmlTagDescriptor,
  IndexHtmlTransformContext,
  IndexHtmlTransformResult,
} from 'vite';
import { CSP_META_CONTENT, cspPlugin } from '../vite.config';

const INDEX_HTML =
  '<!doctype html>\n<html lang="en">\n  <head></head>\n  <body></body>\n</html>';

/** Invokes the plugin's transformIndexHtml hook the same way Vite does. */
async function transform(html: string): Promise<IndexHtmlTransformResult> {
  const hook = cspPlugin().transformIndexHtml;
  if (!hook) throw new Error('cspPlugin() must register a transformIndexHtml hook');
  const loose = (typeof hook === 'function' ? hook : hook.handler) as unknown as (
    html: string,
    ctx: IndexHtmlTransformContext
  ) => IndexHtmlTransformResult | void | Promise<IndexHtmlTransformResult | void>;
  const result = await loose(html, {} as IndexHtmlTransformContext);
  if (result === undefined) throw new Error('transformIndexHtml hook returned no result');
  return result;
}

describe('cspPlugin', () => {
  it('declares the exact production policy', () => {
    expect(CSP_META_CONTENT).toBe(
      "default-src 'self'; connect-src 'none'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; base-uri 'none'; form-action 'none'"
    );
  });

  it('applies to builds only, so dev HMR websockets are unaffected', () => {
    const plugin = cspPlugin();
    expect(plugin.name).toBe('webmidiboard:csp');
    expect(plugin.apply).toBe('build');
  });

  it('injects the CSP meta into the head without rewriting the document', async () => {
    const result = await transform(INDEX_HTML);
    // Tag-array results are injected; a string result would replace the html.
    expect(Array.isArray(result)).toBe(true);
    const tags = result as HtmlTagDescriptor[];
    expect(tags).toHaveLength(1);
    expect(tags[0].tag).toBe('meta');
    expect(tags[0].attrs?.['http-equiv']).toBe('Content-Security-Policy');
    expect(tags[0].attrs?.content).toBe(CSP_META_CONTENT);
    expect(tags[0].injectTo ?? 'head-prepend').toBe('head-prepend');
  });
});
