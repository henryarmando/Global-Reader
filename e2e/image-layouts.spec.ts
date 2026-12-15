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
  await page.getByRole("list", { name: "Results" }).getByRole("link", { name: title }).click();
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
