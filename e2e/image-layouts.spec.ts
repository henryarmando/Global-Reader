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
