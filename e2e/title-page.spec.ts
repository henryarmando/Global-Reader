import type { Page } from "@playwright/test";
import { expect, test } from "./support/own-server";
import { E2E_PASSPHRASE } from "./support/passphrase";

async function openMagusManga(page: Page) {
  await page.goto("/");
  await page.getByLabel("Passphrase").fill(E2E_PASSPHRASE);
  await page.getByRole("button", { name: "Unlock" }).click();
  await page.getByRole("searchbox", { name: "Search" }).fill("magus");
  await page.getByRole("button", { name: "Search" }).click();
  await page
    .getByRole("list", { name: "Titles found" })
    .getByRole("listitem")
    .filter({ hasText: "Manga" })
    .getByRole("link", { name: "The Ancient Magus' Bride" })
    .click();
  await expect(page.getByRole("heading", { level: 2, name: "The Ancient Magus' Bride" })).toBeVisible();
}

const chapterRows = (page: Page) => page.getByRole("list", { name: "Chapter List" }).getByRole("listitem");

test("opening a search result shows the Title page and its Chapter List", async ({ page }) => {
  await openMagusManga(page);

  await expect(page.getByRole("img", { name: "Cover of The Ancient Magus' Bride" })).toBeVisible();
  await expect(page.getByText("A girl with nothing left is bought by a mage")).toBeVisible();
  const facts = page.getByRole("region", { name: "About this Title" });
  await expect(facts).toContainText("Kore Yamazaki");
  await expect(facts).toContainText("Fantasy, Romance");
  await expect(facts).toContainText("Ongoing");
  await expect(facts).toContainText("Safe");
  await expect(facts).toContainText("Stand-in Library");

  await expect(page.getByRole("heading", { name: "Volume 1" })).toBeVisible();
  await expect(chapterRows(page)).toHaveCount(2);
  await expect(chapterRows(page).first()).toContainText("Chapter 1");
  await expect(chapterRows(page).first()).toContainText("Hearth Scans");
  await expect(chapterRows(page).first()).toContainText("Stand-in Library");

  await page.getByRole("combobox", { name: "Sort" }).selectOption("newest");
  await expect(chapterRows(page).first()).toContainText("Chapter 2");

  // Reloading keeps the Title page.
  await page.reload();
  await expect(page.getByRole("heading", { level: 2, name: "The Ancient Magus' Bride" })).toBeVisible();
});

test("filters by language and picks another Release, which makes its group preferred", async ({ page }) => {
  await openMagusManga(page);
  await page.getByRole("button", { name: "Add language" }).click();
  await page.getByRole("checkbox", { name: "Spanish", exact: true }).check();
  await page.keyboard.press("Escape");
  const first = chapterRows(page).first();
  await expect(first).toContainText("Lumbre");
  // Chapter 2 is only in Hearth Scans, so the chosen group changes there.
  await expect(chapterRows(page).nth(1).getByText("New group")).toBeVisible();

  await first.getByRole("button", { name: "Other Releases" }).click();
  const others = first.getByRole("list", { name: "Other Releases of Chapter 1" });
  await expect(others).toContainText("Hearth Scans");
  await expect(others).toContainText("en");
  await others.getByRole("button", { name: /Choose Hearth Scans/ }).click();

  await expect(first).toContainText("Hearth Scans");
  await expect(first.getByText("Lumbre")).toHaveCount(0);
  await expect(page.getByText("New group")).toHaveCount(0);

  // My languages are synced: a reload keeps Spanish selected.
  await page.reload();
  await expect(page.getByRole("group", { name: "My languages" }).getByText("Spanish", { exact: true })).toBeVisible();
});

test("names each Source once, even when a Title has two Listings on it", async ({ page }) => {
  // Stand-in Book "The Salt Road" has two editions (Listings) on the stand-in Source.
  await page.goto("/");
  await page.getByLabel("Passphrase").fill(E2E_PASSPHRASE);
  await page.getByRole("button", { name: "Unlock" }).click();
  await page.getByRole("searchbox", { name: "Search" }).fill("salt road");
  await page.getByRole("button", { name: "Search" }).click();
  const result = page.getByRole("list", { name: "Titles found" }).getByRole("listitem");
  await expect(result).toHaveCount(1);
  await expect(result).toContainText("Stand-in Library");
  await expect(result).not.toContainText("Stand-in Library · Stand-in Library");

  await result.getByRole("link", { name: "The Salt Road" }).click();
  const facts = page.getByRole("region", { name: "About this Title" });
  await expect(facts.getByText("Stand-in Library", { exact: true })).toBeVisible();
});

// Stand-in Manga "Many Rivers": Chapters 1-4 in English by Ferry Scans and Reed Group,
// Chapter 1 in sixteen more languages by World Ink. Reserved for these filter tests.
async function openManyRivers(page: Page) {
  await page.goto("/");
  await page.getByLabel("Passphrase").fill(E2E_PASSPHRASE);
  await page.getByRole("button", { name: "Unlock" }).click();
  await page.getByRole("searchbox", { name: "Search" }).fill("many rivers");
  await page.getByRole("button", { name: "Search" }).click();
  await page.getByRole("list", { name: "Titles found" }).getByRole("link", { name: "Many Rivers" }).click();
  await expect(page.getByRole("heading", { level: 2, name: "Many Rivers" })).toBeVisible();
}

for (const { device, width, height } of [
  { device: "desktop", width: 1280, height: 800 },
  { device: "phone", width: 375, height: 740 },
]) {
  test(`keeps the language filter compact on a ${device}, naming languages in words`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await openManyRivers(page);
    const languages = page.getByRole("group", { name: "My languages" });
    await expect(languages.getByText("English", { exact: true })).toBeVisible();
    // Only my languages show until I ask for the others.
    await expect(page.getByRole("checkbox", { name: "Swedish" })).toBeHidden();

    await languages.getByRole("button", { name: "Add language" }).click();
    await page.getByRole("checkbox", { name: "Latin American Spanish" }).check();
    await expect(page.getByRole("checkbox", { name: "Bulgarian" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("checkbox", { name: "Bulgarian" })).toBeHidden();

    await expect(languages.getByText("Latin American Spanish", { exact: true })).toBeVisible();
    await expect(chapterRows(page).first()).toContainText("World Ink");
    // Nothing runs off the side of the page.
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);

    await languages.getByRole("button", { name: "Remove Latin American Spanish" }).click();
    await expect(languages.getByText("Latin American Spanish", { exact: true })).toHaveCount(0);
    await expect(chapterRows(page).first()).not.toContainText("World Ink");
  });
}

test("choosing a Scanlation Group shows that group's Chapters and keeps every filter option", async ({ page }) => {
  await openManyRivers(page);
  const group = page.getByRole("combobox", { name: "Scanlation Group" });

  await group.selectOption({ label: "Reed Group" });
  await expect(chapterRows(page)).toHaveCount(3);
  await expect(chapterRows(page).nth(2)).toContainText("Chapter 4");
  for (const row of await chapterRows(page).all()) await expect(row).toContainText("Reed Group");
  await expect(group).toHaveValue("g-reed");
  await expect(group.getByRole("option")).toHaveText(["All groups", "Ferry Scans", "Reed Group", "World Ink"]);
  await expect(page.getByText("didn't answer")).toHaveCount(0);

  await group.selectOption({ label: "Ferry Scans" });
  await expect(chapterRows(page)).toHaveCount(3);
  await expect(chapterRows(page).nth(2)).toContainText("Chapter 3");
  await expect(group).toHaveValue("g-ferry");
});

test("a Chapter List that fails to refresh keeps the list and filter options it had", async ({ page }) => {
  await openManyRivers(page);
  const group = page.getByRole("combobox", { name: "Scanlation Group" });
  await expect(chapterRows(page)).toHaveCount(4);

  await page.route("**/chapters?**", (route) => route.fulfill({ status: 502, json: { error: "No Source of this Title answered; try again later" } }));
  await group.selectOption({ label: "Reed Group" });
  await expect(page.getByRole("alert")).toContainText("couldn't be updated");
  await expect(chapterRows(page)).toHaveCount(4);
  await expect(group).toHaveValue("g-reed");
  await expect(group.getByRole("option")).toHaveText(["All groups", "Ferry Scans", "Reed Group", "World Ink"]);
  await expect(page.getByRole("group", { name: "My languages" }).getByText("English", { exact: true })).toBeVisible();

  await page.unroute("**/chapters?**");
  await group.selectOption({ label: "Ferry Scans" });
  await expect(chapterRows(page)).toHaveCount(3);
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("asks for the Chapter List at the same time as the Title's details, and only once", async ({ page }) => {
  // The details answer is held back until the Chapter List has been asked for:
  // a page that waited for the details first would never ask.
  let letDetailsThrough = () => {};
  const detailsHeld = new Promise<void>((resolve) => (letDetailsThrough = resolve));
  await page.route(/\/api\/titles\/[^/?]+$/, async (route) => {
    await detailsHeld;
    await route.continue();
  });
  const chapterRequests: string[] = [];
  page.on("request", (request) => {
    if (/\/api\/titles\/[^/?]+\/chapters\?/.test(request.url())) chapterRequests.push(request.url());
  });

  await page.goto("/");
  await page.getByLabel("Passphrase").fill(E2E_PASSPHRASE);
  await page.getByRole("button", { name: "Unlock" }).click();
  await page.getByRole("searchbox", { name: "Search" }).fill("magus");
  await page.getByRole("button", { name: "Search" }).click();
  const chaptersAsked = page.waitForRequest(/\/api\/titles\/[^/?]+\/chapters\?/);
  await page
    .getByRole("list", { name: "Titles found" })
    .getByRole("listitem")
    .filter({ hasText: "Manga" })
    .getByRole("link", { name: "The Ancient Magus' Bride" })
    .click();
  await chaptersAsked;
  await expect(page.getByRole("heading", { level: 2, name: "The Ancient Magus' Bride" })).toHaveCount(0);

  letDetailsThrough();
  await expect(page.getByRole("heading", { level: 2, name: "The Ancient Magus' Bride" })).toBeVisible();
  await expect(chapterRows(page)).toHaveCount(2);
  expect(chapterRequests).toHaveLength(1);
});
