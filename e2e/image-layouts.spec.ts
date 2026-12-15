// The image reader's layouts, page order and zoom. Uses its own stand-in Titles,
// "Ink Garden" (Manga, 6 pages) and "Rooftop Strip" (Manhwa, 4 pages), and puts the
// shared reader settings back to their defaults when done.
import { expect, test, type Page } from "@playwright/test";
import { DEFAULT_PREFERENCES } from "@global-reader/domain";
import { E2E_PASSPHRASE } from "./support/passphrase";

async function unlock(page: Page) {
  await page.goto("/");
  await page.getByLabel("Passphrase").fill(E2E_PASSPHRASE);
  await page.getByRole("button", { name: "Unlock" }).click();
  await expect(page.getByRole("searchbox", { name: "Search" })).toBeVisible();
}

/** Opens Chapter 1 of a Title from search; unlocks the device first if it needs it. */
async function readChapterOne(page: Page, title: string) {
  if (page.url() === "about:blank") await unlock(page);
  else await page.goto("/");
  await page.getByRole("searchbox", { name: "Search" }).fill(title);
  await page.getByRole("button", { name: "Search" }).click();
  await page.getByRole("list", { name: "Titles found" }).getByRole("link", { name: title }).click();
  await page
    .getByRole("list", { name: "Chapter List" })
    .getByRole("listitem")
    .filter({ hasText: "Chapter 1" })
    .getByRole("link", { name: "Chapter 1" })
    .click();
  await expect(page.getByRole("heading", { name: "Chapter 1" })).toBeVisible();
}

/** Waits until a settings change has reached the server. */
async function choose(page: Page, label: string, option: string) {
  const saved = page.waitForResponse((r) => r.url().endsWith("/api/preferences") && r.request().method() === "PATCH");
  await page.getByLabel(label).selectOption({ label: option });
  await saved;
}

const x = async (page: Page, name: string) => (await page.getByRole("button", { name, exact: true }).boundingBox())!.x;

test.afterAll(async ({ request }) => {
  const { token } = await (await request.post("/api/session", { data: { passphrase: E2E_PASSPHRASE } })).json();
  const { imageLayout, pageFit, spreadInLandscape, readingDirections } = DEFAULT_PREFERENCES;
  await request.patch("/api/preferences", {
    headers: { authorization: `Bearer ${token}` },
    data: { imageLayout, pageFit, spreadInLandscape, readingDirections },
  });
});

test("Manga reads right to left, other Media Types left to right, and the order can be switched per Title", async ({
  page,
}) => {
  await readChapterOne(page, "Ink Garden");
  await expect(page.getByLabel("Page order")).toHaveValue("rtl");
  expect(await x(page, "Next page")).toBeLessThan(await x(page, "Previous page"));
  await page.keyboard.press("ArrowLeft");
  await expect(page.getByText("Page 2 of 6")).toBeVisible();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByText("Page 1 of 6")).toBeVisible();

  await choose(page, "Page order", "Left to right");
  expect(await x(page, "Next page")).toBeGreaterThan(await x(page, "Previous page"));
  await page.keyboard.press("ArrowRight");
  await expect(page.getByText("Page 2 of 6")).toBeVisible();

  await page.reload();
  await expect(page.getByLabel("Page order")).toHaveValue("ltr");

  await readChapterOne(page, "Rooftop Strip");
  await expect(page.getByLabel("Page order")).toHaveValue("ltr");
});

const pageImage = (page: Page, n: number) => page.getByRole("img", { name: `Page ${n}`, exact: true });

/** Turns a page and waits until the Reading Position it sets has reached the server. */
async function turn(page: Page, button: "Next page" | "Previous page") {
  const saved = page.waitForResponse((r) => r.url().includes("/reading-position") && r.request().method() === "PUT");
  await page.getByRole("button", { name: button, exact: true }).click();
  await saved;
}

test("a two-page spread shows the cover alone, then facing pages in the Title's page order", async ({ page, browser }) => {
  // Continues from the previous test: Ink Garden on page 2.
  await readChapterOne(page, "Ink Garden");
  await choose(page, "Page order", "Right to left");
  await choose(page, "Layout", "Two-page spread");

  await expect(page.getByText("Pages 2–3 of 6")).toBeVisible();
  expect((await pageImage(page, 3).boundingBox())!.x).toBeLessThan((await pageImage(page, 2).boundingBox())!.x);
  await turn(page, "Previous page");
  await expect(page.getByText("Page 1 of 6")).toBeVisible();
  await expect(pageImage(page, 2)).toHaveCount(0);
  await turn(page, "Next page");
  await turn(page, "Next page");
  await expect(page.getByText("Pages 4–5 of 6")).toBeVisible();

  await choose(page, "Page order", "Left to right");
  expect((await pageImage(page, 5).boundingBox())!.x).toBeGreaterThan((await pageImage(page, 4).boundingBox())!.x);
  await turn(page, "Next page");
  await expect(page.getByText("Page 6 of 6")).toBeVisible();
  await expect(page.getByText("This is the last Chapter so far.")).toBeVisible();

  const otherDevice = await browser.newContext();
  const other = await otherDevice.newPage();
  await readChapterOne(other, "Ink Garden");
  await expect(other.getByLabel("Layout")).toHaveValue("spread");
  await expect(other.getByText("Page 6 of 6")).toBeVisible();
  await expect(other.getByText("Pages 4–5 of 6")).toHaveCount(0);
  await other.keyboard.press("ArrowLeft");
  await expect(other.getByText("Pages 4–5 of 6")).toBeVisible();
  await otherDevice.close();
});

test("vertical scroll shows every page in one strip and remembers the page in view", async ({ page }) => {
  await readChapterOne(page, "Rooftop Strip");
  await choose(page, "Layout", "Vertical scroll");
  await expect(page.getByRole("button", { name: "Next page" })).toHaveCount(0);
  for (const n of [1, 2, 3, 4]) await expect(pageImage(page, n)).toBeAttached();
  expect((await pageImage(page, 2).boundingBox())!.y).toBeGreaterThan((await pageImage(page, 1).boundingBox())!.y);

  const saved = page.waitForResponse((r) => r.url().includes("/reading-position") && r.request().method() === "PUT");
  await pageImage(page, 3).scrollIntoViewIfNeeded();
  await page.mouse.wheel(0, 50);
  await expect(page.getByText("Page 3 of 4")).toBeVisible();
  await saved;

  await page.reload();
  await expect(page.getByText("Page 3 of 4")).toBeVisible();
  await expect(pageImage(page, 3)).toBeInViewport({ ratio: 0.5 });
  await expect(page.getByText("This is the last Chapter so far.")).toBeAttached();
});

const shownPage = (page: Page) => page.getByRole("region", { name: "Pages" }).getByRole("img").first();
const size = async (page: Page) => (await shownPage(page).boundingBox())!;

test("pages fit to the width or the height of the reader", async ({ page }) => {
  await readChapterOne(page, "Ink Garden");
  await choose(page, "Layout", "Single page");
  await choose(page, "Fit", "Fit height");
  const viewportSize = page.viewportSize()!;
  const tall = await size(page);
  expect(tall.height).toBeLessThanOrEqual(viewportSize.height);
  expect(tall.height).toBeGreaterThan(viewportSize.height * 0.6);

  await choose(page, "Fit", "Fit width");
  const wide = await size(page);
  const reader = (await page.getByRole("region", { name: "Pages" }).boundingBox())!;
  expect(wide.width).toBeGreaterThan(reader.width - 30);
  expect(wide.height).toBeGreaterThan(viewportSize.height);
});

test("zooms with buttons, keys, Ctrl + wheel, double-click, double-tap and pinch", async ({ page, browser }) => {
  await readChapterOne(page, "Ink Garden");
  await choose(page, "Fit", "Fit height");
  const fitted = (await size(page)).height;
  const zoomedBy = async (p: Page) => (await size(p)).height / fitted;

  await page.getByRole("button", { name: "Zoom in" }).click();
  await expect(page.getByText("Zoom 125%")).toBeVisible();
  expect(await zoomedBy(page)).toBeCloseTo(1.25, 1);
  await page.keyboard.press("+");
  await expect(page.getByText("Zoom 156%")).toBeVisible();
  await page.keyboard.press("-");
  await page.keyboard.press("-");
  await expect(page.getByText("Zoom 100%")).toBeVisible();

  await shownPage(page).hover();
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, -200);
  await page.keyboard.up("Control");
  await expect(page.getByText("Zoom 100%")).toHaveCount(0);
  expect(await zoomedBy(page)).toBeGreaterThan(1.5);
  await page.keyboard.press("0");
  await expect(page.getByText("Zoom 100%")).toBeVisible();

  await shownPage(page).dblclick();
  await expect(page.getByText("Zoom 200%")).toBeVisible();
  expect(await zoomedBy(page)).toBeCloseTo(2, 1);
  await shownPage(page).dblclick();
  await expect(page.getByText("Zoom 100%")).toBeVisible();

  const phone = await browser.newContext({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });
  const touch = await phone.newPage();
  await readChapterOne(touch, "Ink Garden");
  const pagesRegion = touch.getByRole("region", { name: "Pages" });
  const box = (await pagesRegion.boundingBox())!;
  const centre = { x: box.x + box.width / 2, y: box.y + Math.min(box.height, 300) / 2 };
  await touch.touchscreen.tap(centre.x, centre.y);
  await touch.touchscreen.tap(centre.x, centre.y);
  await expect(touch.getByText("Zoom 200%")).toBeVisible();
  await touch.keyboard.press("0");
  await expect(touch.getByText("Zoom 100%")).toBeVisible();

  // Pinch: two fingers moving apart to twice their distance.
  const finger = (id: number, dx: number, type: string) =>
    pagesRegion.dispatchEvent(type, {
      pointerId: id,
      pointerType: "touch",
      isPrimary: id === 1,
      clientX: centre.x + dx,
      clientY: centre.y,
      bubbles: true,
    });
  await finger(1, -40, "pointerdown");
  await finger(2, 40, "pointerdown");
  await finger(1, -60, "pointermove");
  await finger(2, 80, "pointermove");
  await finger(1, -80, "pointermove");
  await finger(1, -80, "pointerup");
  await finger(2, 80, "pointerup");
  await expect(touch.getByText("Zoom 200%")).toBeVisible();
  await phone.close();
});

test("turning a touch device to landscape shows a two-page spread, unless that is turned off", async ({ browser }) => {
  const phone = await browser.newContext({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });
  const page = await phone.newPage();
  await readChapterOne(page, "Ink Garden");
  await choose(page, "Layout", "Single page");
  for (let i = 0; i < 6 && (await page.getByRole("button", { name: "Previous page" }).isEnabled()); i++) {
    await turn(page, "Previous page");
  }
  await turn(page, "Next page");
  await turn(page, "Next page");
  const portrait = "Page 3 of 6";
  await expect(page.getByText(portrait)).toBeVisible();
  const pair = "Pages 2–3 of 6";

  await page.setViewportSize({ width: 844, height: 390 });
  await expect(page.getByText(pair)).toBeVisible();
  await expect(page.getByLabel("Layout")).toHaveValue("single");

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByText(portrait)).toBeVisible();

  const saved = page.waitForResponse((r) => r.url().endsWith("/api/preferences") && r.request().method() === "PATCH");
  await page.getByLabel("Two pages in landscape").uncheck();
  await saved;
  await page.setViewportSize({ width: 844, height: 390 });
  await expect(page.getByText(portrait)).toBeVisible();
  await phone.close();
});
