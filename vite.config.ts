import { defineConfig, type Plugin } from 'vite';

/**
 * Folds the script and stylesheet into index.html, so the whole app is one
 * file that works when double-clicked: browsers refuse to load module scripts
 * from file:// pages, but inline ones are fine.
 */
function singleFile(): Plugin {
  return {
    name: 'single-file',
    enforce: 'post',
    apply: 'build',
    generateBundle(_options, bundle) {
      const page = bundle['index.html'];
      if (page?.type !== 'asset') return;
      let html = String(page.source);
      for (const [name, file] of Object.entries(bundle)) {
        if (file.type === 'chunk') {
          const code = file.code.replaceAll('</script', '<\\/script');
          // Functions as replacements, so "$&" in the code isn't special.
          html = html.replace(/<script[^>]*src="[^"]*"[^>]*><\/script>/, () => '');
          html = html.replace('</body>', () => `<script type="module">${code}</script>\n</body>`);
          delete bundle[name];
        } else if (name.endsWith('.css')) {
          html = html.replace(/<link rel="stylesheet"[^>]*>/, () => `<style>${String(file.source)}</style>`);
          delete bundle[name];
        }
      }
      page.source = html;
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [singleFile()],
  build: {
    target: 'es2022',
    assetsInlineLimit: Number.MAX_SAFE_INTEGER,
    cssCodeSplit: false,
    modulePreload: false,
  },
  test: { include: ['tests/*.test.ts'] },
} as Parameters<typeof defineConfig>[0]);
