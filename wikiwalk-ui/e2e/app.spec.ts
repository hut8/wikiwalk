import { APPLE, MIDDLE_IDS, ORPHAN, ZEBRA, expect, test } from './fixtures';

test('home page shows the top articles graph', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByText('Searching 5,678 connections between 1,234 pages.')).toBeVisible();
  await expect(page.getByText('Graph of the connections found')).toBeVisible();
  // Sigma draws the graph on several stacked canvases
  await expect(page.locator('canvas').first()).toBeVisible();
});

test('searching shows the paths', async ({ page }) => {
  await page.goto('/');
  for (const [label, title] of [['Source page', 'Apple'], ['Target page', 'Zebra']]) {
    await page.getByLabel(label).fill(title);
    await page.getByRole('option', { name: title }).click();
  }
  await page.getByRole('button', { name: 'Go', exact: true }).click();

  await expect(page).toHaveURL(`/paths/${APPLE}/${ZEBRA}`);
  await expect(page.getByText(`Found ${MIDDLE_IDS.length} paths of degree 2`)).toBeVisible();
  await expect(page.locator('a[data-kind=endpoint]')).toHaveText([/Apple/, /Zebra/]);
});

test('results graph highlights paths and expands', async ({ page }) => {
  await page.goto(`/paths/${APPLE}/${ZEBRA}`);
  const pages = page.locator('a[data-kind=page]');
  const more = page.locator('button[data-kind=more]');

  await pages.first().hover();
  // The page itself, the source and the target
  await expect(page.locator('[data-kind][data-state=on]')).toHaveCount(3);
  await expect(page.locator('path[data-state=on]')).toHaveCount(2);

  const hidden = MIDDLE_IDS.length - await pages.count();
  expect(hidden).toBeGreaterThan(0);
  await expect(more).toHaveText(`+${hidden} more pages`);
  await more.click();
  await expect(pages).toHaveCount(MIDDLE_IDS.length);

  await page.getByRole('button', { name: 'Show fewer pages' }).click();
  await expect(more).toBeVisible();
});

test('no paths page offers the reverse search', async ({ page }) => {
  await page.goto(`/paths/${APPLE}/${ORPHAN}`);
  await expect(page.getByRole('heading', { name: 'No path from Apple to Orphan' })).toBeVisible();

  await page.getByRole('button', { name: 'Try the reverse trip' }).click();
  await expect(page).toHaveURL(`/paths/${ORPHAN}/${APPLE}`);
  await expect(page.locator('a[data-kind=endpoint]')).toHaveText([/Orphan/, /Apple/]);
});

for (const [locale, label] of [['es-ES', 'Página de origen'], ['fr-FR', 'Page source']]) {
  test.describe(locale, () => {
    test.use({ locale });
    test('is translated', async ({ page }) => {
      await page.goto('/');
      await expect(page.getByLabel(label)).toBeVisible();
    });
  });
}
