import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { type BrowserContext, chromium, expect, type Page, type Worker } from "@playwright/test";
import type { Playback } from "../../src/lib/audio/playback";
import type { RouteId } from "../../src/lib/messaging/protocol";

// Suites load the BUILT extension (chrome-mv3): run `bun run build:chrome` first (the root `test:e2e` script does).

const EXTENSION_PATH = resolve(dirname(fileURLToPath(import.meta.url)), "../../.output/chrome-mv3");

export interface ExtensionSession {
  /** The persistent context over the profile; the background worker and every page hang off it. */
  readonly context: BrowserContext;

  /** The profile this browser runs on; removed by close(). */
  readonly userDataDir: string;

  /** Chrome's id for the unpacked build, read off the background worker's URL. */
  readonly extensionId: string;

  /** Only pages opened through openPopup() are observed; the background is not. */
  readonly consoleErrors: readonly string[];

  openPopup(): Promise<Page>;

  /** Removes the profile whether or not the browser close succeeds. */
  close(): Promise<void>;
}

export function launchExtension(
  profilePrefix: string,
  options: LaunchOptions = {},
): Promise<ExtensionSession> {
  return launchExtensionOn(mkdtempSync(join(tmpdir(), profilePrefix)), options);
}

export interface LaunchOptions {
  /** Extra Chromium flags; v1-upgrade's offline run maps every host but loopback to NOTFOUND through one. */
  readonly args?: readonly string[];

  /** Pixels per CSS pixel in every page's screenshot; the store screenshots render at theirs. */
  readonly deviceScaleFactor?: number;

  /** The browser's UI language, which the popup follows through chrome.i18n. */
  readonly locale?: string;
}

/** The returned session owns the profile from here: its close() removes it, and so does a failed launch.
 *  Suites that need a browser restart on the same profile relaunch through this instead of a fresh profile. */
export async function launchExtensionOn(
  userDataDir: string,
  options: LaunchOptions = {},
): Promise<ExtensionSession> {
  let context: BrowserContext | undefined;
  const close = async () => {
    try {
      await context?.close();
    } finally {
      rmSync(userDataDir, { recursive: true, force: true });
    }
  };

  try {
    // `@playwright/test` is held at 1.65 (package.json): 1.66.1 bundles Chromium 161, whose extension service worker leaves
    // an aborted fetch's connection open, so the superseded-read scenario never sees its cancel reach the fake server.
    const launched = await chromium.launchPersistentContext(userDataDir, {
      channel: "chromium",
      // Extensions require the NEW headless mode (Playwright's chromium channel).
      headless: true,
      deviceScaleFactor: options.deviceScaleFactor,
      locale: options.locale,
      args: [
        `--disable-extensions-except=${EXTENSION_PATH}`,
        `--load-extension=${EXTENSION_PATH}`,
        ...(options.args ?? []),
      ],
    });
    context = launched;

    const worker = await serviceWorkerOf(launched);
    const extensionId = new URL(worker.url()).host;
    const consoleErrors: string[] = [];

    return {
      context: launched,
      userDataDir,
      extensionId,
      consoleErrors,
      async openPopup() {
        const page = await launched.newPage();
        page.on("console", (message) => {
          if (message.type() === "error") consoleErrors.push(message.text());
        });
        await page.goto(`chrome-extension://${extensionId}/popup.html`);
        return page;
      },
      close,
    };
  } catch (error) {
    await close();
    throw error;
  }
}

async function serviceWorkerOf(context: BrowserContext): Promise<Worker> {
  const [worker] = context.serviceWorkers();
  return worker ?? (await context.waitForEvent("serviceworker"));
}

export function background(extension: ExtensionSession): Promise<Worker> {
  return serviceWorkerOf(extension.context);
}

declare const chrome: {
  storage: { session: { get(key: string): Promise<Record<string, unknown>> } };
  offscreen: { closeDocument(): Promise<void> };
  runtime: {
    getContexts(filter: { contextTypes: string[] }): Promise<unknown[]>;
    sendMessage(message: unknown): Promise<unknown>;
  };
};

export async function readPlayback(extension: ExtensionSession): Promise<Playback> {
  const worker = await background(extension);
  const stored = await worker.evaluate(() => chrome.storage.session.get("playback"));
  return (stored.playback as Playback | undefined) ?? { status: "idle", epoch: 0, rate: 1 };
}

/** A background request from a popup page, awaited to its reply: the one barrier that says the handler has finished.
 *  `sentAt` is the page's clock, comparable with the recorder's stamps and the fake server's on the same machine. */
export function request(
  page: Page,
  id: RouteId<"background">,
  payload?: unknown,
): Promise<{ sentAt: number; reply: unknown }> {
  return page.evaluate(
    async ([id, payload]) => {
      const sentAt = Date.now();
      const reply = await chrome.runtime.sendMessage({ to: "background", id, payload });
      return { sentAt, reply };
    },
    [id, payload] as const,
  );
}

/** One entry of the ServiceWorker domain's version list, the fields the stop reads. */
interface WorkerVersion {
  versionId: string;
  scriptURL: string;
  runningStatus: "stopped" | "starting" | "running" | "stopping";
}

/** What Chrome does to an idle extension after about 30 s without a message or audio: the offscreen document is
 *  closed and the background worker stopped, so the next message starts a fresh worker that bootstraps again.
 *  The stop goes through the ServiceWorker domain of a CDP session on `page` (any page of the context); Chrome's
 *  own version events are the signal that it landed, since the Playwright worker list lags behind them. */
export async function stopBackground(extension: ExtensionSession, page: Page): Promise<void> {
  const worker = await background(extension);
  await worker.evaluate(async () => {
    const open = await chrome.runtime.getContexts({ contextTypes: ["OFFSCREEN_DOCUMENT"] });
    if (open.length > 0) await chrome.offscreen.closeDocument();
  });

  const cdp = await extension.context.newCDPSession(page);
  // An update after enable may carry one version alone, so each is merged by id, never taken as the whole list.
  const versions = new Map<string, WorkerVersion>();
  cdp.on("ServiceWorker.workerVersionUpdated", (event: { versions: WorkerVersion[] }) => {
    for (const version of event.versions) versions.set(version.versionId, version);
  });
  const backgroundVersion = (status: WorkerVersion["runningStatus"]) =>
    [...versions.values()].find((v) => v.scriptURL === worker.url() && v.runningStatus === status);
  try {
    await cdp.send("ServiceWorker.enable");
    await expect.poll(() => backgroundVersion("running"), { timeout: 5000 }).toBeDefined();
    const running = backgroundVersion("running");
    if (!running) throw new Error("the background worker is not running");
    await cdp.send("ServiceWorker.stopWorker", { versionId: running.versionId });
    await expect.poll(() => backgroundVersion("stopped"), { timeout: 5000 }).toBeDefined();
  } finally {
    await cdp.detach();
  }
}
