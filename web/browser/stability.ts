import { expect, type Locator, type Page } from "@playwright/test";

export async function settleLayout(page: Page) {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => {
          requestAnimationFrame(() => resolve());
        });
      }),
  );
}

export async function captureAnchorTop(page: Page, anchor: Locator) {
  await settleLayout(page);
  return anchor.evaluate((element) => element.getBoundingClientRect().top);
}

export async function expectAnchorStable(
  page: Page,
  anchor: Locator,
  expectedTop: number,
  tolerance = 2,
) {
  await settleLayout(page);
  const actualTop = await anchor.evaluate(
    (element) => element.getBoundingClientRect().top,
  );
  expect(
    Math.abs(actualTop - expectedTop),
    `expected anchor top to stay near ${expectedTop}px but moved to ${actualTop}px`,
  ).toBeLessThanOrEqual(tolerance);
}
