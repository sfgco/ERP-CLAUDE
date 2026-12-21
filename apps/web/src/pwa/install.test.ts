import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const web = fileURLToPath(new URL('../../', import.meta.url));
const publicDir = join(web, 'public');
const html = readFileSync(join(web, 'index.html'), 'utf8');
const inPublic = (href: string) => join(publicDir, ...href.split('/').filter(Boolean));

interface ManifestIcon {
  src: string;
  sizes: string;
  type: string;
  purpose: string;
}
const manifestHref = /<link rel="manifest" href="([^"]+)"/.exec(html)?.[1] ?? '';
const manifest = JSON.parse(readFileSync(inPublic(manifestHref || '/manifest.webmanifest'), 'utf8')) as {
  icons: ManifestIcon[];
} & Record<string, unknown>;

/** Width and height from a PNG's IHDR chunk. */
function pngSize(path: string): string {
  const bytes = readFileSync(path);
  expect(bytes.subarray(1, 4).toString('latin1'), `${path} is a PNG`).toBe('PNG');
  return `${bytes.readUInt32BE(16)}x${bytes.readUInt32BE(20)}`;
}

describe('PWA — installable on iPhone and Android [CLAUDE.md golden rule 9; DECISIONS §46, §39]', () => {
  it('index.html links the manifest and icons that exist in public/', () => {
    expect(manifestHref).toBe('/manifest.webmanifest');
    const hrefs = [...html.matchAll(/<link rel="(?:icon|apple-touch-icon|manifest)" href="([^"]+)"/g)].map(
      (m) => m[1],
    );
    expect(hrefs).toEqual(['/favicon.ico', '/apple-touch-icon.png', '/manifest.webmanifest']);
    for (const href of hrefs) expect(existsSync(inPublic(href)), href).toBe(true);
    expect(pngSize(inPublic('/apple-touch-icon.png'))).toBe('180x180');
  });

  it('index.html carries the iPhone home-screen tags', () => {
    expect(html).toContain('<meta name="mobile-web-app-capable" content="yes" />');
    expect(html).toContain('<meta name="apple-mobile-web-app-capable" content="yes" />');
    expect(html).toContain('<meta name="apple-mobile-web-app-title" content="عيني" />');
    expect(html).toMatch(
      /<meta name="apple-mobile-web-app-status-bar-style" content="(default|black|black-translucent)" \/>/,
    );
  });

  it('the manifest: the cooperative’s name, Arabic and right-to-left, standalone over the whole site, the page’s theme color', () => {
    expect(manifest).toMatchObject({
      id: '/',
      name: 'جمعية عيني لإعادة التدوير التعاونية',
      short_name: 'عيني',
      lang: 'ar',
      dir: 'rtl',
      start_url: '/',
      scope: '/',
      display: 'standalone',
    });
    const themeColor = /<meta name="theme-color" content="([^"]+)"/.exec(html)?.[1];
    expect(themeColor).toBe('#0f766e'); // the owner keeps the current colors (DECISIONS §39)
    expect(manifest.theme_color).toBe(themeColor);
    expect(manifest.background_color).toMatch(/^#[0-9a-f]{6}$/);
  });

  it('every manifest icon exists at its declared size: 192 and 512 for any use, 512 maskable', () => {
    for (const icon of manifest.icons) {
      expect(icon.type, icon.src).toBe('image/png');
      expect(existsSync(inPublic(icon.src)), icon.src).toBe(true);
      expect(pngSize(inPublic(icon.src)), icon.src).toBe(icon.sizes);
      // new names, never the owner's files in brand/ (DECISIONS §39: those stay as given)
      expect(icon.src.startsWith('/icons/'), icon.src).toBe(true);
    }
    const has = (sizes: string, purpose: string) =>
      manifest.icons.some((i) => i.sizes === sizes && i.purpose.split(' ').includes(purpose));
    expect(has('192x192', 'any')).toBe(true);
    expect(has('512x512', 'any')).toBe(true);
    expect(has('512x512', 'maskable')).toBe(true);
  });
});
