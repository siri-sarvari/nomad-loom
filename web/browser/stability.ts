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

export async function expectInViewport(page: Page, target: Locator) {
  await settleLayout(page);
  const box = await target.boundingBox();
  const viewport = page.viewportSize();
  expect(box, "expected target to have a bounding box").not.toBeNull();
  expect(viewport).not.toBeNull();
  if (!box || !viewport) return;
  expect(box.y).toBeGreaterThanOrEqual(-1);
  expect(box.y + box.height).toBeLessThanOrEqual(viewport.height + 1);
}
