import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';

const scripts = 'https://raw.githubusercontent.com/LVtomatoJ/noob/main';
const appStore = 'https://apps.apple.com/app/id6851003689', testFlight = 'https://testflight.apple.com/join/Mkv2UKZP';
const primaryCommand = `curl -fsSL ${scripts}/install.sh | bash -s -- --primary`;

test('English and Chinese routes keep correct links, language and metadata', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('./');
  await expect(page.locator('h1')).toHaveText('It does the work. You decide.');
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', 'https://lvtomatoj.github.io/noob/');
  await expect(page.locator('link[rel="icon"]')).toHaveAttribute('href', '/noob/icon.png');
  expect((await page.request.get('/noob/icon.png')).ok()).toBe(true);
  await expect(page.locator('#set-up')).toHaveAttribute('href', '#install');
  await expect(page.locator('#desktop-download')).toHaveAttribute('href', /noop-(macos-arm64\.zip|windows-x86_64\.zip|linux-x86_64\.tar\.gz)$/);
  for (const [name, file] of [['Intel Mac', 'noop-macos-x86_64.zip'], ['Windows', 'noop-windows-x86_64.zip'], ['Linux', 'noop-linux-x86_64.tar.gz']]) {
    await expect(page.locator('.get-app-note').getByRole('link', { name, exact: true })).toHaveAttribute('href', `https://github.com/LVtomatoJ/noob/releases/latest/download/${file}`);
  }
  await expect(page.getByRole('link', { name: 'Native Shell' })).toHaveAttribute('href', 'https://nsh.dev');
  await expect(page.locator('footer').getByRole('link', { name: 'huacnlee/noop' })).toHaveAttribute('href', 'https://github.com/huacnlee/noop');

  await page.locator('#language-toggle').click();
  await page.getByRole('menuitemradio', { name: '简体中文' }).click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'zh-CN');
  await expect(page.locator('h1')).toHaveText('它干活，你拿主意');
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', 'https://lvtomatoj.github.io/noob/zh-CN/');
  await expect(page.getByRole('link', { name: 'GitHub', exact: true })).toHaveAttribute('href', 'https://github.com/LVtomatoJ/noob');
  await expect(page.locator('#command-first-0')).toHaveText(primaryCommand);
  expect(errors).toEqual([]);
});

test('published installers are the repository installers', async ({ page }) => {
  for (const file of ['install.sh', 'install.ps1', 'install-client.sh', 'install-client.ps1']) {
    const response = await page.request.get(`/noob/${file}`);
    expect(response.ok()).toBe(true);
    const body = await response.text();
    expect(body).toBe(readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8'));
    // GitHub Pages serves .ps1 without a charset, so Windows PowerShell would misread other bytes.
    if (file.endsWith('.ps1')) expect(body).toMatch(/^[\x00-\x7f]*$/);
  }
});

test('the eight places are described in both languages, in the groups of the app', async ({ page }) => {
  // PLACES in app/desk.ts with the names the app gives them, in the two groups of its sidebar
  for (const [route, name, order] of [
    ['./', 'One app, eight places', ['Today', 'Projects', 'Automations', 'Chat', 'Ideas', 'Skills', 'Knowledge', 'Machines']],
    ['./zh-CN/', '一个应用，八个页面', ['今天', '项目', '自动化', '对话', '想法', 'Skills', '知识库', '执行节点']],
  ] as const) {
    await page.goto(route);
    const places = page.getByRole('region', { name });
    await expect(places.getByRole('listitem')).toHaveCount(8);
    await expect(places.getByRole('heading', { level: 3 })).toHaveText([...order]);
  }
});

test('Ideas has a section of its own with its picture', async ({ page }) => {
  for (const [route, name, picture] of [['./', 'Think it through first.', /ideas-en-/], ['./zh-CN/', '先想清楚，再动手', /ideas-zh-/]] as const) {
    await page.goto(route);
    const ideas = page.getByRole('region', { name });
    await expect(ideas.locator('dt')).toHaveCount(4);
    await expect(ideas.locator('img:visible')).toHaveAttribute('src', picture);
  }
});

for (const [width, count] of [[390, 4], [1280, 5]]) for (const colorScheme of ['light', 'dark'] as const) {
  test(`the pictures of the app load at ${width}px in ${colorScheme}, in the page's language`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ colorScheme });
    const alts = new Set<string>();
    for (const [route, language] of [['./', 'en'], ['./zh-CN/', 'zh']]) {
      const asked: string[] = [];
      page.on('request', request => { if (request.url().includes('/shots/')) asked.push(request.url()); });
      await page.goto(route);
      const images = page.locator('.shot img:visible');
      await expect(images).toHaveCount(count);
      for (const image of await images.all()) {
        await image.scrollIntoViewIfNeeded();
        // the declared size is the real one, so nothing moves when a picture arrives
        await expect.poll(() => image.evaluate((img: HTMLImageElement) => `${img.naturalWidth}x${img.naturalHeight}`))
          .toBe(await image.evaluate(img => `${img.getAttribute('width')}x${img.getAttribute('height')}`));
        const alt = await image.getAttribute('alt');
        expect(alt!.length).toBeGreaterThan(20);
        alts.add(alt!);
      }
      // the other appearance and the pictures for other widths are not loaded
      expect(asked).toHaveLength(count);
      for (const url of asked) expect(url).toContain(`-${language}-${colorScheme}.webp`);
      page.removeAllListeners('request');
    }
    expect(alts.size).toBe(count * 2);
  });
}

test('every character has its glyph in the fonts of the site', async ({ page }) => {
  const have = new Set(readFileSync(new URL('../src/fonts/characters.txt', import.meta.url), 'utf8'));
  for (const route of ['./', './zh-CN/', './privacy/', './zh-CN/privacy/']) {
    await page.goto(route);
    const shown = await page.evaluate(() => {
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, node =>
        node.parentElement!.closest('pre, script, style') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT);
      let text = [...document.querySelectorAll<HTMLElement>('[data-copied]')].map(button => button.dataset.copied).join('');
      while (walker.nextNode()) text += walker.currentNode.textContent;
      return text;
    });
    // Something is missing here? Run scripts/fonts.py (README.md).
    expect([...new Set(shown)].filter(c => c.trim() && !have.has(c))).toEqual([]);
  }
});

test('the site loads nothing from anywhere else, and English no Chinese font', async ({ page, baseURL }) => {
  const asked: string[] = [];
  page.on('request', request => asked.push(request.url()));
  for (const route of ['./privacy/', './', './zh-CN/']) {
    if (route === './zh-CN/') expect(asked.filter(url => /chinese.*woff2/.test(url))).toEqual([]);
    await page.goto(route, { waitUntil: 'networkidle' });
    for (const heading of await page.locator('h2:visible').all()) await heading.scrollIntoViewIfNeeded();
    expect(await page.context().cookies()).toEqual([]);
  }
  await page.waitForLoadState('networkidle');
  expect(asked.filter(url => /chinese.*woff2/.test(url))).toHaveLength(2);
  expect(asked.filter(url => new URL(url).origin !== new URL(baseURL!).origin)).toEqual([]);
});

test('text has enough contrast in both appearances', async ({ page }) => {
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    for (const route of ['./', './zh-CN/', './privacy/', './zh-CN/privacy/']) {
      await page.goto(route);
      const poor = await page.evaluate(() => {
        const context = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
        // what a stack of colours looks like, the lowest first
        const mix = (colours: string[]) => {
          context.clearRect(0, 0, 1, 1);
          for (const colour of colours) { context.fillStyle = colour; context.fillRect(0, 0, 1, 1); }
          return [...context.getImageData(0, 0, 1, 1).data].slice(0, 3);
        };
        const luminance = (rgb: number[]) => {
          const [r, g, b] = rgb.map(v => v / 255).map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4);
          return .2126 * r + .7152 * g + .0722 * b;
        };
        const poor: string[] = [];
        document.querySelectorAll<HTMLElement>('[hidden]').forEach(element => { element.hidden = false; });
        for (const element of document.querySelectorAll<HTMLElement>('body *')) {
          if (element.closest('script, style, svg') || ![...element.childNodes].some(node => node.nodeType === 3 && node.textContent!.trim())) continue;
          // Every colour behind the text; of a gradient each stop, because the text may stand on any of them.
          let behind: string[][] = [[]];
          for (let at: HTMLElement | null = element; at; at = at.parentElement) {
            const { backgroundColor, backgroundImage } = getComputedStyle(at);
            const stops = at === document.body || backgroundImage === 'none' ? [] : backgroundImage.match(/rgba?\([^)]*\)/g) ?? [];
            behind = behind.flatMap(under => (stops.length ? stops : ['transparent']).map(stop => [backgroundColor, stop, ...under]));
          }
          const colour = getComputedStyle(element).color;
          const worst = Math.min(...behind.map(under => {
            const [a, b] = [luminance(mix(under)), luminance(mix([...under, colour]))].sort((x, y) => y - x);
            return (a + .05) / (b + .05);
          }));
          if (worst < 4.5) poor.push(`${worst.toFixed(2)} ${element.textContent!.trim().slice(0, 40)}`);
        }
        return poor;
      });
      expect(poor, `${route} ${colorScheme}`).toEqual([]);
    }
  }
});

test('the iPhone app is linked in the App Store and as a public test, beside the desktop downloads and among the apps', async ({ page }) => {
  for (const [route, apps] of [['./', 'Apps'], ['./zh-CN/', '应用']]) {
    await page.goto(route);
    await expect(page.locator('#app-store')).toBeVisible();
    await expect(page.locator('#app-store')).toHaveAttribute('href', appStore);
    await expect(page.locator('#app-store')).not.toHaveClass(/\bkey\b/);
    const note = page.locator('.get-app-note .iphone');
    await expect(note.getByRole('link')).toHaveCount(2);
    await expect(note.getByRole('link', { name: 'App Store' })).toHaveAttribute('href', appStore);
    await expect(note.getByRole('link', { name: /TestFlight/ })).toHaveAttribute('href', testFlight);
    await page.getByRole('tab', { name: apps, exact: true }).click();
    const panel = page.getByRole('tabpanel');
    await expect(panel.getByRole('link', { name: 'App Store' })).toHaveAttribute('href', appStore);
    await expect(panel.getByRole('link', { name: /TestFlight/ })).toHaveAttribute('href', testFlight);
    await expect(panel).toContainText('watchOS 11');
  }
});

test('nothing on the site links to another store, a loose package or asks for sponsorship', async ({ page }) => {
  for (const route of ['./', './zh-CN/']) {
    await page.goto(route);
    const stores = await page.locator('a[href*="apple.com"], a[href*="play.google.com"]').evaluateAll(links => [...new Set(links.map(link => link.getAttribute('href')))]);
    expect(stores.sort()).toEqual([appStore, testFlight]);
    await expect(page.locator('a[href*="/sponsors/"], a[href$=".apk"], a[href$=".ipa"]')).toHaveCount(0);
  }
});

test('light and dark toggle follows system then persists across reload and language navigation', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('./');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await expect(page.getByRole('button', { name: 'Dark mode' })).toHaveAttribute('aria-pressed', 'false');
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.getByRole('button', { name: 'Dark mode' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.locator('#language-toggle').click();
  await page.getByRole('menuitemradio', { name: '简体中文' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.getByRole('button', { name: '深色模式' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
});

test('language menu handles keyboard selection, escape and outside click', async ({ page }) => {
  await page.goto('./');
  await page.getByRole('button', { name: 'Language' }).focus();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('menuitemradio', { name: 'English' })).toBeFocused();
  await expect(page.getByRole('menuitemradio', { name: 'English' })).toHaveAttribute('aria-checked', 'true');
  await page.keyboard.press('End');
  await expect(page.getByRole('menuitemradio', { name: '简体中文' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Language' })).toBeFocused();
  await expect(page.getByRole('menu')).toHaveCount(0);
  await page.getByRole('button', { name: 'Language' }).click();
  await page.locator('h1').click();
  await expect(page.getByRole('menu')).toHaveCount(0);
});

test('tabs switch with mouse and keyboard and copy the chosen command', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('./');
  const first = page.getByRole('tab', { name: 'First machine', exact: true });
  const client = page.getByRole('tab', { name: 'Apps', exact: true });
  await expect(first).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('tabpanel')).toHaveCount(1);
  await first.focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('tab', { name: 'One-click deploy', exact: true })).toBeFocused();
  await expect(page.getByRole('tabpanel').getByRole('link', { name: 'Deploy to Cloudflare' })).toHaveAttribute('href', 'https://deploy.workers.cloudflare.com/?url=https://github.com/LVtomatoJ/noob/tree/main/deploy/cloudflare');
  await page.locator('[data-copy="command-cloudflare-0"]').click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(`curl -fsSL ${scripts}/install.sh | bash -s -- --primary https://noop.<you>.workers.dev --token <HUB_TOKEN>`);
  await page.keyboard.press('Tab');
  await page.getByRole('tab', { name: 'One-click deploy', exact: true }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('tab', { name: 'More machines', exact: true })).toBeFocused();
  await expect(page.getByRole('tabpanel')).toHaveAttribute('id', 'panel-more');
  await page.locator('[data-copy="command-more-1"]').click();
  await expect(page.getByRole('status')).toHaveText('Copied');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(`irm ${scripts}/install.ps1 | iex`);
  await page.keyboard.press('Tab');
  await page.getByRole('tab', { name: 'More machines', exact: true }).focus();
  await page.keyboard.press('End');
  await expect(client).toBeFocused();
  await expect(page.getByRole('tabpanel').getByRole('link', { name: /Intel Mac/ })).toHaveAttribute('href', 'https://github.com/LVtomatoJ/noob/releases/latest/download/noop-macos-x86_64.zip');
  await page.locator('[data-copy="command-client-0"]').click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(`curl -fsSL ${scripts}/install-client.sh | bash`);
  await page.keyboard.press('Tab');
  await client.focus();
  await page.keyboard.press('ArrowRight');
  await expect(first).toBeFocused();
  await page.locator('[data-copy="command-first-0"]').click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(primaryCommand);
});

for (const route of ['./', './zh-CN/']) {
  test(`hero phone stays above the installation panel on ${route}`, async ({ page }) => {
    await page.goto(route);
    const phone = page.locator('.hero .phone img:visible');
    await phone.evaluate((img: HTMLImageElement) => img.decode());
    await page.evaluate(() => document.fonts.ready);
    for (const [width, height] of [[701, 768], [768, 1024], [1000, 760], [1001, 650], [1280, 800], [1440, 900], [1920, 1080]]) {
      await page.setViewportSize({ width, height });
      const image = await phone.boundingBox();
      const panel = await page.locator('#install').boundingBox();
      expect(image!.y + image!.height + 16, `at ${width} × ${height}`).toBeLessThanOrEqual(panel!.y);
      expect(image!.x + image!.width).toBeLessThanOrEqual(width);
    }
  });
}

for (const [width, height] of [[360, 640], [1280, 800], [1440, 900]]) {
  test(`installation follows hero in first viewport at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    for (const route of ['./', './zh-CN/']) {
      await page.goto(route);
      expect(await page.locator('.hero').evaluate(element => element.nextElementSibling?.id)).toBe('install');
      const bounds = await page.locator('#command-first-0').boundingBox();
      expect(bounds).not.toBeNull();
      expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(height);
    }
  });
}

for (const width of [360, 768, 1440]) {
  test(`layout fits ${width}px and reduced motion retains content`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1000 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    for (const route of ['./', './zh-CN/']) {
      await page.goto(route);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      await expect(page.locator('h1')).toBeVisible();
      expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);
      await expect(page.locator('html')).toHaveCSS('scroll-behavior', 'auto');
      for (const heading of await page.locator('h2').all()) await expect(heading).toHaveCSS('opacity', '1');
    }
  });
}

test('keyboard reaches skip link and download buttons', async ({ page }) => {
  await page.goto('./');
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: 'Skip to content' })).toBeFocused();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Tab');
  await expect(page.locator('#desktop-download')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.locator('#app-store')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.locator('#set-up')).toBeFocused();
});

const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15';
for (const [device, userAgent, width, platform, touches] of [
  ['iPhone', 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148', 390, 'iPhone', 5],
  // Safari on an iPad calls itself a Mac
  ['iPad', MAC, 820, 'MacIntel', 5],
  ['Mac', MAC, 1280, 'MacIntel', 0],
  ['Android', 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 Chrome/130 Mobile Safari/537.36', 390, 'Linux armv81', 5],
] as const) {
  test(`${device} gets its own main button`, async ({ browser }) => {
    const context = await browser.newContext({ userAgent, viewport: { width, height: 844 }, baseURL: 'http://127.0.0.1:4327/noob/' });
    await context.addInitScript(([platform, touches]) => {
      Object.defineProperty(navigator, 'platform', { get: () => platform });
      Object.defineProperty(navigator, 'maxTouchPoints', { get: () => touches });
      Object.defineProperty(navigator, 'userAgentData', { get: () => undefined });
    }, [platform, touches] as const);
    const page = await context.newPage();
    for (const route of ['./', './zh-CN/']) {
      await page.goto(route);
      const main = device === 'Mac' ? '#desktop-download' : device === 'Android' ? '#set-up' : '#app-store';
      await expect(page.locator('.buttons .key:visible')).toHaveCount(1);
      await expect(page.locator(main)).toHaveClass(/\bkey\b/);
      await expect(page.locator('#desktop-download')).toBeVisible({ visible: device === 'Mac' });
      await expect(page.locator('#app-store')).toBeVisible({ visible: device !== 'Android' });
      // the public test stays the quiet second way, on a phone too
      await expect(page.locator('.get-app-note').getByRole('link', { name: /TestFlight/ })).toBeVisible({ visible: device !== 'Android' });
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    }
    await context.close();
  });
}

test('Chinese headings have no trailing full stop', async ({ page }) => {
  await page.goto('./zh-CN/');
  for (const text of await page.locator('h1, h2, h3, dt').allTextContents()) {
    expect(text.trim()).not.toMatch(/。/);
  }
});
