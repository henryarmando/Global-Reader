// What the Chapter List says when nothing is readable in my languages, with the
// stand-in Manga "Coral Dragon", modelled on Ruri Dragon: in English only on
// official platforms (Chapters 1-4 on MANGA Plus, 1-2 on VIZ); readable here in
// Vietnamese (Chapters 1-4), French (1-2) and Spanish (only Chapter 5).
// Reserved for this spec and for Chapters that exist only in other languages.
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
  await expect(page.getByRole("checkbox", { name: "Show official links" })).not.toBeChecked();
  await expect(chapterList(page)).toHaveCount(0);
});

test("adds a language in one click, and the Chapter List fills in", async ({ page }) => {
  await openCoralDragon(page);
  await nothingReadable(page).getByRole("button", { name: "Vietnamese (4)" }).click();

  await expect(page.getByRole("group", { name: "My languages" }).getByText("Vietnamese", { exact: true })).toBeVisible();
  await expect(nothingReadable(page)).toHaveCount(0);
  const rows = chapterList(page).getByRole("link", { name: /^Chapter \d/ });
  await expect(rows).toHaveText(["Chapter 1", "Chapter 2", "Chapter 3", "Chapter 4"]);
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
});
