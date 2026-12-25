import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';

const scripts = 'https://raw.githubusercontent.com/LVtomatoJ/noob/main';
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
  for (const [name, file] of [['Windows', 'noop-windows-x86_64.zip'], ['Linux', 'noop-linux-x86_64.tar.gz']]) {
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

test('the six places are described in both languages', async ({ page }) => {
  for (const [route, name, first] of [['./', 'One workspace, six places', 'Workbench'], ['./zh-CN/', '一个工作台，六个页面', '工作台']]) {
    await page.goto(route);
    const places = page.getByRole('region', { name });
    await expect(places.getByRole('listitem')).toHaveCount(6);
    await expect(places.getByRole('heading', { level: 3 }).first()).toHaveText(first);
  }
});

test('the pictures of the app load', async ({ page }) => {
  await page.goto('./');
  const images = page.locator('.app-screenshot img');
  await expect(images).toHaveCount(2);
  for (const image of await images.all()) {
    await image.scrollIntoViewIfNeeded();
    await expect.poll(() => image.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(2000);
  }
});

test('nothing on the site links to a store or asks for sponsorship', async ({ page }) => {
  for (const route of ['./', './zh-CN/']) {
    await page.goto(route);
    await expect(page.locator('a[href*="apps.apple.com"], a[href*="/sponsors/"], a[href$=".apk"], a[href$=".ipa"]')).toHaveCount(0);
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
  const client = page.getByRole('tab', { name: 'Desktop app', exact: true });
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

for (const [width, height] of [[360, 640], [1440, 900]]) {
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
      if (width > 680) await expect(page.locator('.decision-replied')).toHaveCSS('opacity', '1');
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
  await expect(page.locator('#set-up')).toBeFocused();
});

for (const [device, userAgent] of [['iPhone', 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148'], ['Android', 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 Chrome/130 Mobile Safari/537.36']]) {
  test(`${device} hides the desktop download and highlights setting up`, async ({ browser }) => {
    const context = await browser.newContext({ userAgent, viewport: { width: 390, height: 844 }, baseURL: 'http://127.0.0.1:4327/noob/' });
    const page = await context.newPage();
    await page.goto('./');
    await expect(page.locator('#desktop-download')).toBeHidden();
    await expect(page.locator('#set-up')).toHaveClass(/primary/);
    await context.close();
  });
}

test('Chinese headings have no trailing full stop', async ({ page }) => {
  await page.goto('./zh-CN/');
  for (const text of await page.locator('h1, h2, h3, .eyebrow').allTextContents()) {
    expect(text.trim()).not.toMatch(/。/);
  }
});
