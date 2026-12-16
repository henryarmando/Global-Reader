// The prebuilt server bundle, started with `npm start` the way people run it.
// This spec starts that server itself instead of the in-process one other specs use.
import { expect, test } from "@playwright/test";
import { startBundledServer } from "./support/bundled-server";
import { E2E_PASSPHRASE } from "./support/passphrase";

test("starts from the prebuilt server bundle, serves the built app and unlocks it", async ({ page }) => {
  const server = await startBundledServer();
  try {
    await page.goto(server.url);
    await page.getByLabel("Passphrase").fill(E2E_PASSPHRASE);
    await page.getByRole("button", { name: "Unlock" }).click();
    await expect(page.getByRole("searchbox", { name: "Search" })).toBeVisible();
    await page.getByRole("link", { name: "Library", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Library" })).toBeVisible();
  } finally {
    await server.close();
  }
});
