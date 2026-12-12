import { expect, test, type Page } from '@playwright/test';

/**
 * The core Nexus journey, run in order with one fresh account:
 * register/login → search → watchlist → play → leave & resume → follow → see activity → review.
 */
test.describe.configure({ mode: 'serial' });

const stamp = Date.now().toString(36);
const user = { username: `e2e_${stamp}`, email: `e2e_${stamp}@example.test`, password: 'Journey123' };
const TITLE = 'Night Signal';
let page: Page;

test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
});
test.afterAll(async () => {
  await page.close();
});

async function videoTime(p: Page) {
  return p.evaluate(() => document.querySelector('video')?.currentTime ?? -1);
}

test('1. a new user registers and logs in', async () => {
  await page.goto('/register');
  await page.getByLabel('Username').fill(user.username);
  await page.getByLabel('Email').fill(user.email);
  await page.getByLabel('Password', { exact: true }).fill(user.password);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page).toHaveURL('/');
  await page.getByRole('button', { name: 'Account menu' }).click();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('link', { name: 'Sign in' })).toBeVisible();

  await page.goto('/login');
  await page.getByLabel('Username or email').fill(user.username);
  await page.getByLabel('Password').fill(user.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL('/');
  await expect(page.getByRole('button', { name: 'Account menu' })).toBeVisible();
});

test('2. the user searches for media', async () => {
  const box = page.getByRole('combobox', { name: 'Search titles and people' });
  await box.fill('nite signal'); // typo on purpose: fuzzy matching
  const option = page.getByRole('option', { name: new RegExp(TITLE) });
  await expect(option).toBeVisible();
  await option.click();
  await expect(page.getByRole('heading', { level: 1, name: TITLE })).toBeVisible();
});

test('3. the user adds media to their watchlist', async () => {
  await page.getByRole('button', { name: 'Add to Watchlist' }).click();
  await expect(page.getByRole('button', { name: 'On watchlist' })).toBeVisible();
  await page.goto('/watchlist');
  await expect(page.getByRole('link', { name: new RegExp(`^${TITLE}`) }).first()).toBeVisible();
});

test('4. the user plays an authorized sample video', async () => {
  await page.goto('/');
  await page.goto('/watchlist');
  await page.getByRole('link', { name: new RegExp(`^${TITLE}`) }).first().click();
  await page.getByRole('button', { name: 'Watch now' }).click();
  await expect(page).toHaveURL(/\/watch\//);
  await expect.poll(() => videoTime(page), { timeout: 30_000 }).toBeGreaterThan(4);
});

test('5. the user leaves and resumes playback', async () => {
  await expect.poll(() => videoTime(page), { timeout: 30_000 }).toBeGreaterThan(8);
  const watchUrl = page.url();
  await page.evaluate(() => document.querySelector('video')?.pause());
  const before = await videoTime(page);
  await page.getByRole('link', { name: 'Back to details' }).click();
  await expect(page.getByRole('button', { name: 'Resume' })).toBeVisible();
  await page.goto('/');
  await expect(page.getByRole('link', { name: `Resume ${TITLE}` })).toBeVisible();
  await page.goto(watchUrl);
  await expect.poll(() => videoTime(page), { timeout: 30_000 }).toBeGreaterThanOrEqual(Math.floor(before) - 1);
});

test('6. the user follows another account', async () => {
  await page.goto('/profile/alex');
  await expect(page.getByRole('heading', { name: 'Alex Rivera' })).toBeVisible();
  await page.getByRole('button', { name: 'Follow', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Following' })).toBeVisible();
});

test("7. the user sees the followed account's activity", async () => {
  await page.goto('/social');
  await expect(page.getByRole('tab', { name: 'Following', selected: true })).toBeVisible();
  await expect(page.locator('article').filter({ hasText: 'Alex Rivera' }).first()).toBeVisible();
});

test('8. the user writes a review', async () => {
  await page.goto('/');
  await page.getByRole('combobox', { name: 'Search titles and people' }).fill(TITLE);
  await page.getByRole('option', { name: new RegExp(TITLE) }).click();
  const text = `End-to-end review ${stamp}: the radio booth scenes are terrific.`;
  await page.getByLabel('Review headline').fill('Great late-night pick');
  await page.getByLabel('Review text').fill(text);
  await page.getByLabel('Your score').selectOption('8');
  await page.getByRole('button', { name: 'Publish review' }).click();
  await expect(page.getByText(text)).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Great late-night pick' })).toBeVisible();
});
