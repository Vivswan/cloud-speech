import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { markdownTable } from "markdown-table";
import prettyBytes from "pretty-bytes";

// The stages of one read as the suite observes them from outside the extension, and the Markdown that
// checks.yml puts in the step summary and the sticky PR comment. Every stamp is wall-clock milliseconds on one
// machine: the popup's clock as it saw each playback document write, the fake server's as it read each request
// and finished each reply. The few milliseconds an event takes to reach the popup can shift a short span.

/** Where the suite writes the report; checks.yml reads it from here. */
export const READ_TIMING_REPORT = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../../.output/read-timing.md",
);

/** The report's column per span, in table order. */
const SPAN_COLUMNS: Record<keyof ReadSpans, string> = {
  startup: "Startup",
  beforeSynthesis: "Before synthesis",
  provider: "Provider",
  afterSynthesis: "After synthesis",
  player: "Player",
  total: "Total",
};

/** The span keys, in the columns' order. */
const SPANS = Object.keys(SPAN_COLUMNS) as (keyof ReadSpans)[];

/** The stamps of one read, in the order they happen. */
export interface ReadTimeline {
  /** The popup sent the Read aloud message. */
  sentAt: number;

  /** The background claimed the read (the playback document turned "synthesizing"): its startup, if any, is over. */
  claimedAt: number;

  /** The first synthesis request reached the provider. */
  firstRequestAt: number;

  /** The last synthesis reply had left the provider. */
  lastReplyAt: number;

  /** The playback document turned "playing": the audio received, joined, encoded, and stored. */
  playingAt: number;

  /** The player's first position report: the audio URI reached the offscreen document and loaded there. */
  playerAt: number;
}

/** The spans between consecutive stamps; one read's spans sum to its total. */
export interface ReadSpans {
  startup: number;
  beforeSynthesis: number;
  provider: number;
  afterSynthesis: number;
  player: number;
  total: number;
}

/** One scenario's reads, as the table reports them. */
export interface ScenarioTiming {
  /** The row's name. */
  label: string;

  /** Characters in one read's text. */
  chars: number;

  /** Synthesis requests one read made. */
  requests: number;

  /** Audio bytes one read received. */
  audioBytes: number;

  /** Milliseconds the provider held each reply; 0 for the loopback's own speed. */
  heldMs: number;

  /** One entry per read. */
  runs: ReadSpans[];
}

/** The spans between `t`'s consecutive stamps. */
export function spansOf(t: ReadTimeline): ReadSpans {
  return {
    startup: t.claimedAt - t.sentAt,
    beforeSynthesis: t.firstRequestAt - t.claimedAt,
    provider: t.lastReplyAt - t.firstRequestAt,
    afterSynthesis: t.playingAt - t.lastReplyAt,
    player: t.playerAt - t.playingAt,
    total: t.playerAt - t.sentAt,
  };
}

/** The middle value of `values`, or the mean of the two middle ones for an even count. */
function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const upper = sorted[middle];
  const lower = sorted[middle - 1];
  if (upper === undefined) throw new Error("median of nothing");
  return sorted.length % 2 === 1 || lower === undefined ? upper : (lower + upper) / 2;
}

function count(n: number, noun: string): string {
  return `${n.toLocaleString("en-US")} ${noun}${n === 1 ? "" : "s"}`;
}

function ms(value: number): string {
  return String(Math.round(value));
}

function readLabel(scenario: ScenarioTiming): string {
  const held = scenario.heldMs > 0 ? `, each reply held ${scenario.heldMs} ms` : "";
  return `${scenario.label} (${count(scenario.chars, "char")}, ${count(scenario.requests, "request")}${held})`;
}

/** The medians table, header first and one row per scenario: what the report prints and the control reads. */
export function medianRows(scenarios: ScenarioTiming[]): string[][] {
  return [
    ["Read", "Audio", ...SPANS.map((span) => SPAN_COLUMNS[span])],
    ...scenarios.map((scenario) => [
      readLabel(scenario),
      prettyBytes(scenario.audioBytes),
      ...SPANS.map((span) => ms(median(scenario.runs.map((run) => run[span])))),
    ]),
  ];
}

function everyReadRows(scenarios: ScenarioTiming[]): string[][] {
  return [
    ["Read", "Run", ...SPANS.map((span) => SPAN_COLUMNS[span])],
    ...scenarios.flatMap((scenario) =>
      scenario.runs.map((run, i) => [
        scenario.label,
        String(i + 1),
        ...SPANS.map((span) => ms(run[span])),
      ]),
    ),
  ];
}

/** GitHub-flavored Markdown of `rows`, the first `left` columns left-aligned and the rest right-aligned. */
export function renderTable(rows: string[][], left: number): string {
  const width = rows[0]?.length ?? 0;
  const align = Array.from({ length: width }, (_, i) => (i < left ? "l" : "r"));
  return markdownTable(rows, { align });
}

/** The whole report: the medians table, what each column means, and every read in a collapsed table. */
export function renderReadTimingReport(scenarios: ScenarioTiming[]): string {
  const runs = scenarios[0]?.runs.length ?? 0;
  return `## Read-aloud timing

Chromium with the built extension and a loopback provider that answers at once. Milliseconds from the popup's Read aloud message. Each cell is its own median over ${runs} reads, so a row's cells need not sum to its Total.

${renderTable(medianRows(scenarios), 2)}

- **Startup**: the message until the background claims the read. Chrome stops an idle background after about 30 s, and the next read first starts it and fetches every configured provider's voice list, a network round trip for a remote list.
- **Before synthesis**: the claim until the first synthesis request reaches the provider: settings, sanitizing, sentence splitting, and after a stop the offscreen document, created anew.
- **Provider**: the first synthesis request's arrival until the last reply has left: the provider's work and network, plus the extension's turnaround between its request rounds. The held row shows a known delay landing here.
- **After synthesis**: the last reply until the playback document turns playing: the audio received, joined, encoded as a data URI, and stored.
- **Player**: the playing state until the player's first position report: the audio URI handed to the offscreen document and loaded there.

Each stamp is the popup's or the fake server's observation, so the few milliseconds an event takes to reach the popup can shift a short span.

<details>
<summary>Every read</summary>

${renderTable(everyReadRows(scenarios), 1)}

</details>
`;
}

/** Writes `markdown` to READ_TIMING_REPORT, creating its folder when the build has not. */
export function writeReadTimingReport(markdown: string): void {
  mkdirSync(dirname(READ_TIMING_REPORT), { recursive: true });
  writeFileSync(READ_TIMING_REPORT, markdown);
}
