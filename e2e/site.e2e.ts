import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

// serious/critical only: the page has to pass these, and moderate findings on a dark,
// contrast-tuned palette are worth reading but not worth failing CI over
async function axe(page: import('@playwright/test').Page) {
  // let the staggered .reveal entrance finish: mid-fade text is partly transparent, and axe
  // would measure the contrast of a frame no reader ever stops on
  // (the landing's breathing "space" key loops forever, so only finite animations count)
  await page.waitForFunction(() =>
    document
      .getAnimations()
      .every((a) => a.playState !== 'running' || a.effect?.getTiming().iterations === Infinity),
  );
  const { violations } = await new AxeBuilder({ page }).analyze();
  return violations
    .filter((v) => v.impact === 'serious' || v.impact === 'critical')
    .map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`);
}

test('landing has an h1, a real open button, and no serious axe findings', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Hi, I');
  await expect(page.getByRole('button', { name: /more/ })).toHaveAttribute('aria-expanded', 'false');
  expect(await axe(page)).toEqual([]);
});

test('Space opens the detail on its first heading; Escape returns focus', async ({ page }) => {
  await page.goto('/');
  await page.keyboard.press('Space');
  await expect(page.getByRole('heading', { name: 'selected work' })).toBeFocused();
  expect(await axe(page)).toEqual([]);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: /more/ })).toBeFocused();
});

test('a section hash opens the detail at that section', async ({ page }) => {
  await page.goto('/#advisories');
  const heading = page.getByRole('heading', { name: /security advisories/ });
  await expect(heading).toBeFocused();
  await expect(heading).toBeInViewport();
});

test('without JS the prerendered copy carries every section and row', async ({ browser }) => {
  const ctx = await browser.newContext({ javaScriptEnabled: false });
  const page = await ctx.newPage();
  await page.goto('/');
  // 7 sections (two of them orgs), 8 once the dev.to sync has filled `writing`
  expect(await page.getByRole('heading', { level: 2 }).count()).toBeGreaterThanOrEqual(7);
  for (const org of ['dyokto', '0-draft'])
    await expect(page.getByRole('heading', { level: 2, name: org, exact: true })).toHaveCount(1);
  await expect(page.locator('.noscript-detail .filter, .noscript-detail .more')).toHaveCount(0);
  await expect(page.locator('.hint')).toBeHidden();
  await ctx.close();
});

test('no entry overflows, and every logo slot is the same size', async ({ page }) => {
  for (const width of [1280, 1000, 700, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/#advisories');
    await expect(page.locator('.logo').first()).toBeVisible();
    const { overflow, clipped, sizes } = await page.evaluate(() => ({
      overflow: document.documentElement.scrollWidth - window.innerWidth,
      clipped: [...document.querySelectorAll('.row')]
        .filter((r) => r.scrollWidth > r.clientWidth + 1)
        .map((r) => r.textContent),
      sizes: [...new Set([...document.querySelectorAll<HTMLElement>('.logo')].map((l) => `${l.offsetWidth}x${l.offsetHeight}`))],
    }));
    expect(overflow, `at ${width}px`).toBeLessThanOrEqual(0);
    expect(clipped, `at ${width}px`).toEqual([]);
    expect(sizes, `at ${width}px`).toEqual(['32x32']);
  }
});

for (const width of [1280, 390])
  test(`timeline page loads on its own and has no serious axe findings at ${width}px`, async ({ page }) => {
    const requests: string[] = [];
    page.on('request', (r) => /^http/.test(r.url()) && requests.push(new URL(r.url()).pathname));
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/timeline/');
    await expect(page.getByRole('heading', { level: 1 })).toContainText('kanywst');
    expect(await axe(page)).toEqual([]);
    expect(requests).toEqual(['/timeline/']);
  });

test('two-column rows read left to right, then down', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/#issues');
  const rows = page.locator('#issues .row');
  await expect(rows).toHaveCount(4);
  const boxes = await rows.evaluateAll((els) => els.map((e) => e.getBoundingClientRect()).map((r) => [r.left, r.top]));
  expect(boxes[1][0]).toBeGreaterThan(boxes[0][0]);
  expect(Math.abs(boxes[1][1] - boxes[0][1])).toBeLessThan(2);
  expect(boxes[2][0]).toBe(boxes[0][0]);
  expect(boxes[2][1]).toBeGreaterThan(boxes[0][1]);
});

test('a page whose logos all fail keeps its layout and shows initials', async ({ page }) => {
  await page.route(/github\.com\/.*\.png|\/logos\/|\/sites\//, (r) => r.abort());
  await page.goto('/#work');
  const slot = page.locator('.pod .logo').first();
  await expect(slot.locator('img')).toHaveCount(0);
  await expect(slot.locator('.logo-initial')).toBeVisible();
  expect(await slot.evaluate((e: HTMLElement) => e.offsetWidth)).toBe(32);
});
