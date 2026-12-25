# Noob website

Static Astro site using Bun, for GitHub Pages. Fonts are bundled locally. The texts of both languages are in `src/lib/copy.ts`.

GitHub Pages serves a project's site under the repository's name, so the site lives at `/noop/` (English) and `/noop/zh-CN/` (Simplified Chinese). The workflow builds with that base, and the browser tests check it. Set the same base for local work:

```sh
cd website
export BASE_PATH=/noop
bun install --frozen-lockfile
bun run dev
bun run build
bun x playwright install chromium
bun run test
```

For another host, set `BASE_PATH` and `SITE_URL` together.

`.github/workflows/website.yml` builds and tests pull requests, then deploys `main`. The deploy step needs repository Settings → Pages → Source set to **GitHub Actions**. The site is separate from `web/`, the page each owner's own Worker serves.

`public/install.sh`, `install.ps1`, `install-client.sh` and `install-client.ps1` are symlinks to the repository's installers. The commands on the site and in the README read the installers from `main` on GitHub, so they do not depend on the site. `scripts/make-icons.sh` makes `public/icon.png` from `app/logo/icon.svg`.

The decision card in the hero is an illustration with made-up content. Screenshots of the app come from its demo, never from a real setup. The site follows the system color scheme until an explicit choice is saved.
