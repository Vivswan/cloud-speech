import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  matchSiteLocale,
  PROVIDER_IDS,
  type ProviderId,
  SITE_LOCALES,
  type SiteLocaleInfo,
} from "@cloud-speech/constants";
import {
  FULL_SIZE,
  fullFile,
  RENDER_DIR,
  SCREENSHOT_SCENES,
  type ScreenshotScene,
  STORE_SIZE,
  storeFile,
} from "@cloud-speech/store-screenshots";
import { chromium, expect, type Locator, type Page, test } from "@playwright/test";
import escapeStringRegexp from "escape-string-regexp";
import sharp from "sharp";
import { providerPanel, providerStatus, voicePicker } from "./assertions";
import { silentMp3 } from "./fake-provider/mp3";
import {
  DEFAULT_AUDIO_SECONDS,
  type FakeSpeechServer,
  startFakeSpeechServer,
} from "./fake-provider/server";
import { type ExtensionSession, launchExtension, readPlayback } from "./fixtures";
import { playbackReaches } from "./playback-waits";
import { type SampleCopy, sampleCopy, sandboxText } from "./store-screenshots-copy";

// Renders the store-listing screenshots (docs/store-listing.md, "Screenshots") from the BUILT extension and the local fake
// speech server. The scenes find the popup's controls by the built locale file's wording, so one scene list renders every
// language and a label that overflows its scene fails the render.
//
//   <scene>.jpg     STORE_SIZE, the Chrome Web Store upload: a focus crop, so its labels read large; the website's walkthrough frames use it too
//   <scene>-2x.jpg  FULL_SIZE, the whole composition, shown and linked by the website's dialog (apps/web/src/components/Screenshot.astro)
//   crops.json      where each store crop sits in its -2x file, and the marker that the set's render finished
//
//   set     RENDER_DIR/<storeLocale>, one Playwright project per shipped language (playwright.screenshots.config.ts), the browser in that language
//   CI      post-green.yml renders on every green push to main; publish-screenshots.yml publishes to the orphan store-screenshots branch

const EXTENSION_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const BUILD_DIR = join(EXTENSION_DIR, ".output/chrome-mv3");

function localeOf(projectName: string): SiteLocaleInfo {
  const found = SITE_LOCALES.find((candidate) => candidate.storeLocale === projectName);
  if (!found) throw new Error(`project "${projectName}" is not a store locale`);
  return found;
}

let locale: SiteLocaleInfo;
let copy: SampleCopy;
let outputDir: string;
/** Written last: its presence means the files beside it are one complete set (`bun run dev` and the website's dev server
 *  read it so), so a previous run's copy is removed before the first scene writes an image. */
let cropsPath: string;
let messages: Record<string, string>;

/** A key the built locale lacks throws: the scene would otherwise look for nothing. */
function msg(key: string, ...substitutions: string[]): string {
  const message = messages[key];
  if (message === undefined) {
    throw new Error(`${key} is missing from the built ${locale.extensionId} locale`);
  }
  return message.replace(/\$(\d)/g, (_, index: string) => substitutions[Number(index) - 1] ?? "");
}

/** Matches the whole message whatever fills its placeholders: "All $1 engines work" matches "All 3 engines work". */
function msgPattern(key: string): RegExp {
  const source = msg(key, ...Array(9).fill("\u0000"))
    .split("\u0000")
    .map(escapeStringRegexp)
    .join(".+");
  return new RegExp(`^${source}$`);
}

function exactly(text: string): RegExp {
  return new RegExp(`^${escapeStringRegexp(text)}$`);
}

/** Compositions are laid out in frame pixels, the store file's size, and rendered at this device scale into the full file as is. */
const RENDER_SCALE = FULL_SIZE.width / STORE_SIZE.width;

/** The store crop's window, in frame pixels: one render pixel per output pixel, so a 12 px popup label lands at 24 px. */
const WINDOW = { width: STORE_SIZE.width / RENDER_SCALE, height: STORE_SIZE.height / RENDER_SCALE };

/** The popup card's corners, in frame pixels. */
const CORNER_RADIUS = 14;

/** Canvas behind the popup; the popup's own page colors are stone-50/900. */
const CANVAS = { light: "#e7e5e4", dark: "#292524" } as const;

type Theme = keyof typeof CANVAS;

/** The real origin, which a context route answers from this process. */
const OPENAI_API = "https://api.openai.com";

/** The one key the api.openai.com route rejects, in OpenAI's own words; every other key is passed on to the fake server. */
const OPENAI_REVOKED_KEY = "sk-store-screenshots-revoked";

/** The 401 body the route answers with, in OpenAI's own wording. */
const OPENAI_REJECTED_KEY = {
  error: {
    message: "Incorrect API key provided: sk-store***oked.",
    type: "invalid_request_error",
    code: "invalid_api_key",
  },
};

/** The fake server accepts any voice name, so these are labels that read like the OpenAI voices next to them. */
const CUSTOM_VOICES = "Bella, Sky, Adam, George";

/** Starred in the picker scenes: one OpenAI voice (three engine rows) and two OpenAI-compatible ones, five rows that fit without scrolling. */
const FAVORITES = ["Nova", "Bella", "Adam"];

/** Azure Speech is here for the prosody scene: the one provider whose voices take pitch, volume and a speaking style. */
const AZURE_REGION = "eastus";

/** The voice list endpoint's shape; Jenny's styles fill the style select. */
const AZURE_VOICES = [
  { ShortName: "en-US-JennyNeural", LocalName: "Jenny", Locale: "en-US", Gender: "Female" },
  { ShortName: "en-US-GuyNeural", LocalName: "Guy", Locale: "en-US", Gender: "Male" },
  { ShortName: "en-GB-SoniaNeural", LocalName: "Sonia", Locale: "en-GB", Gender: "Female" },
].map((voice) => ({
  ...voice,
  VoiceType: "Neural",
  StyleList: voice.LocalName === "Jenny" ? ["assistant", "chat", "cheerful", "newscast"] : [],
}));

test.describe.configure({ mode: "serial" });

let server: FakeSpeechServer;
let extension: ExtensionSession;

test.beforeAll(async () => {
  locale = localeOf(test.info().project.name);
  copy = sampleCopy(locale.extensionId);
  outputDir = join(RENDER_DIR, locale.storeLocale);
  cropsPath = join(outputDir, "crops.json");
  crops.clear();
  messages = builtMessages(locale);
  mkdirSync(outputDir, { recursive: true });
  rmSync(cropsPath, { force: true });
  server = await startFakeSpeechServer();

  extension = await launchExtension(`cloud-speech-store-screenshots-${locale.storeLocale}-`, {
    deviceScaleFactor: RENDER_SCALE,
    // The popup's display language defaults to the browser's, so the popup renders in the set's language.
    locale: locale.storeLocale,
  });
  // Checked where the popup resolves it: a browser that kept the host's language there would render the wrong set under this name.
  const probe = await extension.openPopup();
  const uiLanguage = await probe.evaluate(() => chrome.i18n.getUILanguage());
  await probe.close();
  expect(matchSiteLocale(uiLanguage), `the popup's UI language ${uiLanguage} is the set's`).toBe(
    locale.code,
  );
  // The OpenAI provider connects and reads like a real one without a real key.
  //   OPENAI_REVOKED_KEY  -> 401 in OpenAI's own words, answered here (scene 09)
  //   any other key       -> forwarded to the fake server at the same path
  await extension.context.route(`${OPENAI_API}/**`, async (route) => {
    const request = route.request();
    if (request.headers().authorization === `Bearer ${OPENAI_REVOKED_KEY}`) {
      await route.fulfill({ status: 401, json: OPENAI_REJECTED_KEY });
      return;
    }
    const headers: Record<string, string> = {};
    for (const name of ["authorization", "content-type"]) {
      const value = request.headers()[name];
      if (value !== undefined) headers[name] = value;
    }
    const upstream = await fetch(`${server.origin}${new URL(request.url()).pathname}`, {
      method: request.method(),
      headers,
      body: request.postData(),
    });
    await route.fulfill({
      status: upstream.status,
      headers: { "content-type": upstream.headers.get("content-type") ?? "" },
      body: Buffer.from(await upstream.arrayBuffer()),
    });
  });
  await extension.context.route(
    `https://${AZURE_REGION}.tts.speech.microsoft.com/**`,
    async (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      if (request.method() === "GET" && path === "/cognitiveservices/voices/list") {
        await route.fulfill({ json: AZURE_VOICES });
      } else if (request.method() === "POST" && path === "/cognitiveservices/v1") {
        await route.fulfill({
          contentType: "audio/mpeg",
          body: Buffer.from(silentMp3(DEFAULT_AUDIO_SECONDS)),
        });
      } else {
        await route.fulfill({ status: 404, body: `no Azure stub for ${request.method()} ${path}` });
      }
    },
  );
});

test.afterAll(async () => {
  try {
    await extension?.close();
  } finally {
    await server?.close();
  }
});

// --- Popup ------------------------------------------------------------------------

declare const chrome: {
  runtime: { sendMessage(message: unknown): Promise<unknown> };
  i18n: { getUILanguage(): string };
};

/** Starts a read the way the context menu and the keyboard shortcut do: a background request. */
async function readAloud(page: Page, text: string): Promise<void> {
  await page.evaluate(
    (payload) => chrome.runtime.sendMessage({ to: "background", id: "readAloud", payload }),
    { text },
  );
}

/** The BUILT locale file: exactly what the popup shows. */
function builtMessages(locale: SiteLocaleInfo): Record<string, string> {
  const file = join(BUILD_DIR, `_locales/${locale.extensionId}/messages.json`);
  const raw: Record<string, { message: string }> = JSON.parse(readFileSync(file, "utf8"));
  return Object.fromEntries(Object.entries(raw).map(([key, entry]) => [key, entry.message]));
}

type View = "Sandbox" | "Preferences" | "Settings";

/** Each view's sidebar link, as a message key. */
const VIEW_LINK: Record<View, string> = {
  Sandbox: "sidebar_sandbox",
  Preferences: "sidebar_preferences",
  Settings: "sidebar_settings",
};

/** One element per read that sizes the view; reads that only fill in text move no layout and are not waited for. */
const VIEW_READY: Record<View, (page: Page) => Locator[]> = {
  Sandbox: (page) => [
    page.getByLabel(msg("sandbox_textarea_label")),
    page.getByRole("button", { name: exactly(msg("player_play")) }).or(playerPause(page)),
  ],
  Preferences: (page) => [
    page.getByText(msg("preferences_voice_tip"), { exact: true }),
    page.getByText(msg("settings_shortcuts_title"), { exact: true }),
  ],
  Settings: (page) => [
    ...PROVIDER_IDS.map((id) => page.getByTestId(`provider-${id}`)),
    page.getByRole("button", { name: exactly(msg("settings_backup_export")) }),
    page.getByText(msg("settings_ui_language_title"), { exact: true }),
  ],
};

function playerPause(page: Page) {
  return page.getByRole("button", { name: exactly(msg("player_pause")) });
}

async function openPopup(view: View): Promise<Page> {
  const page = await extension.openPopup();
  await page.getByRole("link", { name: exactly(msg(VIEW_LINK[view])) }).click();
  await fitPopup(page, view);
  return page;
}

/** The size Chrome gives the action popup: the document's min-content width, which popup/index.html pins on body, by
 *  body's height. The 400-character word is the negative control: a body left to its content widened the popup to
 *  that word's width, and the measurement is taken at whatever viewport the page opened with. */
async function popupSize(page: Page): Promise<{ width: number; height: number }> {
  const measured = await page.evaluate(() => {
    const html = document.documentElement;
    const minContentWidth = () => {
      html.style.width = "min-content";
      const width = html.getBoundingClientRect().width;
      html.style.width = "";
      return width;
    };
    const plain = minContentWidth();
    const probe = document.body.appendChild(document.createElement("p"));
    probe.textContent = "x".repeat(400);
    const withWord = minContentWidth();
    probe.remove();
    return { plain, withWord, height: parseFloat(getComputedStyle(document.body).height) };
  });
  expect(measured.withWord, "a long unbreakable word does not widen the popup").toBe(
    measured.plain,
  );
  return { width: measured.plain, height: measured.height };
}

/** Sizes the page as Chrome sizes the action popup. Late reads and the bundled typefaces' swap-in each reflow the
 *  view, staling any scroll or box taken before them, so the page is held still before and after. */
async function fitPopup(page: Page, view: View): Promise<void> {
  for (const ready of VIEW_READY[view](page)) await ready.waitFor();
  await page.evaluate(async () => {
    await Promise.all([...document.fonts].map((face) => face.load()));
    await document.fonts.ready;
  });
  await heldStill(page);

  const pinned = await popupSize(page);
  await page.setViewportSize(pinned);
  await heldStill(page);

  const card = await boxOf(page.locator("html"));
  expect({ width: card.width, height: card.height }, "the popup card is the pinned size").toEqual(
    pinned,
  );
}

async function heldStill(page: Page): Promise<void> {
  const moving = await scrollBox(page).evaluate(async (view) => {
    const sample = () => ({
      height: view.scrollHeight,
      nodes: document.querySelectorAll("*").length,
    });
    const deadline = Date.now() + 10_000;
    let last = sample();
    let change = `first reading ${JSON.stringify(last)}`;
    for (let held = 0; held < 3; ) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      const next = sample();
      if (next.height === last.height && next.nodes === last.nodes) {
        held += 1;
      } else {
        held = 0;
        const what = next.height === last.height ? "element count" : "scrollHeight";
        change = `${what} changed: ${JSON.stringify(last)} then ${JSON.stringify(next)}`;
      }
      last = next;
      if (Date.now() > deadline) return `not still within 10 s; last ${change}`;
    }
    return null;
  });
  expect(moving, "the view held still").toBeNull();
}

/** The one scrollable element of a view taller than the popup. */
function scrollBox(page: Page) {
  return page.locator("[class*=overflow-y-auto]");
}

async function scrollView(page: Page, edge: "start" | "end"): Promise<void> {
  await scrollBox(page).evaluate((node, edge) => {
    node.scrollTop = edge === "start" ? 0 : node.scrollHeight;
  }, edge);
}

/** Checks the scroll landed: a view too short to scroll that far would put the crop's edges on other lines than the ones placed. */
async function scrollViewBy(page: Page, offset: number): Promise<void> {
  const scrolled = await scrollBox(page).evaluate((node, offset) => {
    const target = node.scrollTop + offset;
    node.scrollTop = target;
    return node.scrollTop - target;
  }, offset);
  expect(Math.abs(scrolled), `the view scrolled by ${offset} px`).toBeLessThan(1);
}

function providerRow(page: Page, id: ProviderId) {
  const row = page.getByTestId(`provider-${id}`);
  return {
    row,
    header: row.getByText(msg(`providers_${id}_name`), { exact: true }),
    /** The status chip inside the header: the summary line and the hidden status region carry the same word. */
    chip: (status: "connected" | "off" | "not_connected") =>
      providerStatus(row, msg(`settings_${status}`)).locator("span", {
        hasText: exactly(msg(`settings_${status}`)),
      }),
  };
}

function saveAndTest(row: Locator) {
  return row.getByRole("button", { name: exactly(msg("settings_save_and_test")) });
}

async function connectProvider(
  page: Page,
  id: ProviderId,
  fields: readonly (readonly [labelKey: string, value: string])[],
): Promise<void> {
  const { row, header, chip } = providerRow(page, id);
  await header.click();
  for (const [labelKey, value] of fields) {
    await row.getByLabel(msg(labelKey)).fill(value);
  }
  await saveAndTest(row).click();
  await expect(providerPanel(row).getByText(msgPattern("settings_scan_ok"))).toBeVisible({
    timeout: 30_000,
  });
  await expect(chip("connected")).toBeVisible();
  // Collapse the row so the next one opens on a settled accordion.
  await header.click();
}

function voiceTrigger(page: Page, selected: string) {
  return voicePicker(page, selected, msg("preferences_voice"));
}

/** The first matching row: a multi-engine voice has one row per engine, the provider's first engine first. */
function voiceRow(page: Page, voice: string) {
  return page
    .getByRole("dialog")
    .getByRole("button", { name: new RegExp(`^${voice}`) })
    .first();
}

/** The language select, whose bottom border is the picker window's top edge. */
function languageSelect(page: Page) {
  return page
    .getByText(msg("preferences_language"), { exact: true })
    .locator("..")
    .getByRole("combobox");
}

/** Scrolls Preferences so the picker window's edges miss the sidebar's labels. The view scrolls toward the gap's middle as far
 *  as it can; a view only a little taller than the popup stops short, and the edge must still land inside the gap.
 *    top edge (the language select's bottom border) -> the gap between the sidebar's subtitle and its first item
 *    bottom edge                                    -> the sidebar's empty middle */
async function scrollForPicker(page: Page): Promise<void> {
  const language = await boxOf(languageSelect(page));
  const subtitle = await boxOf(page.getByText(msg("app_subtitle"), { exact: true }));
  const first = await boxOf(page.getByRole("link", { name: exactly(msg("sidebar_sandbox")) }));
  const gap = { top: subtitle.y + subtitle.height, bottom: first.y };
  const bottom = language.y + language.height;
  const scrolled = await scrollBox(page).evaluate(
    (node, offset) => {
      const before = node.scrollTop;
      node.scrollTop = before + offset;
      return node.scrollTop - before;
    },
    bottom - (gap.top + gap.bottom) / 2,
  );
  const edge = bottom - scrolled;
  expect(edge, "the picker window's top edge is below the sidebar's subtitle").toBeGreaterThan(
    gap.top + 2,
  );
  expect(edge, "the picker window's top edge is above the sidebar's first item").toBeLessThan(
    gap.bottom - 2,
  );
}

async function openVoicePicker(page: Page, selected: string): Promise<void> {
  await voiceTrigger(page, selected).click();
  await expect(page.getByPlaceholder(msg("preferences_voice_search"))).toBeVisible();
}

/** Filtering to the starred voices puts a filled star on every row and fits both providers in view. Found inside
 *  the chips group: in Hindi and Chinese the chip's word is also every row's star title. */
function favoritesChip(page: Page) {
  return page
    .getByRole("dialog")
    .getByRole("group", { name: exactly(msg("preferences_voice_filters")) })
    .getByRole("button", { name: exactly(msg("preferences_chips_favorites")) });
}

/** The window starts at the language select's bottom border and ends, below the picker, above the Keyboard shortcuts heading.
 *  The popup is the window's width, so the crop shows the popup's whole width, sidebar and card headings included. */
async function pickerFocus(page: Page): Promise<Focus> {
  const language = await boxOf(languageSelect(page));
  const trigger = await boxOf(
    voiceTrigger(page, "Nova").and(page.getByRole("button", { expanded: true })),
  );
  const picker = await boxOf(page.getByRole("dialog"));
  const top = language.y + language.height;
  const bottom = top + WINDOW.height;
  // The Voice label floats 8 px above the field's top edge.
  expect(trigger.y - 8, "the field's floating label is in the window").toBeGreaterThan(top + 2);
  expect(picker.y + picker.height, "the picker is in the window").toBeLessThan(bottom - 4);
  const appearance = await boxOf(
    page
      .getByText(msg("preferences_appearance_title"), { exact: true })
      .locator("..")
      .locator("> div")
      .last(),
  );
  expect(appearance.y + appearance.height, "the Appearance card ends in the window").toBeLessThan(
    bottom - 2,
  );
  const next = await boxOf(page.getByText(msg("settings_shortcuts_title"), { exact: true }));
  expect(next.y, "the window ends above the Keyboard shortcuts heading").toBeGreaterThanOrEqual(
    bottom,
  );
  return windowFrom(page, picker, top);
}

/** The y of the text box's line boundary nearest `y` on `side`: a crop edge placed there cuts between two lines, never through one. */
async function lineBoundary(
  textarea: Locator,
  y: number,
  side: "above" | "below",
): Promise<number> {
  const box = await boxOf(textarea);
  const { lineHeight, inset } = await textarea.evaluate((node) => {
    const style = getComputedStyle(node);
    return {
      lineHeight: parseFloat(style.lineHeight),
      // The first line's top, from the box's top: border and padding, less whatever the box has scrolled.
      inset: parseFloat(style.borderTopWidth) + parseFloat(style.paddingTop) - node.scrollTop,
    };
  });
  const firstLine = box.y + inset;
  const lines = (y - firstLine) / lineHeight;
  return firstLine + (side === "above" ? Math.floor(lines) : Math.ceil(lines)) * lineHeight;
}

/** The least backdrop, in frame pixels, a window shows past the card's edge, so the edge and its corners read as the card's. */
const EDGE_MARGIN = 12;

// --- Geometry -------------------------------------------------------------------

/** In a page's CSS pixels when it comes from a locator, in frame pixels once it is placed in a composition. */
interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Waits for the page's animations first: a popover still sliding in would place the crop a few pixels off. An animation
 *  cancelled on the way (a transition its element left) has nothing left to wait for, so its rejection counts as finished. */
async function boxOf(locator: Locator): Promise<Box> {
  await locator.page().evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((animation) => animation.effect?.getTiming().iterations !== Infinity)
        .map((animation) => animation.finished.catch(() => undefined)),
    ),
  );
  const box = await locator.boundingBox();
  if (!box) throw new Error(`${locator} has no box: it is not rendered`);
  return box;
}

function union(first: Box, ...rest: Box[]): Box {
  let { x, y } = first;
  let right = first.x + first.width;
  let bottom = first.y + first.height;
  for (const box of rest) {
    x = Math.min(x, box.x);
    y = Math.min(y, box.y);
    right = Math.max(right, box.x + box.width);
    bottom = Math.max(bottom, box.y + box.height);
  }
  return { x, y, width: right - x, height: bottom - y };
}

/** Where a scene's store crop looks. */
interface Focus {
  /** What the crop must show whole. */
  fit: Box;

  /** Frame pixels kept around the fit on every side. */
  pad: number;

  /** Where the fit sits in the window vertically; the window is always centered on the fit horizontally. */
  anchor: "top" | "center" | "bottom";
}

/** A vertical run of visible text: one line, or lines that overlap vertically (a row's summary and its pill), so a
 *  gap lies only between bands. */
interface Band {
  top: number;
  bottom: number;
}

interface TextLine extends Band {
  text: string;
}

/** Runs in the page: self-contained, so page.evaluate can serialize it, which is why its helper is nested. A
 *  visually hidden element (the sr-only idiom: a 1 px overflow-hidden box) lays its text out in full, so a text rect
 *  counts only where its clipping ancestors show it. */
function visibleTextLines(span: { x: number; width: number }): {
  pageHeight: number;
  lines: TextLine[];
} {
  function clippedRect(
    rect: DOMRect,
    node: Node,
  ): { top: number; bottom: number; left: number; right: number } {
    let { top, bottom, left, right } = rect;
    for (let element = node.parentElement; element; element = element.parentElement) {
      if (getComputedStyle(element).overflow === "visible") continue;
      const clip = element.getBoundingClientRect();
      top = Math.max(top, clip.top);
      bottom = Math.min(bottom, clip.bottom);
      left = Math.max(left, clip.left);
      right = Math.min(right, clip.right);
    }
    return { top, bottom, left, right };
  }

  const lines: TextLine[] = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node.textContent?.trim();
    if (!text) continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    for (const rect of range.getClientRects()) {
      const { top, bottom, left, right } = clippedRect(rect, node);
      if (right - left <= 1 || bottom - top <= 1) continue;
      if (right <= span.x || left >= span.x + span.width) continue;
      lines.push({ text: text.slice(0, 40), top, bottom });
    }
  }
  return { pageHeight: document.documentElement.clientHeight, lines };
}

function cuts(band: Band, edge: number): boolean {
  return band.top < edge - 0.5 && band.bottom > edge + 0.5;
}

function nearestGap(lines: TextLine[], pageHeight: number, top: number): number {
  const bands: Band[] = [];
  for (const line of [...lines].sort((a, b) => a.top - b.top)) {
    const last = bands.at(-1);
    if (last && line.top <= last.bottom) last.bottom = Math.max(last.bottom, line.bottom);
    else bands.push({ top: line.top, bottom: line.bottom });
  }
  const index = bands.findIndex((band) => cuts(band, top));
  const band = bands[index];
  if (!band) return top;
  const above = (bands[index - 1]?.bottom ?? 0) + (band.top - (bands[index - 1]?.bottom ?? 0)) / 2;
  const below = band.bottom + ((bands[index + 1]?.top ?? pageHeight) - band.bottom) / 2;
  return top - band.top <= band.bottom - top ? above : below;
}

/** A scene computes `top` from the boxes it measures, and a card that grows or shrinks moves the lines under it. */
async function windowFrom(page: Page, column: Box, top: number): Promise<Focus> {
  const { pageHeight, lines } = await page.evaluate(visibleTextLines, {
    x: column.x,
    width: column.width,
  });
  const y = lines.some((line) => cuts(line, top)) ? nearestGap(lines, pageHeight, top) : top;
  return {
    fit: { x: column.x, y, width: column.width, height: WINDOW.height },
    pad: 0,
    anchor: "top",
  };
}

function anchoredTop(padded: Box, height: number, anchor: Focus["anchor"]): number {
  if (anchor === "top") return padded.y;
  if (anchor === "bottom") return padded.y + padded.height - height;
  return padded.y + (padded.height - height) / 2;
}

/** A fit that does not fit the window is an error, never scaled down to it: a scene that placed its edge on a line or
 *  a card corner would silently lose it. */
function placeWindow(name: string, { fit, pad, anchor }: Focus): Box {
  const padded = {
    x: fit.x - pad,
    y: fit.y - pad,
    width: fit.width + 2 * pad,
    height: fit.height + 2 * pad,
  };
  if (padded.width > WINDOW.width || padded.height > WINDOW.height) {
    throw new Error(
      `${name}'s focus ${JSON.stringify(padded)} does not fit the ` +
        `${WINDOW.width} x ${WINDOW.height} store window (pad ${pad})`,
    );
  }
  const { width, height } = WINDOW;
  const x = padded.x + (padded.width - width) / 2;
  const y = anchoredTop(padded, height, anchor);
  return { x, y, width, height };
}

/** A window that leaves the frame is an error, never moved back in, for the same reason a fit is never scaled. */
function storeWindow(name: string, focus: Focus): Box {
  const window = placeWindow(name, focus);
  const { x, y, width, height } = window;
  if (x < 0 || y < 0 || x + width > STORE_SIZE.width || y + height > STORE_SIZE.height) {
    throw new Error(
      `${name}'s store window ${JSON.stringify(window)} leaves the ` +
        `${STORE_SIZE.width} x ${STORE_SIZE.height} frame (anchor ${focus.anchor}, pad ${focus.pad})`,
    );
  }
  return window;
}

/** A crop cuts between lines, never through one, wherever the edge falls (the sidebar included), so a scene whose window does is staged again.
 *  An edge outside the page (in the backdrop above or below the popup) cuts nothing: the text there is what the view has clipped. */
async function linesCutBy(page: Page, window: Box): Promise<string[]> {
  const { pageHeight, lines } = await page.evaluate(visibleTextLines, {
    x: window.x,
    width: window.width,
  });
  const edges = [window.y, window.y + window.height].filter(
    (edge) => edge > 0 && edge < pageHeight,
  );
  return lines.flatMap((line) =>
    edges
      .filter((edge) => cuts(line, edge))
      .map((edge) => `"${line.text}" (${line.top}..${line.bottom}) at ${edge}`),
  );
}

// --- Rendering --------------------------------------------------------------------

interface Composition {
  render: Buffer;

  /** Maps the page's CSS pixels to frame pixels. */
  toFrame(box: Box): Box;
}

/** The card's origin is rounded to a whole frame pixel, so its edges stay sharp in the store crops too. */
async function framePopup(popupPng: Buffer, theme: Theme): Promise<Composition> {
  const { width, height } = await sharp(popupPng).metadata();
  const left = Math.round((STORE_SIZE.width - width / RENDER_SCALE) / 2) * RENDER_SCALE;
  const top = Math.round((STORE_SIZE.height - height / RENDER_SCALE) / 2) * RENDER_SCALE;
  const radius = CORNER_RADIUS * RENDER_SCALE;
  const rounded = await sharp(popupPng)
    .composite([
      {
        input: Buffer.from(
          `<svg width="${width}" height="${height}"><rect width="${width}" height="${height}" rx="${radius}" fill="#fff"/></svg>`,
        ),
        blend: "dest-in",
      },
    ])
    .png()
    .toBuffer();
  // The shadow's tail (12 px of blur and a 6 px offset) fades well within the margin below the card, so the frame's edge never cuts a visible shadow.
  const blur = 12 * RENDER_SCALE;
  const offset = 6 * RENDER_SCALE;
  const shadow = Buffer.from(
    `<svg width="${FULL_SIZE.width}" height="${FULL_SIZE.height}">` +
      `<filter id="blur" x="-10%" y="-10%" width="120%" height="120%"><feGaussianBlur stdDeviation="${blur}"/></filter>` +
      `<rect x="${left}" y="${top + offset}" width="${width}" height="${height}" rx="${radius}" fill="rgba(0,0,0,0.28)" filter="url(#blur)"/>` +
      `</svg>`,
  );
  const render = await sharp({
    create: {
      width: FULL_SIZE.width,
      height: FULL_SIZE.height,
      channels: 4,
      background: CANVAS[theme],
    },
  })
    .composite([{ input: shadow }, { input: rounded, left, top }])
    .png()
    .toBuffer();
  return {
    render,
    toFrame: (box) => ({ ...box, x: left / RENDER_SCALE + box.x, y: top / RENDER_SCALE + box.y }),
  };
}

/** One entry of crops.json, in the full render's pixels. */
interface Crop {
  scene: ScreenshotScene;
  store: string;
  full: string;
  size: { width: number; height: number };
  window: { left: number; top: number; width: number; height: number };
}

/** Filled as the scenes write their files; the last test writes crops.json. */
const crops = new Map<ScreenshotScene, Crop>();

/** Each file is checked after it landed: the store wants exactly its size, without alpha. */
async function writeScene(
  name: ScreenshotScene,
  composition: Composition,
  theme: Theme,
  focus: Focus,
): Promise<void> {
  // Two tests naming one scene would overwrite each other's files.
  if (crops.has(name)) throw new Error(`${name} was already written`);
  const { render } = composition;
  const rendered = await sharp(render).metadata();
  expect({ width: rendered.width, height: rendered.height }, `${name} rendered at scale`).toEqual(
    FULL_SIZE,
  );
  // 4:4:4 keeps chroma at full resolution, so colored text and thin colored edges do not fringe; mozjpeg shrinks the file at the same quality.
  const jpeg = { quality: 92, chromaSubsampling: "4:4:4", mozjpeg: true } as const;

  const fullPath = join(outputDir, fullFile(name));
  await sharp(render).flatten({ background: CANVAS[theme] }).jpeg(jpeg).toFile(fullPath);
  await expectJpeg(fullPath, FULL_SIZE);

  const window = storeWindow(name, { ...focus, fit: composition.toFrame(focus.fit) });
  const region = {
    left: Math.round(window.x * RENDER_SCALE),
    top: Math.round(window.y * RENDER_SCALE),
    width: Math.round(window.width * RENDER_SCALE),
    height: Math.round(window.height * RENDER_SCALE),
  };
  const storePath = join(outputDir, storeFile(name));
  await sharp(render)
    .extract(region)
    .flatten({ background: CANVAS[theme] })
    .jpeg(jpeg)
    .toFile(storePath);
  await expectJpeg(storePath, STORE_SIZE);
  crops.set(name, {
    scene: name,
    store: storeFile(name),
    full: fullFile(name),
    size: { ...FULL_SIZE },
    window: region,
  });
  console.log(
    `${locale.storeLocale} ${name}: store crop at (${Math.round(window.x)}, ${Math.round(window.y)})`,
  );
}

async function expectJpeg(path: string, size: { width: number; height: number }): Promise<void> {
  const { width, height, channels, format } = await sharp(path).metadata();
  expect({ width, height, channels, format }, `${path} is an RGB JPEG of the right size`).toEqual({
    ...size,
    channels: 3,
    format: "jpeg",
  });
}

/** Content wider than the pinned popup fails here: it would scroll inside the card, so the shot would not show it whole.
 *  A popup no wider than the window is shown whole: the window centers on the card, not on the focus. */
async function capturePopup(
  page: Page,
  name: ScreenshotScene,
  theme: Theme,
  focus: Focus,
): Promise<void> {
  const card = await boxOf(page.locator("html"));
  const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(scrollWidth, `${name}'s content fits the popup's width`).toBeLessThanOrEqual(card.width);
  const fit =
    card.width <= WINDOW.width ? { ...focus.fit, x: card.x, width: card.width } : focus.fit;
  const placed = { ...focus, fit };
  const cut = await linesCutBy(page, placeWindow(name, placed));
  expect(cut, `${name}'s window edges cut through no line of text`).toEqual([]);
  const popup = await page.screenshot({ type: "png", animations: "disabled" });
  await writeScene(name, await framePopup(popup, theme), theme, placed);
}

// --- Scenes -------------------------------------------------------------------------
// Numbered like their files (the order in docs/store-listing.md); scene 09 runs
// first because its provider must still be unconnected.

test("09 settings: a Save & test that fails on a rejected key", async () => {
  const page = await openPopup("Settings");
  const openai = providerRow(page, "openai");
  await openai.header.click();
  await openai.row.getByLabel(msg("providers_openai_apiKey")).fill(OPENAI_REVOKED_KEY);
  await saveAndTest(openai.row).click();
  const verdict = openai.row.getByRole("alert");
  await expect(
    verdict.getByText(msg("settings_validation_authentication_title"), { exact: true }),
  ).toBeVisible();
  await expect(
    verdict.getByText(msg("settings_validation_authentication"), { exact: true }),
  ).toBeVisible();
  await expect(verdict.locator("summary")).toHaveText(msg("errors_details"));
  await expect(verdict.locator("details")).not.toHaveAttribute("open");
  await expect(openai.chip("not_connected")).toBeVisible();
  await fitPopup(page, "Settings");
  // The failed test scrolled the view to its button; back at the top the rows around the failed card are in view.
  await scrollView(page, "start");
  // The window starts in the gap above the Google row and reaches past the card's bottom edge: the failed card, its verdict and the card's corners.
  const card = await boxOf(page.locator("html"));
  const google = await boxOf(providerRow(page, "google").row);
  const above = await boxOf(providerRow(page, "azure").row);
  const top = (above.y + above.height + google.y) / 2;
  expect(top + WINDOW.height, "the window reaches past the card's bottom edge").toBeGreaterThan(
    card.y + card.height + EDGE_MARGIN,
  );
  await capturePopup(
    page,
    "09-settings-save-test-error",
    "light",
    await windowFrom(page, google, top),
  );
  await page.close();
});

test("connect the OpenAI and OpenAI-compatible providers", async () => {
  const page = await openPopup("Settings");
  await connectProvider(page, "openai", [["providers_openai_apiKey", "sk-store-screenshots"]]);
  await connectProvider(page, "custom", [
    ["providers_custom_baseUrl", `${server.origin}/v1`],
    ["providers_custom_voices", CUSTOM_VOICES],
  ]);
  await page.close();
});

test("01 context menu on a web page", async () => {
  // Headless Chromium cannot show its native context menu, so the page draws one: a text-selection menu with the
  // extension's submenu open, the item titles from the built locale file and the icon from the build.
  const title = (key: string) => msg(`context_menu_${key}`);
  const icon = `data:image/png;base64,${readFileSync(join(BUILD_DIR, "icons/32.png")).toString("base64")}`;

  // The page needs no extension, so a plain browser renders it at frame size and render scale directly.
  const browser = await chromium.launch({ channel: "chromium" });
  try {
    const page = await browser.newPage({ viewport: STORE_SIZE, deviceScaleFactor: RENDER_SCALE });
    await page.setContent(
      contextMenuScene({
        icon,
        items: [
          title("read_aloud"),
          title("read_aloud_1_25x"),
          title("read_aloud_1_5x"),
          title("read_aloud_2x"),
        ],
        download: title("download"),
        stop: title("stop_reading"),
      }),
    );
    await placeMenus(page);
    // A menu is as wide as its widest item, so the set's wording sets it; the highlighted paragraph and both menus must still fit the crop.
    const fit = union(
      await boxOf(page.locator(".selection")),
      await boxOf(page.locator(".main-menu")),
      await boxOf(page.locator(".sub-menu")),
    );
    const render = await page.screenshot({ type: "png", animations: "disabled" });
    await writeScene("01-context-menu", { render, toFrame: (box) => box }, "light", {
      fit,
      pad: 10,
      anchor: "top",
    });
  } finally {
    await browser.close();
  }
});

test("02 preferences: the voice picker", async () => {
  const page = await openPopup("Preferences");
  // The first connected provider's first voice was picked automatically.
  await openVoicePicker(page, "Alloy");
  await voiceRow(page, "Nova").click();
  await expect(voiceTrigger(page, "Nova")).toBeVisible();
  await scrollForPicker(page);

  await openVoicePicker(page, "Nova");
  for (const voice of FAVORITES) {
    await voiceRow(page, voice)
      .locator("..")
      .getByTitle(msg("preferences_favorite"), { exact: true })
      .click();
  }
  await favoritesChip(page).click();
  await expect(voiceRow(page, "Adam")).toBeVisible();
  await capturePopup(page, "02-preferences-voice-picker", "light", await pickerFocus(page));
  await page.close();
});

test("04 sandbox: the mini-player during a read", async () => {
  const page = await openPopup("Sandbox");
  await expect(
    page.getByText(msg("sandbox_privacy", msg("providers_openai_name")), { exact: true }),
  ).toBeVisible();
  // A passage long enough to fill the text box, so the crop at the popup's bottom shows text being read above the player, not an empty box.
  await page.getByLabel(msg("sandbox_textarea_label")).fill(sandboxText(copy));
  await page.getByRole("button", { name: exactly(msg("player_play")) }).click();
  // The shot waits for the first chunk to play a while, so the timeline is visibly under way.
  await playbackReaches(() => readPlayback(extension), "playing", {
    where: (doc) => doc.currentTime > 6,
  });
  const pause = playerPause(page);
  await expect(pause).toBeVisible();
  // The window reaches from a line boundary of the text box down past the card's bottom edge, so the text above the player is
  // cut between two lines and the crop ends on the card's corners.
  const card = await boxOf(page.locator("html"));
  const player = await boxOf(pause.locator(".."));
  const textarea = page.getByLabel(msg("sandbox_textarea_label"));
  const bottom = card.y + card.height + EDGE_MARGIN;
  const top = await lineBoundary(textarea, bottom - WINDOW.height, "below");
  await capturePopup(page, "04-sandbox-player", "light", await windowFrom(page, player, top));
  await pause.click();
  await page.close();
});

test("03 settings: the provider accordion", async () => {
  const page = await openPopup("Settings");
  const openai = providerRow(page, "openai");
  await openai.header.click();
  await expect(saveAndTest(openai.row)).toBeVisible();
  await fitPopup(page, "Settings");
  // The window reaches from above the card's top edge down into the gap under the expanded OpenAI card; the view is
  // scrolled the few pixels that put that gap at the window's bottom edge.
  const card = await boxOf(page.locator("html"));
  const bottom = card.y - EDGE_MARGIN + WINDOW.height;
  const expanded = await boxOf(openai.row);
  const below = await boxOf(
    page.getByTestId(`provider-${PROVIDER_IDS[PROVIDER_IDS.indexOf("openai") + 1]}`),
  );
  await scrollViewBy(page, (expanded.y + expanded.height + below.y) / 2 - bottom);
  const column = await boxOf(openai.row);
  await capturePopup(
    page,
    "03-settings-providers",
    "light",
    await windowFrom(page, column, card.y - EDGE_MARGIN),
  );
  await page.close();
});

test("05 preferences in the dark theme", async () => {
  const page = await openPopup("Preferences");
  await page
    .getByRole("combobox")
    .filter({ hasText: msg("preferences_theme_system") })
    .click();
  await page.getByRole("option", { name: exactly(msg("preferences_theme_dark")) }).click();
  await expect(page.locator("html")).toHaveClass(/dark/);
  await scrollForPicker(page);
  await openVoicePicker(page, "Nova");
  await favoritesChip(page).click();
  await expect(voiceRow(page, "Adam")).toBeVisible();
  await capturePopup(page, "05-preferences-dark", "dark", await pickerFocus(page));
  // Back to the system theme (light in headless Chromium), so the scenes after this one render light again.
  await page.keyboard.press("Escape");
  await page
    .getByRole("combobox")
    .filter({ hasText: msg("preferences_theme_dark") })
    .click();
  await page.getByRole("option", { name: exactly(msg("preferences_theme_system")) }).click();
  await expect(page.locator("html")).not.toHaveClass(/dark/);
  await page.close();
});

test("06 sandbox: the popup opened during a read of the page selection", async () => {
  // The popup opens first so the article opened next is the active tab, the one the mounting Sandbox reads the selection
  // from. The popup is then reloaded so it opens as a user opens it mid-read: the player under way, the banner offering the page's highlighted text.
  const page = await extension.openPopup();
  const article = await extension.context.newPage();
  await article.route(ARTICLE_URL, (route) =>
    route.fulfill({
      contentType: "text/html",
      body: `<!doctype html><html lang="${locale.htmlLang}"><p id="quote">${copy.article.selected}</p></html>`,
    }),
  );
  await article.goto(ARTICLE_URL);
  await article.evaluate(() => {
    const quote = document.getElementById("quote");
    if (!quote) throw new Error("the quote paragraph is missing");
    window.getSelection()?.selectAllChildren(quote);
  });
  await readAloud(page, copy.article.selected);
  await playbackReaches(() => readPlayback(extension), "playing", {
    where: (doc) => doc.currentTime > 4,
  });
  await page.reload();
  const banner = page
    .getByRole("button", { name: exactly(msg("sandbox_use_selection")) })
    .locator("..");
  await expect(banner).toBeVisible();
  const pause = playerPause(page);
  await expect(pause).toBeVisible();
  await fitPopup(page, "Sandbox");
  // The popup came back with the default line; the article goes in again so the crop shows text under the banner, not an empty box.
  const textarea = page.getByLabel(msg("sandbox_textarea_label"));
  await textarea.fill(sandboxText(copy));
  // The fill left the caret, and the box's scroll, at the text's end.
  await textarea.evaluate((node) => node.scrollTo(0, 0));
  // The window reaches from above the card's top edge down to a line boundary of the text box: the corners, the title, the banner
  // and the text's first lines. The boundary is the last that keeps the window's top at least EDGE_MARGIN above the card.
  const card = await boxOf(page.locator("html"));
  const column = await boxOf(banner);
  const bottom = await lineBoundary(textarea, card.y - EDGE_MARGIN + WINDOW.height, "above");
  await capturePopup(
    page,
    "06-sandbox-reading-page",
    "light",
    await windowFrom(page, column, bottom - WINDOW.height),
  );
  await pause.click();
  await article.close();
  await page.close();
});

test("07 preferences: the voice and its prosody controls", async () => {
  const settings = await openPopup("Settings");
  await connectProvider(settings, "azure", [
    ["providers_azure_subscriptionKey", "store-screenshots-azure"],
  ]);
  await settings.close();

  const page = await openPopup("Preferences");
  // Nova's selection left the picker filtered to multilingual voices; Jenny speaks one language, so the filter goes back to all first.
  await page
    .getByRole("combobox")
    .filter({ hasText: msg("preferences_multilingual") })
    .click();
  await page.getByRole("option", { name: exactly(msg("preferences_chips_all")) }).click();
  await openVoicePicker(page, "Nova");
  await voiceRow(page, "Jenny").click();
  await expect(voiceTrigger(page, "Jenny")).toBeVisible();
  for (const key of ["speed", "pitch", "volume", "style"]) {
    await expect(page.getByText(msg(`preferences_${key}`), { exact: true })).toBeVisible();
  }
  await fitPopup(page, "Preferences");
  // The Voice & prosody card whole, the window ending in the gap before the Audio format heading. With its heading the card
  // fits the window in no language, so the view is scrolled until the heading has just left it.
  //   card and the gaps around it fit the window           -> the window starts in the gap between the heading and the card's top border
  //   card taller than that (its text is taller in some languages) -> the window starts EDGE_MARGIN above the popup's top edge, showing its corners
  //   card too tall for either                              -> the scene fails
  const section = page.getByText(msg("preferences_title"), { exact: true }).locator("..");
  const heading = await boxOf(section.getByText(msg("preferences_title"), { exact: true }));
  await scrollViewBy(page, heading.y + heading.height);
  const prosody = await boxOf(section.locator("> div").last());
  const next = await boxOf(page.getByText(msg("preferences_formats_title"), { exact: true }));
  const logo = await boxOf(page.getByText(msg("app_name"), { exact: true }));
  const inside = prosody.y - 4;
  const top = inside + WINDOW.height <= next.y ? inside : -EDGE_MARGIN;
  const bottom = top + WINDOW.height;
  expect(top, "the window starts above the sidebar's logo").toBeLessThanOrEqual(logo.y);
  expect(prosody.y, "the window starts above the card").toBeGreaterThanOrEqual(top + 2);
  expect(prosody.y + prosody.height, "the window ends under the card").toBeLessThan(bottom - 2);
  expect(next.y, "the window ends above the Audio format heading").toBeGreaterThanOrEqual(bottom);
  await capturePopup(page, "07-preferences-prosody", "light", await windowFrom(page, prosody, top));
  await page.close();
});

test("08 settings: sync and backup", async () => {
  const page = await openPopup("Settings");
  // Scrolled to its end: the Sync, Backup and language cards above the card's bottom edge. The window never enters the last provider row.
  //   cards fill the window less EDGE_MARGIN    -> reaches EDGE_MARGIN past the card's bottom edge, its top in the gap before the Sync heading
  //   cards shorter than that (some languages)  -> top edge at the gap's start; the backdrop under the card grows (about 50 px in the Chinese sets)
  await scrollView(page, "end");
  await expect(
    page.getByRole("switch", { name: exactly(msg("settings_sync_label")) }),
  ).toBeChecked();
  const card = await boxOf(page.locator("html"));
  const heading = page.getByText(msg("settings_sync_title"), { exact: true });
  const sync = await boxOf(heading);
  const lastRow = await boxOf(
    page.getByTestId(`provider-${PROVIDER_IDS[PROVIDER_IDS.length - 1]}`),
  );
  const gapTop = lastRow.y + lastRow.height;
  const lowest = card.y + card.height + EDGE_MARGIN - WINDOW.height;
  const top = Math.max(lowest, gapTop + 4);
  expect(top, "the window starts above the Sync heading").toBeLessThanOrEqual(sync.y - 4);
  const column = await boxOf(heading.locator(".."));
  await capturePopup(page, "08-settings-sync", "light", await windowFrom(page, column, top));
  await page.close();
});

test("10 preferences: the formats, the theme, and the shortcuts", async () => {
  const page = await openPopup("Preferences");
  // Scrolled to its end: the Audio format, Appearance and Keyboard shortcuts cards. The window starts in the gap above the
  // Audio format heading and reaches past the card's bottom edge.
  await scrollView(page, "end");
  const card = await boxOf(page.locator("html"));
  const heading = page.getByText(msg("preferences_formats_title"), { exact: true });
  const top = (await boxOf(heading)).y - EDGE_MARGIN;
  const column = await boxOf(heading.locator(".."));
  expect(top + WINDOW.height, "the window reaches past the card's bottom edge").toBeGreaterThan(
    card.y + card.height + EDGE_MARGIN,
  );
  await capturePopup(
    page,
    "10-preferences-shortcuts",
    "light",
    await windowFrom(page, column, top),
  );
  await page.close();
});

// Last: in serial mode a failed scene stops the run here, so a partial crops.json is never written (the previous run's is
// already gone). In the scenes' order, whatever order they ran in; a scene the package lists and no test here wrote fails
// the set, so the website never asks for a file no set has.
test("crops.json: where each store crop sits in its full render", () => {
  const ordered = SCREENSHOT_SCENES.map((scene) => {
    const crop = crops.get(scene);
    if (!crop) throw new Error(`${scene} was not rendered`);
    return crop;
  });
  writeFileSync(cropsPath, `${JSON.stringify(ordered, null, 2)}\n`);
  console.log(`${locale.storeLocale} crops.json: ${ordered.length} scenes`);
});

// --- Sample text ------------------------------------------------------------------
// The article and the Sandbox passage, in the set's language: store-screenshots-copy.ts.

/** Any URL the browser can hold a selection on; the scene serves the response itself. */
const ARTICLE_URL = "http://article.test/reading-the-web-with-your-ears";

// --- The context menu page ------------------------------------------------------

interface ContextMenuScene {
  /** The extension icon's src; a data: URL, since setContent serves no files. */
  icon: string;

  /** The read-aloud items, in menu order. */
  items: string[];

  /** A fixed label; only the search item's quoted selection is ever elided. */
  download: string;

  /** The stop item's label, set apart by a separator. */
  stop: string;
}

/** Elides the search item's quoted selection the way Chrome does, then puts the menus just under the selection's first line,
 *  inside the article's width. Every other item is a fixed label, so one that still does not fit fails the scene: no scene ships clipped.
 *    elision   -> graphemes off the selection's end, whole words where the language has them, then an ellipsis
 *    main menu -> under the selection's first line, over the lines below it; the scene's focus still unions the whole
 *                 selection with both menus, and the submenu's bottom, not the selection's, sets that box's lower edge
 *    submenu   -> beside the open item; both stay inside the article's width */
async function placeMenus(page: Page): Promise<void> {
  const clipped = await page.evaluate(() => {
    const node = (selector: string) => {
      const found = document.querySelector<HTMLElement>(selector);
      if (!found) throw new Error(`${selector} is missing from the scene`);
      return found;
    };
    const quoted = node(".item .quoted");
    const searchItem = node(".item.search");
    const segmenter = new Intl.Segmenter(document.documentElement.lang, {
      granularity: "grapheme",
    });
    // An item fits when its text ends inside its padding: scrollWidth would let the text run over the right padding to the border.
    const fits = (item: HTMLElement) => {
      const range = document.createRange();
      range.selectNodeContents(item);
      const text = range.getBoundingClientRect();
      const box = item.getBoundingClientRect();
      return text.right <= box.right - parseFloat(getComputedStyle(item).paddingRight) + 0.5;
    };
    let text = quoted.textContent ?? "";
    while (!fits(searchItem) && text.length > 0) {
      const graphemes = [...segmenter.segment(text)].map((segment) => segment.segment);
      graphemes.pop();
      text = graphemes.join("");
      if (text.includes(" ")) text = text.slice(0, text.lastIndexOf(" "));
      quoted.textContent = `${text}\u2026`;
    }
    const selection = node(".selection");
    const first = selection.getClientRects()[0] ?? selection.getBoundingClientRect();
    const main = node(".main-menu");
    const sub = node(".sub-menu");
    const open = node(".item.open");
    const right = selection.getBoundingClientRect().right;
    main.style.left = `${Math.min(first.right - 24, right - main.offsetWidth - sub.offsetWidth + 6)}px`;
    main.style.top = `${first.bottom + 2}px`;
    sub.style.left = `${main.offsetLeft + main.offsetWidth - 6}px`;
    sub.style.top = `${main.offsetTop + open.offsetTop - 6}px`;
    return [...document.querySelectorAll<HTMLElement>(".item")]
      .filter((item) => !fits(item))
      .map((item) => item.textContent ?? "");
  });
  expect(clipped, "every menu item fits its menu's width").toEqual([]);
}

function contextMenuScene(scene: ContextMenuScene): string {
  const { article, menu } = copy;
  const item = (label: string) => `<li class="item">${label}</li>`;
  // The whole selection, quoted the language's way; placeMenus elides it to the menu's width.
  const [before, after] = menu.search.split("$1");
  const search = `<li class="item search">${before}<span class="quoted">${article.selected}</span>${after}</li>`;
  // Laid out in frame pixels at a reading size larger than a desktop article's natural one: the store crop shows it at about 2x more.
  // The document's language picks the host's fallback face for scripts the page's font stack lacks (the Han glyph forms differ by region).
  return `<!doctype html>
<html lang="${locale.htmlLang}">
<head>
<meta charset="utf-8">
<style>
  html, body { margin: 0; height: 100%; background: #fff; }
  body {
    font-family: -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
    color: #1c1917; -webkit-font-smoothing: antialiased;
  }
  .bar { height: 68px; background: #f5f5f4; border-bottom: 1px solid #e7e5e4; }
  .bar .url {
    position: absolute; top: 17px; left: 192px; width: 876px; height: 34px;
    border-radius: 17px; background: #fff; border: 1px solid #e7e5e4;
    font-size: 16px; color: #78716c; line-height: 34px; padding-left: 17px;
  }
  main { max-width: 600px; margin: 64px auto 0; }
  .kicker { font-size: 15px; font-weight: 700; letter-spacing: 0.08em; color: #b45309; text-transform: uppercase; }
  h1 { font-size: 38px; line-height: 1.15; margin: 14px 0 24px; font-weight: 800; letter-spacing: -0.01em; }
  p { font-size: 20px; line-height: 1.6; margin: 0 0 26px; color: #292524; }
  .selection { background: #b4d5fe; color: #1c1917; }
  .menu {
    position: absolute; padding: 6px 0; margin: 0; list-style: none;
    background: #fff; border: 1px solid #d6d3d1; border-radius: 10px;
    box-shadow: 0 10px 28px rgba(0, 0, 0, 0.18); font-size: 15px; color: #1c1917;
  }
  .item { padding: 5px 14px 5px 40px; line-height: 20px; position: relative; white-space: nowrap; }
  .item.open { background: #e7e5e4; }
  .item.parent::after {
    content: ""; position: absolute; right: 14px; top: 10px; border: 5px solid transparent;
    border-left-color: #57534e;
  }
  .item img { position: absolute; left: 12px; top: 6px; width: 18px; height: 18px; }
  .sep { height: 1px; margin: 5px 0; background: #e7e5e4; }
  .menu { width: max-content; max-width: 360px; }
  .main-menu { min-width: 260px; }
  .sub-menu { min-width: 196px; }
</style>
</head>
<body>
  <div class="bar"><div class="url">example.org/reading-the-web-with-your-ears</div></div>
  <main>
    <div class="kicker">${article.kicker}</div>
    <h1>${article.title}</h1>
    <p class="lede">${article.lede}</p>
    <p><span class="selection">${article.selected}</span></p>
  </main>
  <ul class="menu main-menu">
    ${item(menu.copy)}
    ${search}
    ${item(menu.print)}
    <li class="sep"></li>
    <li class="item open parent"><img src="${scene.icon}" alt="">${msg("app_name")}</li>
    <li class="sep"></li>
    ${item(menu.inspect)}
  </ul>
  <ul class="menu sub-menu">
    ${scene.items.map((label) => item(label)).join("\n    ")}
    ${item(scene.download)}
    <li class="sep"></li>
    ${item(scene.stop)}
  </ul>
</body>
</html>`;
}
