import { expect, type Locator, type Page } from "@playwright/test";
import { providerPanel, providerStatus } from "../assertions";
import type { FakeSpeechServer } from "./server";

/** The custom provider's row in the Settings view, expanded. */
export async function openCustomProviderRow(page: Page): Promise<Locator> {
  const row = page.getByTestId("provider-custom");
  await row.getByText("OpenAI-compatible", { exact: true }).click();
  return row;
}

/** Save & test against the fake server through the popup's Settings view, answering the provider row. Waits for the
 *  whole verdict, the status pill and then the availability scan's line: the scan synthesizes on its own, and a step
 *  that started before it would count that request as its own. */
export async function connectFakeServer(
  page: Page,
  server: FakeSpeechServer,
  apiKey: string,
): Promise<Locator> {
  await page.getByRole("link", { name: "Settings" }).click();
  const row = await openCustomProviderRow(page);
  await row.getByLabel("Server URL").fill(`${server.origin}/v1`);
  await row.getByLabel("API key (optional)").fill(apiKey);
  await row.getByRole("button", { name: "Save & test" }).click();

  await expect(providerStatus(row, "Connected")).toBeVisible();
  await expect(providerPanel(row).getByText("All 1 engines work with your key")).toBeVisible();
  return row;
}
