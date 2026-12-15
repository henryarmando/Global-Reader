// The text reader: EPUB Text Chapters that reflow, with settings synced through
// the server and a Reading Position that survives resizing and reloading.
// Uses the stand-in Book "The Lighthouse Keeper's Almanac"; every paragraph of
// its made-up text starts with a marker such as "[2.14]".
import { expect, test, type Page } from "@playwright/test";
import { E2E_PASSPHRASE } from "./support/passphrase";

test.use({ viewport: { width: 1000, height: 800 } });

async function openAlmanac(page: Page) {
  await page.goto("/");
  if (await page.getByLabel("Passphrase").isVisible()) {
    await page.getByLabel("Passphrase").fill(E2E_PASSPHRASE);
    await page.getByRole("button", { name: "Unlock" }).click();
  }
  await page.getByRole("searchbox", { name: "Search" }).fill("lighthouse almanac");
  await page.getByRole("button", { name: "Search" }).click();
  await page.getByRole("list", { name: "Titles found" }).getByRole("link", { name: "The Lighthouse Keeper's Almanac" }).click();
  await expect(page.getByRole("heading", { level: 2, name: "The Lighthouse Keeper's Almanac" })).toBeVisible();
}

async function openChapter(page: Page, name: string) {
  await openAlmanac(page);
  await page.getByRole("list", { name: "Chapter List" }).getByRole("link", { name }).click();
  await expect(text(page).getByText("[1.1]", { exact: false })).toBeAttached();
}

const text = (page: Page) => page.frameLocator('iframe[title="Chapter text"]');
const status = (page: Page) => page.getByRole("status", { name: "Where I am" });

/** "Page 4 of 31" as numbers. */
async function where(page: Page): Promise<{ page: number; of: number }> {
  const shown = (await status(page).textContent()) ?? "";
  const match = /Page (\d+) of (\d+)/.exec(shown);
  expect(match, `status reads "${shown}"`).not.toBeNull();
  return { page: Number(match![1]), of: Number(match![2]) };
}

/** The markers of the paragraphs I can see now, top-left first. */
function visibleParagraphs(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const frame = document.querySelector<HTMLIFrameElement>('iframe[title="Chapter text"]')!;
    const view = frame.contentWindow!;
    return [...frame.contentDocument!.querySelectorAll("p")]
      .filter((p) => [...p.getClientRects()].some((r) => r.right > 1 && r.left < view.innerWidth - 1 && r.bottom > 1 && r.top < view.innerHeight - 1))
      .map((p) => /^\[\d+\.\d+\]/.exec(p.textContent ?? "")?.[0])
      .filter((m): m is string => m !== undefined);
  });
}

async function expectStillVisible(page: Page, marker: string) {
  await expect.poll(() => visibleParagraphs(page), { message: `${marker} should still be in view` }).toContain(marker);
}

/** Waits until the Reading Position this action sets has reached the server. */
async function andSaved(page: Page, action: () => Promise<void>) {
  const saved = page.waitForResponse((r) => r.url().includes("/reading-position") && r.request().method() === "PUT");
  await action();
  await saved;
}

test("shows an EPUB Text Chapter in a sandboxed view with scripts disabled, paged to the screen", async ({ page }) => {
  await openChapter(page, "Chapter 1: Spring Tides");

  await expect(page.getByRole("heading", { name: "Chapter 1: Spring Tides" })).toBeVisible();
  await expect(page.getByText("Stand-in Library")).toBeVisible();
  const frame = page.locator('iframe[title="Chapter text"]');
  expect(await frame.getAttribute("sandbox")).not.toBeNull();
  expect(await frame.getAttribute("sandbox")).not.toContain("allow-scripts");
  await expect(text(page).getByRole("heading", { name: "Part 1" })).toBeVisible();
  await expect(text(page).getByRole("img", { name: "The lighthouse at dusk" })).toBeVisible();
  await expect(text(page).getByText("A script ran")).toHaveCount(0);

  await expect(status(page)).toHaveText(/Page 1 of \d+/);
  expect((await where(page)).of).toBeGreaterThan(5);
  expect(await visibleParagraphs(page)).toContain("[1.1]");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test("turns pages and keeps my place when the window, text size or font changes, and after a reload", async ({ page }) => {
  await openChapter(page, "Chapter 1: Spring Tides");
  for (let i = 0; i < 4; i++) await andSaved(page, () => page.getByRole("button", { name: "Next page" }).click());
  await andSaved(page, () => page.keyboard.press("ArrowRight"));
  await expect(status(page)).toHaveText(/Page 6 of/);
  const [marker] = await visibleParagraphs(page);
  expect(marker).toMatch(/^\[\d+\.\d+\]$/);
  expect(marker).not.toBe("[1.1]");
  const wide = await where(page);

  await page.setViewportSize({ width: 600, height: 800 });
  await expectStillVisible(page, marker!);
  await expect.poll(async () => (await where(page)).of).toBeGreaterThan(wide.of);

  await page.getByRole("button", { name: "Text settings" }).click();
  const size = page.getByRole("slider", { name: "Text size" });
  await size.fill("26");
  await expectStillVisible(page, marker!);
  await page.getByLabel("Font").selectOption("Georgia");
  await expectStillVisible(page, marker!);
  const narrow = await where(page);
  expect(narrow.of).toBeGreaterThan(wide.of);

  await page.reload();
  await expect(text(page).getByText(marker!, { exact: false })).toBeAttached();
  await expectStillVisible(page, marker!);
  await expect(status(page)).toHaveText(`Page ${narrow.page} of ${narrow.of}`);

  // Back to the defaults for the tests that follow.
  await page.getByRole("button", { name: "Text settings" }).click();
  await page.getByRole("slider", { name: "Text size" }).fill("18");
  await page.getByLabel("Font").selectOption("Literata");
  await expectStillVisible(page, marker!);
});

test("offers themes, spacing, margins and scrolling, synced to my other devices", async ({ page, browser }) => {
  await openChapter(page, "Chapter 1: Spring Tides");
  for (let i = 0; i < 3; i++) await andSaved(page, () => page.getByRole("button", { name: "Next page" }).click());
  const [marker] = await visibleParagraphs(page);
  expect(marker).not.toBe("[1.1]");
  const textColours = () =>
    page.evaluate(() => {
      const doc = document.querySelector<HTMLIFrameElement>('iframe[title="Chapter text"]')!.contentDocument!;
      const style = getComputedStyle(doc.querySelector("p")!);
      return { background: getComputedStyle(doc.body).backgroundColor, font: style.fontFamily, lineHeight: style.lineHeight };
    });
  const before = await textColours();
  expect(before.font).toContain("Literata");

  await page.getByRole("button", { name: "Text settings" }).click();
  await page.getByRole("radio", { name: "Sepia" }).check();
  await expect.poll(async () => (await textColours()).background).not.toBe(before.background);
  const sepia = (await textColours()).background;
  await page.getByRole("radio", { name: "Dark" }).check();
  await expect.poll(async () => (await textColours()).background).not.toBe(sepia);
  await page.getByRole("radio", { name: "Sepia" }).check();
  await page.getByRole("slider", { name: "Line spacing" }).fill("2");
  await expect.poll(async () => (await textColours()).lineHeight).not.toBe(before.lineHeight);
  await page.getByRole("slider", { name: "Margins" }).fill("4");
  await expectStillVisible(page, marker!);

  const saved = page.waitForResponse((r) => r.url().includes("/api/preferences") && r.request().method() === "PATCH");
  await page.getByRole("radio", { name: "Scrolling" }).check();
  await saved;
  await expectStillVisible(page, marker!);
  await expect(page.getByRole("button", { name: "Next page" })).toHaveCount(0);
  await expect(status(page)).toHaveText(/Page \d+ of \d+/);

  const otherDevice = await browser.newContext({ viewport: { width: 800, height: 900 } });
  const other = await otherDevice.newPage();
  await openChapter(other, "Chapter 1: Spring Tides");
  await other.getByRole("button", { name: "Text settings" }).click();
  await expect(other.getByRole("radio", { name: "Scrolling" })).toBeChecked();
  await expect(other.getByRole("radio", { name: "Sepia" })).toBeChecked();
  await expect(other.getByRole("slider", { name: "Line spacing" })).toHaveValue("2");
  await expect(other.getByRole("slider", { name: "Margins" })).toHaveValue("4");
  await expectStillVisible(other, marker!);
  await otherDevice.close();

  // Back to the defaults for the tests that follow.
  await page.getByRole("radio", { name: "Paged" }).check();
  await page.getByRole("radio", { name: "Light" }).check();
  await page.getByRole("slider", { name: "Line spacing" }).fill("1.5");
  await page.getByRole("slider", { name: "Margins" }).fill("2");
  await expectStillVisible(page, marker!);
});

test("keeps my place in scrolling mode across a reload, and marks the Chapter read at its end", async ({ page }) => {
  await openChapter(page, "Chapter 1: Spring Tides");
  await page.getByRole("button", { name: "Text settings" }).click();
  await page.getByRole("radio", { name: "Scrolling" }).check();
  await page.getByRole("button", { name: "Text settings" }).click();

  await andSaved(page, () => page.locator('iframe[title="Chapter text"]').hover().then(() => page.mouse.wheel(0, 2500)));
  const [marker] = await visibleParagraphs(page);
  await page.reload();
  await expect(text(page).getByText("[1.1]", { exact: false })).toBeAttached();
  await expectStillVisible(page, marker!);

  await expect(page.getByRole("link", { name: "Next Chapter" })).toHaveCount(0);
  await andSaved(page, () => page.locator('iframe[title="Chapter text"]').hover().then(() => page.mouse.wheel(0, 1e6)));
  await expect(page.getByRole("link", { name: "Next Chapter" })).toBeVisible();
  await page.getByRole("link", { name: "Next Chapter" }).click();
  await expect(page.getByRole("heading", { name: "Chapter 2: Autumn Fogs" })).toBeVisible();

  await page.getByRole("link", { name: "The Lighthouse Keeper's Almanac" }).click();
  const row = (name: string) => page.getByRole("list", { name: "Chapter List" }).getByRole("listitem").filter({ hasText: name });
  await expect(row("Chapter 1").getByText("Read", { exact: true })).toBeVisible();
  await expect(row("Chapter 2").getByText("Read", { exact: true })).toHaveCount(0);

  // Back to paged for anyone after.
  await row("Chapter 2").getByRole("link", { name: /Chapter 2/ }).click();
  await page.getByRole("button", { name: "Text settings" }).click();
  const saved = page.waitForResponse((r) => r.url().includes("/api/preferences") && r.request().method() === "PATCH");
  await page.getByRole("radio", { name: "Paged" }).check();
  await saved;
});
