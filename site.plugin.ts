import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { IndexHtmlTransformContext, Plugin } from 'vite';
import { release, site } from './site.config.ts';

type Bundle = NonNullable<IndexHtmlTransformContext['bundle']>;

/** Escapes text for the inside of an element. Apostrophes become typographic ones. */
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/'/g, '&rsquo;');
/** Escapes text for the inside of an attribute in double quotes. */
const attr = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
/** The Content-Security-Policy source for one inline script or style: its hash. */
const hashOf = (s: string) => `'sha256-${createHash('sha256').update(s).digest('base64')}'`;

/** What search engines are told. Only what can be checked against the ECHO repository. */
function structuredData() {
  const id = (name: string) => (site.url ? `${site.url}/#${name}` : `#${name}`);
  const application = {
    '@type': 'SoftwareApplication',
    '@id': id('echo'),
    name: site.name,
    description: site.description,
    applicationCategory: 'MultimediaApplication',
    applicationSubCategory: 'Music player',
    operatingSystem: 'Windows 10, Windows 11',
    isAccessibleForFree: true,
    license: site.license,
    sameAs: site.repository,
    creativeWorkStatus: release.available ? 'Published' : 'In development, no public release yet',
    featureList: [
      'Local playback of FLAC, MP3, WAV, OGG, AAC and M4A files',
      'Indexed music library with albums, artists, folders and search',
      'Playlists, favourites and listening history',
      'Atmosphere 2.0 interface and Now Playing, coloured from each sleeve',
      'Compact player',
      'Internet radio from the Radio Browser directory or a stream address',
    ],
    ...(release.available ? { softwareVersion: release.version, downloadUrl: release.download } : {}),
  };
  const sourceCode = { '@type': 'SoftwareSourceCode', name: `${site.name} source code`, codeRepository: site.repository, programmingLanguage: ['Rust', 'TypeScript'], license: site.license, targetProduct: { '@id': id('echo') } };
  const webSite = { '@type': 'WebSite', '@id': id('site'), name: site.name, description: site.social, inLanguage: 'en-GB', about: { '@id': id('echo') }, ...(site.url ? { url: `${site.url}/` } : {}) };
  // '<' is escaped so that nothing in the data can close the script element it sits in.
  return JSON.stringify({ '@context': 'https://schema.org', '@graph': [webSite, application, sourceCode] }).replace(/</g, '\\u003c');
}

/** Everything that goes in <head>: title, description, canonical address, Open Graph, structured data. */
function headTags() {
  const image = site.url ? `${site.url}/${site.socialImage.path}` : '';
  return [
    `<title>${esc(site.title)}</title>`,
    `<meta name="description" content="${attr(site.description)}" />`,
    `<meta name="theme-color" content="${site.themeColor}" />`,
    '<meta name="color-scheme" content="light" />',
    '<meta name="referrer" content="strict-origin-when-cross-origin" />',
    site.url && `<link rel="canonical" href="${site.url}/" />`,
    '<meta property="og:type" content="website" />',
    `<meta property="og:site_name" content="${site.name}" />`,
    '<meta property="og:locale" content="en_GB" />',
    `<meta property="og:title" content="${attr(site.title)}" />`,
    `<meta property="og:description" content="${attr(site.social)}" />`,
    site.url && `<meta property="og:url" content="${site.url}/" />`,
    image && `<meta property="og:image" content="${image}" />`,
    image && '<meta property="og:image:type" content="image/jpeg" />',
    image && `<meta property="og:image:width" content="${site.socialImage.width}" />`,
    image && `<meta property="og:image:height" content="${site.socialImage.height}" />`,
    image && `<meta property="og:image:alt" content="${attr(site.socialImage.alt)}" />`,
    '<meta name="twitter:card" content="summary_large_image" />',
    `<script type="application/ld+json">${structuredData()}</script>`,
  ]
    .filter(Boolean)
    .join('\n    ');
}

/** Replaces each `<!-- slot -->` in index.html with the head tags and the release's text and links (site.config.ts). */
function fillSlots(html: string) {
  const lines = (texts: string[]) => texts.map((text) => `<span>${esc(text)}</span>`).join('\n            ');
  const slots: Record<string, string> = {
    head: headTags(),
    'release:cover': lines(release.cover),
    'release:status': lines(release.status),
    'release:links': release.links.map((link) => `<span><a href="${attr(link.href)}">${esc(link.text)}</a></span>`).join('\n              '),
  };
  for (const [slot, content] of Object.entries(slots)) {
    if (!html.includes(`<!-- ${slot} -->`)) throw new Error(`index.html has no slot for ${slot}`);
    html = html.replace(`<!-- ${slot} -->`, () => content);
  }
  return html;
}

/** The stylesheet is small and everything waits for it, so it travels with the page. */
function inlineStylesheet(html: string, bundle: Bundle) {
  const stylesheet = Object.values(bundle).find((file) => file.type === 'asset' && file.fileName.endsWith('.css'));
  if (!stylesheet || stylesheet.type !== 'asset') return html;
  // Urls in it were relative to the stylesheet's own place in assets/.
  const css = String(stylesheet.source).replace(/url\(\.\//g, 'url(./assets/').trim();
  html = html.replace(/[ \t]*<link rel="stylesheet"[^>]*>\n?/, '').replace('</head>', () => `  <style>${css}</style>\n  </head>`);
  delete bundle[stylesheet.fileName];
  return html;
}

/** Preloads the two faces on the first screen, and tells the inline script in index.html where the film is. */
function preloadFontsAndFilm(html: string, bundle: Bundle) {
  const fonts = Object.keys(bundle).filter((file) => /-latin-wght-normal.*\.woff2$/.test(file));
  html = html.replace('</head>', () => `${fonts.map((font) => `  <link rel="preload" as="font" type="font/woff2" crossorigin href="./${font}" />\n  `).join('')}</head>`);
  // The film is the one chunk that is loaded by dynamic import.
  const film = Object.values(bundle).find((file) => file.type === 'chunk' && file.isDynamicEntry);
  if (!film) throw new Error('the film has no chunk of its own');
  return html.replace('@@film@@', `./${film.fileName}`);
}

/** Nothing but this site's own files may run or load here. The page's inline scripts and styles are allowed by their hashes. */
function withContentSecurityPolicy(html: string) {
  const inlineScripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((match) => hashOf(match[1]));
  const inlineStyles = [...html.matchAll(/<style>([\s\S]*?)<\/style>/g)].map((match) => hashOf(match[1]));
  const policy = [
    "default-src 'none'", `script-src 'self' ${inlineScripts.join(' ')}`, `style-src 'self' ${inlineStyles.join(' ')}`, "img-src 'self' data:", "font-src 'self'",
    "connect-src 'self'", "manifest-src 'self'", "base-uri 'none'", "form-action 'none'",
  ].join('; ');
  return html.replace('<meta charset="utf-8" />', () => `<meta charset="utf-8" />\n    <meta http-equiv="Content-Security-Policy" content="${policy}" />`);
}

/** Fills the slots in index.html, and settles what the first paint waits for. */
export function sitePlugin(): Plugin {
  let building = false;
  return {
    name: 'echo-site',
    configResolved(config) { building = config.command === 'build'; },
    transformIndexHtml: {
      order: 'post',
      handler(html, context) {
        html = fillSlots(html);
        const bundle = context.bundle;
        // In development there is no bundle to inline, preload or protect.
        if (!building || !bundle) return html.replace('@@film@@', '');
        html = inlineStylesheet(html, bundle);
        html = preloadFontsAndFilm(html, bundle);
        return withContentSecurityPolicy(html);
      },
    },
    generateBundle(_, bundle) {
      this.emitFile({ type: 'asset', fileName: 'robots.txt', source: `User-agent: *\nAllow: /\n${site.url ? `\nSitemap: ${site.url}/sitemap.xml\n` : ''}` });
      if (site.url) {
        const url = `${site.url}/`;
        this.emitFile({ type: 'asset', fileName: 'sitemap.xml', source: `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n  <url><loc>${url}</loc></url>\n</urlset>\n` });
      } else this.warn('SITE_URL is not set: no canonical link, sitemap or social image will be written.');
      // 404.html can be served from any depth, so it leans on nothing but the site's root.
      const home = site.url ? `${new URL(site.url).pathname.replace(/\/$/, '')}/` : '/';
      const fontFile = (name: string) => Object.keys(bundle).find((file) => file.includes(`stack-sans-${name}-latin-wght`)) ?? '';
      const tokens: Record<string, string> = { home, notch: fontFile('notch'), text: fontFile('text') };
      this.emitFile({ type: 'asset', fileName: '404.html', source: readFileSync('404.html', 'utf8').replace(/@@(\w+)@@/g, (_match, token: string) => tokens[token]) });
    },
  };
}
