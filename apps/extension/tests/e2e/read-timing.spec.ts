import { readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import type { Playback } from "../../src/lib/audio/playback";
import { connectFakeServer } from "./fake-provider/connect";
import { silentMp3 } from "./fake-provider/mp3";
import { speechSince } from "./fake-provider/requests";
import {
  DEFAULT_AUDIO_SECONDS,
  type FakeSpeechServer,
  type RecordedRequest,
  startFakeSpeechServer,
} from "./fake-provider/server";
import { type ExtensionSession, launchExtension, request, stopBackground } from "./fixtures";
import {
  installPopupRecorder,
  type PopupObservations,
  type PopupRecorderOptions,
  readPopupObservations,
} from "./page-recorder";
import { historyReaches, type PlaybackEntry, playbackReaches } from "./playback-waits";
import {
  medianRows,
  READ_TIMING_REPORT,
  type ReadSpans,
  type ReadTimeline,
  renderReadTimingReport,
  renderTable,
  type ScenarioTiming,
  spansOf,
  writeReadTimingReport,
} from "./read-timing-report";
import { SANDBOX_TEXT } from "./scenarios";

// Where a read's time goes, measured on the built extension against the loopback fake server, so the extension's own
// share is read apart from the provider's. Consecutive reads never share a text, so the single-record audio cache
// never answers a timed read. The stamps and what each span means: read-timing-report.ts, which renders the report
// checks.yml posts.
//   held reply     -> a known provider delay, which must land in the Provider column and nowhere else (the control)
//   stopped        -> the background and the offscreen document gone, as after about 30 s idle: a read's cold start

test.describe.configure({ mode: "serial" });

/** Reads per scenario; the table reports the median. */
const RUNS = 3;

/** A loopback reply held this long stands in for a provider's synthesis time. */
const HELD_MS = 400;

/** A held reply may read a millisecond or so early: Node times its timers on its own loop clock, not Date.now()'s. */
const TIMER_SLACK_MS = 5;

/** Forty paragraphs, about 15 thousand characters: an article's length, four requests at the provider's budget. */
const LONG_TEXT = Array.from(
  { length: 40 },
  (_, i) =>
    `Paragraph ${i + 1} of the article. The extension splits a selection into sentences, packs them into ` +
    "requests up to the provider's limit, and sends those requests a few at a time. Every reply is received " +
    "and the pieces are joined into one audio file, which is stored and handed to the player. A long " +
    "selection therefore waits for all of its requests before the first word sounds.",
).join("\n\n");

/** About 15 characters of prose per second of speech. */
const CHARS_PER_SECOND = 15;

/** The OpenAI-compatible provider's request budget in characters (providers/custom.ts), which splits a long text. */
const REQUEST_BUDGET = 4096;

/** The key Save & test stores; every request to the fake server carries it. */
const API_KEY = "fake-key-timing";

/** The report's column headings, spelled here on their own so a renderer that mislabels a column fails the control. */
const HEADINGS: Record<keyof ReadSpans, string> = {
  startup: "Startup",
  beforeSynthesis: "Before synthesis",
  provider: "Provider",
  afterSynthesis: "After synthesis",
  player: "Player",
  total: "Total",
};

interface Scenario {
  label: string;
  text: string;
  heldMs: number;
  background: "running" | "stopped";
}

const SCENARIOS: Scenario[] = [
  { label: "short text", text: SANDBOX_TEXT, heldMs: 0, background: "running" },
  { label: "long text", text: LONG_TEXT, heldMs: 0, background: "running" },
  { label: "short text, held reply", text: SANDBOX_TEXT, heldMs: HELD_MS, background: "running" },
  { label: "short text, background stopped", text: SANDBOX_TEXT, heldMs: 0, background: "stopped" },
];

let server: FakeSpeechServer;
let extension: ExtensionSession;
let popup: Page;
const results: ScenarioTiming[] = [];

test.beforeAll(async () => {
  server = await startFakeSpeechServer();
  extension = await launchExtension("cloud-speech-read-timing-e2e-");
  popup = await extension.openPopup();
  await popup.evaluate(installPopupRecorder, {
    api: "chrome",
    bannerTitle: "Could not read aloud",
  } satisfies PopupRecorderOptions);
  await connectFakeServer(popup, server, API_KEY);
});

test.afterAll(async () => {
  try {
    await extension?.close();
  } finally {
    await server?.close();
  }
});

test.afterEach(() => {
  server.replyDelayMs = 0;
  server.audioSeconds = DEFAULT_AUDIO_SECONDS;
});

/** The source uses WXT's `browser`, never this global, so nothing else brings its typings in. */
declare const chrome: {
  storage: { session: { get(key: string): Promise<Record<string, unknown>> } };
};

/** One read's text; the run number keeps consecutive reads apart. */
function textOf(scenario: Scenario, run: number): string {
  return `${scenario.text} Read ${run}.`;
}

/** Read from the popup page, never the background worker: a stopped worker's handle waits for a restart. */
async function playback(): Promise<Playback> {
  const stored = await popup.evaluate(() => chrome.storage.session.get("playback"));
  return (stored.playback as Playback | undefined) ?? { status: "idle", epoch: 0, rate: 1 };
}

function observations(): Promise<PopupObservations> {
  return popup.evaluate(readPopupObservations);
}

/** The playback document's writes after the first `seen`, as the popup recorded them. */
async function historySince(seen: number): Promise<{ playbackHistory: PlaybackEntry[] }> {
  return { playbackHistory: (await observations()).playbackHistory.slice(seen) };
}

function completedAt(entry: RecordedRequest): number {
  if (entry.status !== "completed") throw new Error(`${entry.kind} request ${entry.status}`);
  return entry.completedAt;
}

/** One read: the message, its stamps at the server and in the popup, then a stop. */
async function timedRead(
  scenario: Scenario,
  run: number,
): Promise<ReadTimeline & { requests: number }> {
  if (scenario.background === "stopped") await stopBackground(extension, popup);
  const marker = server.mark();
  const seen = (await observations()).playbackHistory.length;

  const { sentAt } = await request(popup, "readAloud", { text: textOf(scenario, run) });
  const played = (entry: PlaybackEntry) => entry.doc.status === "playing" && entry.doc.duration > 0;
  const history = await historyReaches(() => historySince(seen), played, { timeout: 20_000 });
  const claimed = history.find((entry) => entry.doc.status === "synthesizing");
  const playing = history.find((entry) => entry.doc.status === "playing");
  const player = history.find(played);
  if (!claimed || !playing || !player) throw new Error("the read's document writes are incomplete");

  // A voice-list fetch happens at the background's start and on a popup mount, nowhere else: none means the
  // background ran through the read, and one between the message and the claim means the read waited for a
  // fresh background to start.
  const voices = server.since(marker).filter((r) => r.kind === "voices");
  const speech = speechSince(server, marker);
  if (scenario.background === "running") {
    expect(voices).toEqual([]);
  } else {
    expect(voices.map((r) => r.receivedAt >= sentAt && completedAt(r) <= claimed.at)).toEqual([
      true,
    ]);
  }
  expect(speech.length).toBeGreaterThan(0);

  await request(popup, "stopReading");
  await playbackReaches(playback, "idle");

  return {
    sentAt,
    claimedAt: claimed.at,
    firstRequestAt: Math.min(...speech.map((r) => r.receivedAt)),
    lastReplyAt: Math.max(...speech.map(completedAt)),
    playingAt: playing.at,
    playerAt: player.at,
    requests: speech.length,
  };
}

for (const scenario of SCENARIOS) {
  test(`times a read: ${scenario.label}`, async () => {
    server.replyDelayMs = scenario.heldMs;
    // Every reply carries one full request's worth of speech, at the provider's budget for a long text.
    const chunk = Math.min(textOf(scenario, 1).length, REQUEST_BUDGET);
    server.audioSeconds = Math.ceil(chunk / CHARS_PER_SECOND);
    const replyBytes = silentMp3(server.audioSeconds).byteLength;

    const runs: ReadSpans[] = [];
    let requests = 0;
    for (let run = 1; run <= RUNS; run++) {
      const timeline = await timedRead(scenario, run);
      requests = timeline.requests;
      runs.push(spansOf(timeline));
    }

    results.push({
      label: scenario.label,
      chars: textOf(scenario, 1).length,
      requests,
      audioBytes: requests * replyBytes,
      heldMs: scenario.heldMs,
      runs,
    });
  });
}

test("writes the report checks.yml posts, with the held delay in its Provider column alone", () => {
  writeReadTimingReport(renderReadTimingReport(results));
  const written = readFileSync(READ_TIMING_REPORT, "utf8");
  const rows = medianRows(results);
  // The published file carries this very table, so the cells read below are the ones the comment shows.
  expect(written).toContain(renderTable(rows, 2));

  const [header = []] = rows;
  const column = (heading: string) => {
    const index = header.indexOf(heading);
    if (index < 0) throw new Error(`the table has no ${heading} column`);
    return index;
  };
  const row = (label: string) => {
    const found = rows.find((r) => r[0]?.startsWith(`${label} (`));
    if (!found) throw new Error(`the table has no row for ${label}`);
    return found;
  };
  const value = (label: string, heading: string) => Number(row(label)[column(heading)]);
  for (const scenario of SCENARIOS) row(scenario.label);

  // Each column is the span between its two stamps, in the legend's order; distinct widths tell any two apart.
  expect(
    spansOf({
      sentAt: 0,
      claimedAt: 10,
      firstRequestAt: 30,
      lastReplyAt: 60,
      playingAt: 100,
      playerAt: 150,
    }),
  ).toEqual({
    startup: 10,
    beforeSynthesis: 20,
    provider: 30,
    afterSynthesis: 40,
    player: 50,
    total: 150,
  });

  // The control, by the comment's own headings: a delay the server owns shows as the provider's, once, and in
  // no other column.
  expect(value("short text, held reply", HEADINGS.provider)).toBeGreaterThanOrEqual(
    HELD_MS - TIMER_SLACK_MS,
  );
  expect(value("short text", HEADINGS.provider)).toBeLessThan(HELD_MS / 2);
  for (const span of ["startup", "beforeSynthesis", "afterSynthesis", "player"] as const) {
    expect(value("short text, held reply", HEADINGS[span])).toBeLessThan(HELD_MS / 2);
  }
  expect(value("short text, background stopped", HEADINGS.startup)).toBeGreaterThan(
    value("short text", HEADINGS.startup),
  );

  // Every read's spans account for its whole total, every published cell is its reads' median (at least half of
  // them at or below it, at least half at or above it), and the long text took more than one request.
  for (const scenario of results) {
    for (const run of scenario.runs) {
      const parts =
        run.startup + run.beforeSynthesis + run.provider + run.afterSynthesis + run.player;
      expect(parts).toBe(run.total);
    }
    for (const [span, heading] of Object.entries(HEADINGS) as [keyof ReadSpans, string][]) {
      const published = value(scenario.label, heading);
      const reads = scenario.runs.map((run) => run[span]);
      const half = Math.ceil(reads.length / 2);
      expect(reads.filter((read) => read <= published).length).toBeGreaterThanOrEqual(half);
      expect(reads.filter((read) => read >= published).length).toBeGreaterThanOrEqual(half);
    }
  }
  expect(results.find((s) => s.label === "long text")?.requests).toBeGreaterThan(1);
});

test("no popup console errors across the timed reads", () => {
  expect(extension.consoleErrors).toEqual([]);
});
