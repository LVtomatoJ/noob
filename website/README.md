# Noob website

Static Astro site using Bun, for GitHub Pages. It loads nothing from other servers and sets no cookies. The texts of both languages are in `src/lib/copy.ts`, the look in `src/styles/global.css`: the colours, surfaces and font of the app (`DESIGN.md`), and like there, red only for what waits for the owner, which here is only in the pictures.

GitHub Pages serves a project's site under the repository's name, so the site lives at `/noob/` (English) and `/noob/zh-CN/` (Simplified Chinese). The workflow builds with that base, and the browser tests check it. Set the same base for local work:

```sh
cd website
export BASE_PATH=/noob
bun install --frozen-lockfile
bun run dev
bun run build
bun x playwright install chromium
bun run test
```

For another host, set `BASE_PATH` and `SITE_URL` together.

`.github/workflows/website.yml` builds and tests pull requests, then deploys `main`. The deploy step needs repository Settings → Pages → Source set to **GitHub Actions**. The site is separate from `web/`, the page each owner's own Worker serves.

`public/install.sh`, `install.ps1`, `install-client.sh` and `install-client.ps1` are symlinks to the repository's installers. The commands on the site and in the README read the installers from `main` on GitHub, so they do not depend on the site. `scripts/make-icons.sh` makes `public/icon.png` from `app/logo/icon.svg`.

The site follows the system color scheme until an explicit choice is saved.

## After changing a text

The font is the app's, Noob Sans, cut down to the characters the pages show. A test fails when one is missing. Cut it again (needs [uv](https://docs.astral.sh/uv/)):

```sh
bun run build && uv run scripts/fonts.py && bun run build
```

Commands use the system's monospaced font.

## Pictures

Every picture shows the app's built-in demo, never a real setup. There is one for each language and appearance, and the browser loads only the one it shows:

| File | Shows | Size |
| --- | --- | --- |
| `public/shots/today-<en\|zh>-<light\|dark>.webp` | Today on a phone | 780×1688 |
| `public/shots/card-…` | the question at the top of Today, opened | 780×1688 |
| `public/shots/skill-…` | the waiting change to a skill, opened from Today | 780×1688 |
| `public/shots/ideas-…` | the talk "A page for new readers" in Ideas, with its plan | 780×1688 |
| `public/shots/window-…` | Today in a wide window | 1920×1200 |
| `public/screenshot.png` | the same window, English and light, for link previews and the README | 1920×1200 |

After a change to one of these pages in the app, make them again at the same size and name, and check that their descriptions (`shots` in `src/lib/copy.ts`) are still true.
