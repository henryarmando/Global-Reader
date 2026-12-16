// External Releases, read only on an official platform, with the stand-in Manga
// "Signal Fire": Chapters 1 and 2 by Ember Scans (readable here) and by "Official"
// on MANGA Plus; Chapter 3 only on MANGA Plus; Chapter 4 by Ember Scans. Official
// links are hidden unless "Show official links" is on (ADR 0007). Reserved for this spec.
import type { Locator, Page } from "@playwright/test";
import { expect, test } from "./support/own-server";
import { E2E_PASSPHRASE } from "./support/passphrase";

const PLATFORM = "https://example.org/manga-plus/signal-fire/";

async function openSignalFire(page: Page) {
  // The official platform is outside the app: never reach it from tests.
  await page.context().route(`${PLATFORM}**`, (route) => route.fulfill({ body: "MANGA Plus", contentType: "text/plain" }));
  await page.goto("/");
  await page.getByLabel("Passphrase").fill(E2E_PASSPHRASE);
  await page.getByRole("button", { name: "Unlock" }).click();
  await page.getByRole("searchbox", { name: "Search" }).fill("signal fire");
  await page.getByRole("button", { name: "Search" }).click();
  await page.getByRole("list", { name: "Titles found" }).getByRole("link", { name: "Signal Fire", exact: true }).click();
  await expect(page.getByRole("heading", { level: 2, name: "Signal Fire" })).toBeVisible();
}

const chapterList = (page: Page) => page.getByRole("list", { name: "Chapter List" });

const chapterRow = (page: Page, name: string) =>
  chapterList(page)
    .getByRole("listitem")
    .filter({ has: page.getByRole("link", { name: new RegExp(`^${name}( |$)`) }) });

const rowNamed = (page: Page, name: string) =>
  chapterList(page).getByRole("listitem").filter({ hasText: new RegExp(`^${name}(?!\\d)`) });

async function showOfficialLinks(page: Page, on: boolean) {
  const toggle = page.getByRole("checkbox", { name: "Show official links" });
  await (on ? toggle.check() : toggle.uncheck());
}

test("by default official links are hidden: Releases readable here are chosen and a Chapter only on an official platform is a Gap saying so", async ({
  page,
}) => {
  await openSignalFire(page);
  await expect(page.getByRole("checkbox", { name: "Show official links" })).not.toBeChecked();

  for (const n of [1, 2, 4]) {
    const row = chapterRow(page, `Chapter ${n}`);
    await expect(row).toContainText("Ember Scans");
    await expect(row.getByRole("link", { name: `Chapter ${n}`, exact: true })).toHaveAttribute(
      "href",
      new RegExp(`/read/stand-in/signal-${n}-en$`),
    );
    await expect(row.getByRole("button", { name: `Download Chapter ${n}` })).toBeEnabled();
  }
  await expect(rowNamed(page, "Chapter 3")).toContainText("Not readable here (official only)");
  await expect(rowNamed(page, "Chapter 3")).not.toContainText("No Source has this Chapter");
  await expect(chapterList(page)).not.toContainText("MANGA Plus");
  await expect(chapterList(page)).not.toContainText("New group");
  await expect(chapterRow(page, "Chapter 1").getByRole("button", { name: "Other Releases" })).toHaveCount(0);
  await expect(page.getByRole("combobox", { name: "Scanlation Group" }).getByRole("option", { name: "Official" })).toHaveCount(0);
});

test("Download works on every row readable here", async ({ page }) => {
  await openSignalFire(page);
  await page.getByRole("button", { name: "Download unread" }).click();
  for (const n of [1, 2, 4]) {
    await expect(chapterRow(page, `Chapter ${n}`).getByText("Downloaded", { exact: true })).toBeVisible();
  }
});

test("with official links on, a Chapter only on an official platform links out, and Releases readable here are still chosen", async ({
  page,
}) => {
  await openSignalFire(page);
  await showOfficialLinks(page, true);

  const three = rowNamed(page, "Chapter 3");
  const link = three.getByRole("link", { name: "Only on MANGA Plus" });
  await expect(link).toHaveAttribute("href", `${PLATFORM}3`);
  await expect(link).toHaveAttribute("target", "_blank");
  await expect(three.getByRole("button", { name: /Download/ })).toHaveCount(0);

  // Chapter 2 is newer on MANGA Plus, but readable here from Ember Scans: that one is chosen.
  const two = chapterRow(page, "Chapter 2");
  await expect(two.getByRole("link", { name: "Chapter 2", exact: true })).toHaveAttribute("href", /\/read\/stand-in\/signal-2-en$/);
  await two.getByRole("button", { name: "Other Releases" }).click();
  const others = two.getByRole("list", { name: "Other Releases of Chapter 2" });
  await expect(others).toContainText("Read on MANGA Plus");
  await expect(others.getByRole("button", { name: /Choose Official/ })).toHaveCount(0);
  await expect(chapterList(page)).not.toContainText("New group");

  const popup = page.waitForEvent("popup");
  await link.click();
  expect((await popup).url()).toBe(`${PLATFORM}3`);
  await expect(page.getByRole("heading", { level: 2, name: "Signal Fire" })).toBeVisible();

  // The setting is kept: it is still on after a reload, and turning it off hides the link again.
  await page.reload();
  await expect(page.getByRole("checkbox", { name: "Show official links" })).toBeChecked();
  await expect(rowNamed(page, "Chapter 3").getByRole("link", { name: "Only on MANGA Plus" })).toBeVisible();
  await showOfficialLinks(page, false);
  await expect(rowNamed(page, "Chapter 3")).toContainText("Not readable here (official only)");
});

async function readToEnd(page: Page, name: string) {
  await chapterRow(page, name).getByRole("link", { name, exact: true }).click();
  await expect(page.getByText("Page 1 of 2")).toBeVisible();
  await page.getByRole("button", { name: "Next page" }).click();
  await expect(page.getByText("Page 2 of 2")).toBeVisible();
}

test("at the end of a Chapter the reader goes on to the next Chapter readable here, skipping one only on an official platform", async ({
  page,
}) => {
  await openSignalFire(page);
  await readToEnd(page, "Chapter 2");
  await expect(page.getByRole("link", { name: "Next Chapter", exact: true })).toHaveAttribute("href", /\/read\/stand-in\/signal-4-en$/);
});

test("with official links on, the reader links out to a next Chapter read on its platform, and doesn't carry on into it", async ({
  page,
}) => {
  await openSignalFire(page);
  await showOfficialLinks(page, true);
  await readToEnd(page, "Chapter 2");

  const next = page.getByRole("link", { name: "Next Chapter: read on MANGA Plus" });
  await expect(next).toHaveAttribute("href", `${PLATFORM}3`);
  await expect(next).toHaveAttribute("target", "_blank");
  // Going on past the last page stays here rather than leaving for another site.
  await expect(page.getByRole("button", { name: "Next page" })).toBeDisabled();
});

test("opening an External Release's reader address says where to read it", async ({ page }) => {
  await openSignalFire(page);
  const titlePath = new URL(page.url()).pathname;
  await page.goto(`${titlePath}/read/stand-in/signal-3-official`);
  await expect(page.getByText("This Chapter is read on MANGA Plus.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Read on MANGA Plus" })).toHaveAttribute("href", `${PLATFORM}3`);
});

test("lays out the Chapter name and label apart on a Gap and on a row only on an official platform", async ({ page }) => {
  await openSignalFire(page);
  const three = rowNamed(page, "Chapter 3");
  const apart = async (label: Locator) => {
    const nameBox = (await three.getByText("Chapter 3", { exact: true }).boundingBox())!;
    const labelBox = (await label.boundingBox())!;
    expect(labelBox.x).toBeGreaterThan(nameBox.x + nameBox.width);
  };
  await apart(three.getByText("Not readable here (official only)", { exact: true }));
  await showOfficialLinks(page, true);
  const link = three.getByRole("link", { name: "Only on MANGA Plus" });
  await expect(link).toBeVisible();
  await apart(link);
});
