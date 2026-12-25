import { defineConfig } from 'astro/config';
export default defineConfig({
  site: process.env.SITE_URL || 'https://lvtomatoj.github.io',
  base: process.env.BASE_PATH || '/noob',
  trailingSlash: 'always',
  devToolbar: { enabled: false },
});
