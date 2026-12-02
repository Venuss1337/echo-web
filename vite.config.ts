import { defineConfig, type Plugin } from 'vite';
import { sitePlugin } from './site.plugin.ts';

/**
 * The shaders are documented line by line. Those comments are for whoever reads the source, so
 * the production build does not send them. Only the comment text goes: the line breaks stay, so
 * a compile error in the built page still names the same line as the source.
 */
function stripShaderComments(): Plugin {
  return {
    name: 'echo-strip-shader-comments',
    apply: 'build',
    transform(code, id) {
      if (!id.includes('/world/shaders/')) return null;
      return code.replace(/[ \t]*\/\/[^\n]*/g, '');
    },
  };
}

export default defineConfig({
  // Every path is relative, so the site works at a domain's root or in any subdirectory of it.
  base: './',
  plugins: [sitePlugin(), stripShaderComments()],
  build: {
    target: 'es2022',
    // Three.js is one chunk, loaded only by visitors who see the film.
    chunkSizeWarningLimit: 800,
    modulePreload: { polyfill: false },
    // Other people's notices travel with their code.
    license: { fileName: 'licenses/third-party.md' },
    rolldownOptions: { output: { comments: { legal: true, annotation: false, jsdoc: false } } },
  },
});
