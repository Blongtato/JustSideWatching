import { expect, test } from '@playwright/test';

/**
 * Add-on provider journey with the bundled CC0 demo providers (no paid subscription involved):
 * provider discovery (admin) → catalog retrieval → on-demand import → source resolution with
 * characteristics → playback → progress persistence. Also checks the "no authorized source" state.
 */
test.describe.configure({ mode: 'serial' });

async function login(page: import('@playwright/test').Page, user: string, password: string) {
  await page.goto('/login');
  await page.getByLabel('Username or email').fill(user);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL('/');
}

test('admin sees the demo providers, their health and can test a connection', async ({ page }) => {
  await login(page, 'admin', 'NexusAdmin123');
  await page.goto('/admin');
  await page.getByRole('tab', { name: 'Providers' }).click();
  const row = page.locator('li', { has: page.getByRole('heading', { name: 'JSW Demo Provider' }) });
  await expect(row).toContainText('Catalogs');
  await expect(row).toContainText('Streams');
  await row.getByRole('button', { name: 'Test' }).click();
  await expect(row.getByRole('list', { name: 'Connection test results' })).toContainText('Manifest');
  await expect(row).toContainText('healthy');
});

test('a member browses a provider catalog, opens a title, plays it and resumes', async ({ page }) => {
  await login(page, 'casey', 'NexusDemo123');
  await page.getByRole('link', { name: 'Explore providers' }).click();
  await expect(page.getByRole('heading', { name: 'Explore providers' })).toBeVisible();
  await page.getByRole('button', { name: /World Cinema/ }).click();
  await page.getByRole('button', { name: /^La Casa del Viento/ }).click();
  await expect(page).toHaveURL(/\/media\//);
  await expect(page.getByRole('heading', { level: 1, name: 'La Casa del Viento' })).toBeVisible();

  const sources = page.locator('section', { has: page.getByRole('heading', { name: 'Playback sources' }) });
  await expect(sources.getByText('480p').first()).toBeVisible();
  await expect(sources).toContainText('via JSW Demo Provider');
  await expect(sources).toContainText('Direct stream');

  await page.getByRole('button', { name: 'Watch now' }).click();
  await expect(page).toHaveURL(/\/watch\//);
  const time = () => page.evaluate(() => document.querySelector('video')?.currentTime ?? 0);
  await expect.poll(time, { timeout: 30_000 }).toBeGreaterThan(8);
  const watchUrl = page.url();
  await page.evaluate(() => document.querySelector('video')?.pause());
  const before = await time();
  await page.getByRole('link', { name: 'Back to details' }).click();
  await expect(page.getByRole('button', { name: 'Resume' })).toBeVisible();
  // Progress persisted server-side: reopening the player resumes near the same position.
  await page.goto(watchUrl);
  await expect.poll(time, { timeout: 30_000 }).toBeGreaterThanOrEqual(Math.floor(before) - 1);
});

test('titles without an authorized source stay in the catalog with a clear message', async ({ page }) => {
  await login(page, 'casey', 'NexusDemo123');
  await page.goto('/explore');
  await page.getByRole('button', { name: /^Big Buck Bunny/ }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Big Buck Bunny' })).toBeVisible();
  await expect(page.getByText('No authorized source').first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Add to Watchlist' })).toBeVisible();
});
