// What the Chapter List says when nothing is readable in my languages, with the
// stand-in Manga "Coral Dragon", modelled on Ruri Dragon: in English only on
// official platforms (Chapters 1-4 on MANGA Plus, 1-2 on VIZ); readable here in
// Vietnamese (Chapters 1-4), French (1-2) and Spanish (only Chapter 5). Chapters 1-4
// are Volume 1, Chapter 5 Volume 2.
// Reserved for this spec: nothing readable in my languages, and Chapters only in
// other languages (Chapter 5, read in Vietnamese).
import type { Page } from "@playwright/test";
import { expect, test } from "./support/own-server";
import { E2E_PASSPHRASE } from "./support/passphrase";

async function openCoralDragon(page: Page) {
  // Official platforms are outside the app: never reach them from tests.
  await page.context().route("https://example.org/**", (route) => route.fulfill({ body: "Official", contentType: "text/plain" }));
  await page.goto("/");
  await page.getByLabel("Passphrase").fill(E2E_PASSPHRASE);
  await page.getByRole("button", { name: "Unlock" }).click();
  await page.getByRole("searchbox", { name: "Search" }).fill("coral dragon");
  await page.getByRole("button", { name: "Search" }).click();
  await page.getByRole("list", { name: "Titles found" }).getByRole("link", { name: "Coral Dragon", exact: true }).click();
  await expect(page.getByRole("heading", { level: 2, name: "Coral Dragon" })).toBeVisible();
}

const nothingReadable = (page: Page) => page.getByRole("region", { name: "Nothing readable in my languages" });
const chapterList = (page: Page) => page.getByRole("list", { name: "Chapter List" });

const chapterRow = (page: Page, name: string) =>
  chapterList(page)
    .getByRole("listitem")
    .filter({ has: page.getByRole("link", { name, exact: true }) });

const otherLanguageRow = (page: Page, name: string) =>
  chapterList(page).getByRole("listitem").filter({ hasText: new RegExp(`^${name}(?!\\d)`) });

/** Coral Dragon read in English and Vietnamese: Chapters 1-4 readable, Chapter 5 only in Spanish. */
async function readInVietnamese(page: Page) {
  await openCoralDragon(page);
  await nothingReadable(page).getByRole("button", { name: "Vietnamese (4)" }).click();
  await expect(chapterRow(page, "Chapter 4")).toContainText("Rong Scans");
}

test("says no English Chapters are readable here, where they are readable, and where English is official", async ({ page }) => {
  await openCoralDragon(page);
  const message = nothingReadable(page);
  await expect(message).toContainText("No English Chapters readable here.");
  await expect(message.getByRole("list", { name: "Readable in" }).getByRole("button")).toHaveText([
    "Vietnamese (4)",
    "French (2)",
    "Spanish (1)",
  ]);
  await expect(message).toContainText("Official in English on MANGA Plus / VIZ");
  // The note names the platforms only: it is no link (ADR 0008), so it shows no link arrow either.
  await expect(message).not.toContainText("↗");
  await expect(message.getByRole("link")).toHaveCount(0);
  await expect(page.getByRole("checkbox", { name: "Show official links" })).not.toBeChecked();
  // Each Chapter is still listed, by the languages it is readable in, with nothing to read here.
  await expect(chapterList(page).getByRole("listitem")).toHaveText([
    /^Chapter 1\s*Only in French \/ Vietnamese/,
    /^Chapter 2\s*Only in French \/ Vietnamese/,
    /^Chapter 3\s*Only in Vietnamese/,
    /^Chapter 4\s*Only in Vietnamese/,
    /^Chapter 5\s*Only in Spanish/,
  ]);
  await expect(chapterList(page).getByRole("link")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Download unread" })).toHaveCount(0);
});

test("adds a language in one click, and the Chapter List fills in", async ({ page }) => {
  await openCoralDragon(page);
  await nothingReadable(page).getByRole("button", { name: "Vietnamese (4)" }).click();

  await expect(page.getByRole("group", { name: "My languages" }).getByText("Vietnamese", { exact: true })).toBeVisible();
  await expect(nothingReadable(page)).toHaveCount(0);
  const rows = chapterList(page).getByRole("link", { name: /^Chapter \d/ });
  await expect(rows).toHaveText(["Chapter 1", "Chapter 2", "Chapter 3", "Chapter 4"]);
  await expect(otherLanguageRow(page, "Chapter 5")).toContainText("Only in Spanish");
  await expect(chapterList(page)).toContainText("Rong Scans");

  // My languages are synced: the next visit keeps Vietnamese.
  await page.reload();
  await expect(chapterList(page)).toContainText("Rong Scans");
});

test("counts Chapters only on an official platform while official links are shown, so English has Chapters", async ({ page }) => {
  await openCoralDragon(page);
  await page.getByRole("checkbox", { name: "Show official links" }).check();
  await expect(chapterList(page)).toContainText("MANGA Plus");
  await expect(nothingReadable(page)).toHaveCount(0);
  // Still nothing to download: every English Chapter is read on its platform.
  await expect(page.getByRole("button", { name: "Download unread" })).toHaveCount(0);
  await expect(page.getByRole("combobox", { name: "From Chapter" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Download Volume/ })).toHaveCount(0);
});

test("offers to download a Volume only when it has a Chapter readable in my languages", async ({ page }) => {
  await readInVietnamese(page);
  await expect(page.getByRole("button", { name: "Download Volume 1" })).toBeVisible();
  // Volume 2 is only Chapter 5, only in Spanish.
  await expect(page.getByRole("heading", { name: "Volume 2" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Download Volume 2" })).toHaveCount(0);
});

test("filtering by a Scanlation Group with no Chapters in my languages says so, not that nothing is readable", async ({ page }) => {
  await readInVietnamese(page);
  await page.getByRole("combobox", { name: "Scanlation Group" }).selectOption({ label: "Coral Scans ES" });
  await expect(page.getByText("Coral Scans ES has no Chapters in English or Vietnamese.")).toBeVisible();
  await expect(nothingReadable(page)).toHaveCount(0);
  await expect(page.getByText(/Chapters readable here/)).toHaveCount(0);
});

test("a Chapter only in another language is its own row, and adding that language in one click makes it readable", async ({ page }) => {
  await readInVietnamese(page);
  const five = otherLanguageRow(page, "Chapter 5");
  await expect(five).toContainText("Only in Spanish");
  await expect(five).not.toContainText("No Source has this Chapter");
  await expect(five.getByRole("link")).toHaveCount(0);
  await expect(five.getByRole("button", { name: /Download/ })).toHaveCount(0);

  await five.getByRole("button", { name: "Add Spanish" }).click();
  await expect(page.getByRole("group", { name: "My languages" }).getByText("Spanish", { exact: true })).toBeVisible();
  await expect(chapterRow(page, "Chapter 5").getByRole("link", { name: "Chapter 5", exact: true })).toHaveAttribute(
    "href",
    /\/read\/stand-in\/coral-5-es$/,
  );
  await expect(chapterRow(page, "Chapter 5")).toContainText("Coral Scans ES");
});

test("lays out an other-language row's Chapter name and label apart, as on other rows", async ({ page }) => {
  await readInVietnamese(page);
  const five = otherLanguageRow(page, "Chapter 5");
  const name = (await five.getByText("Chapter 5", { exact: true }).boundingBox())!;
  const label = (await five.getByText("Only in Spanish", { exact: true }).boundingBox())!;
  expect(label.x).toBeGreaterThan(name.x + name.width);
});

test("Download unread downloads the Chapters readable in my languages, not one only in another language", async ({ page }) => {
  await readInVietnamese(page);
  await page.getByRole("button", { name: "Download unread" }).click();
  for (const n of [1, 2, 3, 4]) {
    await expect(chapterRow(page, `Chapter ${n}`).getByText("Downloaded", { exact: true })).toBeVisible();
  }
  await expect(otherLanguageRow(page, "Chapter 5")).not.toContainText("Downloaded");
});

test("the last Chapter readable in my languages has no next Chapter, though a later one is in another language", async ({ page }) => {
  await readInVietnamese(page);
  await chapterRow(page, "Chapter 4").getByRole("link", { name: "Chapter 4", exact: true }).click();
  await expect(page.getByText("Page 1 of 2")).toBeVisible();
  await page.getByRole("button", { name: "Next page" }).click();
  await expect(page.getByText("Page 2 of 2")).toBeVisible();
  await expect(page.getByText("This is the last Chapter so far.")).toBeVisible();
  await expect(page.getByRole("link", { name: /Next Chapter/ })).toHaveCount(0);
  // Nothing to carry on into: going on past the last page stays here.
  await expect(page.getByRole("button", { name: "Next page" })).toBeDisabled();
});
