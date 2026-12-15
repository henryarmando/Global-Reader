// Swift Reading: a Text Chapter flashed one word or one sentence at a time at
// the pace I set, silently, in a panel over the blurred reader. Uses the
// stand-in Book "The Night Ferry" (plain-text Chapters 1 "Crossing" and
// 2 "Fog"; their opening and closing sentences are fixed, see
// packages/server/src/connectors/stand-in/night-ferry.ts). Time in the page
// is a controllable clock, so pace and pauses are checked exactly.
import { expect, test, type Page } from "@playwright/test";
import { E2E_PASSPHRASE } from "./support/passphrase";

test.use({ viewport: { width: 1000, height: 800 } });

// Each test's clock starts a day after the previous one's, so the Reading
// Positions it saves are always the newest.
let clockTime = Date.now();

/** Installs a controllable clock; time runs normally until `stopTime`. */
async function installClock(page: Page) {
  clockTime += 24 * 3_600_000;
  await page.clock.install({ time: clockTime });
}

/** Stops the page's time: from now on it moves only by `page.clock.runFor`. */
async function stopTime(page: Page) {
  clockTime += 3_600_000;
  await page.clock.pauseAt(clockTime);
}

async function openFerry(page: Page) {
  await page.goto("/");
  if (await page.getByLabel("Passphrase").isVisible()) {
    await page.getByLabel("Passphrase").fill(E2E_PASSPHRASE);
    await page.getByRole("button", { name: "Unlock" }).click();
  }
  await page.getByRole("searchbox", { name: "Search" }).fill("night ferry");
  await page.getByRole("button", { name: "Search" }).click();
  await page.getByRole("list", { name: "Results" }).getByRole("link", { name: "The Night Ferry" }).click();
  await expect(page.getByRole("heading", { level: 2, name: "The Night Ferry" })).toBeVisible();
}

async function openChapter(page: Page, name: string) {
  await openFerry(page);
  await page.getByRole("list", { name: "Chapter List" }).getByRole("link", { name }).click();
  await expect(text(page).getByText("[1.2]", { exact: false }).or(text(page).getByText("[2.2]", { exact: false }))).toBeAttached();
}

const text = (page: Page) => page.frameLocator('iframe[title="Chapter text"]');
const panel = (page: Page) => page.getByRole("dialog", { name: "Swift Reading" });
const shown = (page: Page) => panel(page).getByRole("marquee", { name: "Now showing" });

/** What the panel shows now, as plain text. */
async function showing(page: Page): Promise<string> {
  return ((await shown(page).textContent()) ?? "").trim();
}

/** Lets `ms` of page time pass, then reads what the panel shows. */
async function after(page: Page, ms: number): Promise<string> {
  await page.clock.runFor(ms);
  return showing(page);
}

test("flashes a Text Chapter word by word at my pace, in a panel over the blurred reader", async ({ page }) => {
  await installClock(page);
  await openChapter(page, "Chapter 1: Crossing");
  await stopTime(page);

  await page.getByRole("button", { name: "Swift Reading" }).click();
  await expect(panel(page)).toBeVisible();
  const filter = await page.locator('iframe[title="Chapter text"]').evaluate((frame) => {
    let filters = "";
    for (let e: Element | null = frame; e; e = e.parentElement) filters += getComputedStyle(e).filter;
    return filters;
  });
  expect(filter).toContain("blur");

  // 300 words per minute by default: a word every 200 ms.
  await expect(shown(page)).toHaveText("The");
  expect(await after(page, 199)).toBe("The");
  expect(await after(page, 1)).toBe("ferry");
  expect(await after(page, 200)).toBe("left");
  expect(await after(page, 200)).toBe("at");
});

test("is offered only on Text Chapters", async ({ page }) => {
  await page.goto("/");
  if (await page.getByLabel("Passphrase").isVisible()) {
    await page.getByLabel("Passphrase").fill(E2E_PASSPHRASE);
    await page.getByRole("button", { name: "Unlock" }).click();
  }
  await page.getByRole("searchbox", { name: "Search" }).fill("paper lanterns");
  await page.getByRole("button", { name: "Search" }).click();
  await page.getByRole("list", { name: "Results" }).getByRole("link", { name: "Paper Lanterns" }).click();
  await page.getByRole("list", { name: "Chapter List" }).getByRole("link", { name: /Chapter 2/ }).click();
  await expect(page.getByRole("img", { name: /Page 1/ })).toBeVisible();
  await expect(page.getByRole("button", { name: "Swift Reading" })).toHaveCount(0);
});

test("highlights a focus letter slightly left of each word's centre, always at the same spot", async ({ page }) => {
  await installClock(page);
  await openChapter(page, "Chapter 1: Crossing");
  await stopTime(page);
  await page.getByRole("button", { name: "Swift Reading" }).click();

  const focus = shown(page).getByRole("mark");
  const centreOf = async () => {
    const box = (await focus.boundingBox())!;
    return box.x + box.width / 2;
  };
  await expect(shown(page)).toHaveText("The");
  await expect(focus).toHaveText("T");
  const spot = await centreOf();

  await page.clock.runFor(200);
  await expect(shown(page)).toHaveText("ferry");
  await expect(focus).toHaveText("e");
  expect(Math.abs((await centreOf()) - spot)).toBeLessThan(2);

  await page.clock.runFor(200 * 3);
  await expect(shown(page)).toHaveText("dawn.");
  await expect(focus).toHaveText("a"); // the full stop doesn't count
  await page.clock.runFor(200 * 3);
  await expect(shown(page)).toHaveText("counted");
  await expect(focus).toHaveText("u");
  expect(Math.abs((await centreOf()) - spot)).toBeLessThan(2);
});

test("pauses a little longer at the end of each sentence", async ({ page }) => {
  await installClock(page);
  await openChapter(page, "Chapter 1: Crossing");
  await stopTime(page);
  await page.getByRole("button", { name: "Swift Reading" }).click();

  // "The ferry left at dawn." at 200 ms a word: "dawn." shows at 800 ms and stays an extra word's time.
  expect(await after(page, 800)).toBe("dawn.");
  expect(await after(page, 399)).toBe("dawn.");
  expect(await after(page, 1)).toBe("Mara");
  // "Mara counted seven gulls on the rail!" ends with "!", and pauses too.
  expect(await after(page, 200 * 6)).toBe("rail!");
  expect(await after(page, 399)).toBe("rail!");
  expect(await after(page, 1)).toBe("Nobody");
});

test("pauses, goes back a sentence and skips ahead, from buttons or keys", async ({ page }) => {
  await installClock(page);
  await openChapter(page, "Chapter 1: Crossing");
  await stopTime(page);
  await page.getByRole("button", { name: "Swift Reading" }).click();
  expect(await after(page, 1400)).toBe("counted"); // four words, "dawn." for 400 ms, "Mara"

  await panel(page).getByRole("button", { name: "Pause" }).click();
  expect(await after(page, 5000)).toBe("counted");
  await panel(page).getByRole("button", { name: "Resume" }).click();
  expect(await after(page, 200)).toBe("seven");

  // Back to the start of this sentence, then once more to the sentence before.
  await panel(page).getByRole("button", { name: "Back a sentence" }).click();
  await expect(shown(page)).toHaveText("Mara");
  await panel(page).getByRole("button", { name: "Back a sentence" }).click();
  await expect(shown(page)).toHaveText("The");
  expect(await after(page, 200)).toBe("ferry");

  await panel(page).getByRole("button", { name: "Skip ahead" }).click();
  await expect(shown(page)).toHaveText("Mara");
  await panel(page).getByRole("button", { name: "Skip ahead" }).click();
  await expect(shown(page)).toHaveText("Nobody");

  // The same from the keyboard, once focus is off the buttons.
  await shown(page).click();
  await page.keyboard.press("Space");
  await expect(panel(page).getByRole("button", { name: "Resume" })).toBeVisible();
  expect(await after(page, 5000)).toBe("Nobody");
  await page.keyboard.press("ArrowLeft");
  await expect(shown(page)).toHaveText("Mara");
  await page.keyboard.press("ArrowRight");
  await expect(shown(page)).toHaveText("Nobody");
  await page.keyboard.press("Space");
  expect(await after(page, 200)).toBe("spoke.");
});

test("shows whole sentences at my pace, from 100 to 1,000 words per minute, remembered on my other devices", async ({ page, browser }) => {
  await installClock(page);
  await openChapter(page, "Chapter 1: Crossing");
  await stopTime(page);
  await page.getByRole("button", { name: "Swift Reading" }).click();
  await panel(page).getByRole("button", { name: "Pause" }).click();

  const pace = panel(page).getByRole("slider", { name: "Pace" });
  await expect(pace).toHaveAttribute("min", "100");
  await expect(pace).toHaveAttribute("max", "1000");
  await pace.fill("600"); // 100 ms a word
  await expect(panel(page).getByText("600 words per minute")).toBeVisible();
  const saved = page.waitForResponse((r) => r.url().includes("/api/preferences") && r.request().method() === "PATCH");
  await panel(page).getByRole("radio", { name: "Sentence" }).check();
  await saved;

  await expect(shown(page)).toHaveText("The ferry left at dawn.");
  await panel(page).getByRole("button", { name: "Resume" }).click();
  // Five words and the pause at its end: 600 ms.
  expect(await after(page, 599)).toBe("The ferry left at dawn.");
  expect(await after(page, 1)).toBe("Mara counted seven gulls on the rail!");
  expect(await after(page, 800)).toBe("Nobody spoke.");

  // The slider's ends: 1,000 and 100 words per minute.
  await pace.press("End");
  await expect(panel(page).getByText("1000 words per minute")).toBeVisible();
  await pace.press("Home");
  await expect(panel(page).getByText("100 words per minute")).toBeVisible();
  await pace.fill("700");
  await expect(panel(page).getByText("700 words per minute")).toBeVisible();

  const otherDevice = await browser.newContext({ viewport: { width: 800, height: 900 } });
  const other = await otherDevice.newPage();
  await openChapter(other, "Chapter 1: Crossing");
  await other.getByRole("button", { name: "Swift Reading" }).click();
  await expect(panel(other).getByRole("radio", { name: "Sentence" })).toBeChecked();
  await expect(panel(other).getByRole("slider", { name: "Pace" })).toHaveValue("700");
  await otherDevice.close();

  // Back to the defaults for the tests that follow.
  await panel(page).getByRole("radio", { name: "Word" }).check();
  const reset = page.waitForResponse((r) => r.url().includes("/api/preferences") && r.request().method() === "PATCH");
  await pace.fill("300");
  await reset;
});
