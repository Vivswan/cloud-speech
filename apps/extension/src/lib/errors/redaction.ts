import { stringToUint8Array, uint8ArrayToString } from "uint8array-extras";
import type { TtsProvider } from "@/providers/types";

// Pure text redaction, imported by the page-injected content script through
// lib/errors/log.ts: nothing here may pull a provider, a schema, or the registry.

// Kept hand-written after a registry search on 2026-10-06 ("redact secrets", "mask credentials",
// "scrub api key", "secret regex patterns"): 15 packages bundled for the browser and run against the
// inputs the tests pin. None covers both the configured values and the shape rules inside the
// content-script budget; the one known-values package, @zapier/secret-scrubber, is Node-bound and
// bundles to 222 kB.

type Span = readonly [start: number, end: number];

/** A URL runs to whitespace or to the `)`, quote, or `>` that prose and markup close one with. */
const URL_PATTERN = /\b(?:https?|wss?):\/\/[^\s)'"<>]+/gi;

/** Backslashes are slashes, as browsers parse them; the last `@` before the path ends the user info. */
const URL_USER_INFO = /^([a-z]+:[/\\]+)[^/\\?#]*@/i;

/** Dropped rather than marked: the user info and everything from the first
 *  `?` or `#` on, so what remains reads as origin and path. */
function urlSecretSpans(text: string): Span[] {
  return [...text.matchAll(URL_PATTERN)].flatMap((match) => {
    const url = match[0];
    const spans: Span[] = [];
    const userInfo = url.match(URL_USER_INFO);
    if (userInfo) {
      const [withUserInfo, schemePrefix = ""] = userInfo;
      spans.push([match.index + schemePrefix.length, match.index + withUserInfo.length]);
    }
    const cut = url.search(/[?#]/);
    if (cut !== -1) spans.push([match.index + cut, match.index + url.length]);
    return spans;
  });
}

// Forward matches with a bounded label prefix: a variable-length lookbehind or an unbounded prefix
// rescans from every position, quadratic on a body padded with whitespace or hyphenated words.
//   Bearer <value>               -> the value
//   AKIA/ASIA + 16, AIza + 35    -> the whole key; Google's 39 characters are one short of the opaque run
//   <label>[:=] <value>          -> the value; a label is authorization, signature, or a word ending in token/key/secret
//   40+ opaque chars, no label   -> the whole token
// A quoted value admits no whitespace and none of its own opener, so an unclosed quote opens no value and the scan never rescans.
//   "..." '...' <...>          -> quotes included; a backslash escapes the next character
//   unquoted, then "x... or ") -> a quote followed by key material is part of the value; any other quote ends the run and stays

/** The value after a label or `Bearer`, blanked whole. */
const LABELLED_VALUE = [
  String.raw`"(?:[^"\\\s]|\\\S)+"`,
  String.raw`'(?:[^'\\\s]|\\\S)+'`,
  String.raw`<(?:[^<>\\\s]|\\\S)+>`,
  String.raw`[^\s,;)'"<>]+(?:["'][A-Za-z0-9][^\s,;)'"<>]*)*`,
].join("|");

/** A label stays in the text: the secret is the capture group where a pattern has one, else the whole match. */
const SHAPED_SECRETS = [
  new RegExp(String.raw`\bBearer\s+(${LABELLED_VALUE})`, "gi"),
  /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g,
  /(?<![0-9A-Za-z_-])AIza[0-9A-Za-z_-]{35}(?![0-9A-Za-z_-])/g,
  new RegExp(
    String.raw`\b(?:authorization|signature|[A-Za-z0-9_-]{0,32}(?:token|key|secret))\s*[:=]\s*(${LABELLED_VALUE})`,
    "gi",
  ),
  /[A-Za-z0-9+/=_-]{40,}/g,
];

function matchSpans(text: string, pattern: RegExp): Span[] {
  return [...text.matchAll(pattern)].map((match) => {
    const end = match.index + match[0].length;
    return [end - (match[1] ?? match[0]).length, end];
  });
}

/** The KMP failure table: for each prefix of `value`, the length of its
 *  longest proper border (a prefix that is also a suffix). */
function borders(value: string): number[] {
  const table = [0];
  let border = 0;
  for (let index = 1; index < value.length; index++) {
    while (border > 0 && value.charCodeAt(index) !== value.charCodeAt(border)) {
      border = table[border - 1] ?? 0;
    }
    if (value.charCodeAt(index) === value.charCodeAt(border)) border++;
    table.push(border);
  }
  return table;
}

/** Overlapping occurrences included, in text order. One KMP pass: a value
 *  echoed at every position of a run costs the run's length, not its own
 *  length per hit. */
export function occurrences(text: string, value: string): Span[] {
  const spans: Span[] = [];
  if (value.length === 0 || value.length > text.length) return spans;
  const table = borders(value);
  let matched = 0;
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index);
    while (matched > 0 && code !== value.charCodeAt(matched)) matched = table[matched - 1] ?? 0;
    if (code === value.charCodeAt(matched)) matched++;
    if (matched === value.length) {
      spans.push([index + 1 - value.length, index + 1]);
      matched = table[matched - 1] ?? 0;
    }
  }
  return spans;
}

const WHOLE_TOKEN_BELOW = 4;

const KEY_CHARACTER = /[A-Za-z0-9_-]/;

/** A neighbour that `blanked` says is going does not count: the user will
 *  not read it. */
function standsAlone(
  text: string,
  start: number,
  end: number,
  blanked: (index: number) => boolean,
): boolean {
  const key = (index: number) => KEY_CHARACTER.test(text.charAt(index)) && !blanked(index);
  return !key(start - 1) && !key(end);
}

/** `spans` must be merged (disjoint, in text order) for the binary search. */
function insideAny(spans: ReadonlyArray<[number, number]>, index: number): boolean {
  let low = 0;
  let high = spans.length - 1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    const span = spans[mid];
    if (!span) break;
    if (index < span[0]) high = mid - 1;
    else if (index >= span[1]) low = mid + 1;
    else return true;
  }
  return false;
}

function shapedSpans(text: string): Span[] {
  return SHAPED_SECRETS.flatMap((pattern) => matchSpans(text, pattern));
}

/** A reading of the text; `origin` maps each of its positions to the span of
 *  the text it stands for. */
interface View {
  text: string;
  origin: (index: number) => Span;
}

type Edit = readonly [start: number, end: number, replacement: string];

/** `edits` are spans of `parent.text`, disjoint and in order; the result maps
 *  to the original text through the parent, so views compose. A character an
 *  edit put in stands for the whole edited span. */
function rewrite(parent: View, edits: readonly Edit[]): View {
  const { text } = parent;
  const parts: string[] = [];
  const inParent: Span[] = [];
  let cursor = 0;
  for (const [start, end, replacement] of [...edits, [text.length, text.length, ""] as const]) {
    parts.push(text.slice(cursor, start), replacement);
    for (let index = cursor; index < start; index++) inParent.push([index, index + 1]);
    for (let index = 0; index < replacement.length; index++) inParent.push([start, end]);
    cursor = end;
  }
  const origin = (index: number): Span => {
    const span = inParent[index];
    return span ? [parent.origin(span[0])[0], parent.origin(span[1] - 1)[1]] : [-1, -1];
  };
  return { text: parts.join(""), origin };
}

/** Exactly the escapes JSON.parse accepts, so decoding one cannot throw. */
const JSON_ESCAPE = /\\(?:u[0-9a-fA-F]{4}|["\\/bfnrt])/g;

function jsonEdits(text: string): Edit[] {
  return [...text.matchAll(JSON_ESCAPE)].map((match) => [
    match.index,
    match.index + match[0].length,
    JSON.parse(`"${match[0]}"`),
  ]);
}

const PERCENT_RUN = /(?:%[0-9a-fA-F]{2})+/g;

/** The UTF-8 byte count of one code point; each byte was one `%XX` group in the text. */
function utf8Length(codePoint: number): number {
  if (codePoint < 0x80) return 1;
  if (codePoint < 0x800) return 2;
  if (codePoint < 0x10000) return 3;
  return 4;
}

/** Each decoded character stands for its own `%XX` groups; a run that is not
 *  UTF-8 stays as typed. */
function percentEdits(text: string): Edit[] {
  return [...text.matchAll(PERCENT_RUN)].flatMap((match) => {
    let decoded: string;
    try {
      decoded = decodeURIComponent(match[0]);
    } catch {
      return [];
    }
    const edits: Edit[] = [];
    let at = match.index;
    for (const character of decoded) {
      const width = 3 * utf8Length(character.codePointAt(0) ?? 0);
      edits.push([at, at + width, character]);
      at += width;
    }
    return edits;
  });
}

const DECODERS = [jsonEdits, percentEdits];

/** Servers escape what JSON.stringify does not (ab\/cd, +, é) and
 *  stack encodings (a percent-encoded JSON body), so the text is decoded
 *  rather than the value encoded. Each decoder runs at most once along a
 *  chain, so a body cannot make the scan decode forever. */
function decoded(view: View, decoders: ReadonlyArray<(text: string) => Edit[]>): View[] {
  return decoders.flatMap((decoder) => {
    const edits = decoder(view.text);
    if (edits.length === 0) return [];
    const next = rewrite(view, edits);
    const rest = decoders.filter((other) => other !== decoder);
    return [next, ...decoded(next, rest)];
  });
}

/** Every result is a span of `text`, so everything is rendered once and no
 *  rule ever reads a "[redacted]" mark.
 *
 *  Under WHOLE_TOKEN_BELOW characters, only a whole token counts, in each view, or ordinary words would be damaged:
 *  "abc" in "Rejected credential abc" -> blanked, "abc" inside "abcdef" -> kept.
 *  `elsewhere` are spans other rules blank, so a short value beside one still stands alone.
 */
function configuredSpans(
  text: string,
  values: readonly string[],
  dropped: ReadonlyArray<[number, number]> = [],
  elsewhere: readonly Span[] = [],
): Span[] {
  const intact: View = { text, origin: (index) => [index, index + 1] };
  const drops = dropped.map(([start, end]): Edit => [start, end, ""]);
  const bases = drops.length === 0 ? [intact] : [intact, rewrite(intact, drops)];
  const views = bases.flatMap((base) => [base, ...decoded(base, DECODERS)]);
  const inText =
    ({ origin }: View) =>
    ([start, end]: Span): Span => [origin(start)[0], origin(end - 1)[1]];
  const found = (value: string, keep: (view: View, span: Span) => boolean): Span[] =>
    views.flatMap((view) =>
      occurrences(view.text, value)
        .filter((span) => keep(view, span))
        .map(inText(view)),
    );
  const long = values
    .filter((value) => value.length >= WHOLE_TOKEN_BELOW)
    .flatMap((value) => found(value, () => true));
  const going = mergeSpans([...elsewhere, ...dropped, ...long]);
  const blankedIn =
    ({ origin }: View) =>
    (index: number) =>
      insideAny(going, origin(index)[0]);
  const short = values
    .filter((value) => value.length < WHOLE_TOKEN_BELOW)
    .flatMap((value) =>
      found(value, (view, [start, end]) => standsAlone(view.text, start, end, blankedIn(view))),
    );
  return [...long, ...short];
}

/** The marker a secret is blanked under. */
const REDACTED = "[redacted]";

/** The marker the text a synthesis sent is blanked under. */
export const TEXT_OMITTED = "[text omitted]";

/** Spans blanked under one marker. */
interface Marks {
  spans: readonly Span[];
  marker: string;
}

/** A span to replace, rendered as its marker, "" for a drop (a URL's query). `rank` is the index
 *  of the group it came from, drops last; the lowest wins when spans merge. */
interface Replacement {
  start: number;
  end: number;
  marker: string;
  rank: number;
}

function mergeSpans(spans: readonly Span[]): Array<[number, number]> {
  const merged: Array<[number, number]> = [];
  for (const [start, end] of [...spans].sort((a, b) => a[0] - b[0])) {
    const last = merged[merged.length - 1];
    if (last && start <= last[1]) last[1] = Math.max(last[1], end);
    else merged.push([start, end]);
  }
  return merged;
}

/** Both lists must be merged: the one drop that can hold a mark is then the
 *  first one ending at or after it, and one walk over both finds it. */
function outsideDrops(
  marks: ReadonlyArray<[number, number]>,
  drops: ReadonlyArray<[number, number]>,
): Array<[number, number]> {
  const kept: Array<[number, number]> = [];
  let next = 0;
  for (const mark of marks) {
    while (next < drops.length && (drops[next]?.[1] ?? 0) < mark[1]) next++;
    const drop = drops[next];
    if (drop && drop[0] <= mark[0] && mark[1] <= drop[1]) continue;
    kept.push(mark);
  }
  return kept;
}

/** Overlapping spans merge before anything is replaced, so no rule can cut
 *  another's match in two and leave a fragment behind; a span merged across
 *  groups takes the earliest group's marker. The text is never truncated: the
 *  user must be able to read the provider's full error. */
function redactSpans(
  text: string,
  groups: readonly Marks[],
  dropped: readonly Span[] = [],
): string {
  const drops = mergeSpans(dropped);
  const replacements: Replacement[] = [
    ...groups.flatMap(({ spans, marker }, rank) =>
      outsideDrops(mergeSpans(spans), drops).map(([start, end]) => ({ start, end, marker, rank })),
    ),
    ...drops.map(([start, end]) => ({ start, end, marker: "", rank: groups.length })),
  ];
  const merged: Replacement[] = [];
  for (const next of replacements.sort((a, b) => a.start - b.start)) {
    const last = merged[merged.length - 1];
    if (last && next.start <= last.end) {
      last.end = Math.max(last.end, next.end);
      if (next.rank < last.rank) {
        last.marker = next.marker;
        last.rank = next.rank;
      }
    } else {
      merged.push({ ...next });
    }
  }
  let redacted = "";
  let cursor = 0;
  for (const { start, end, marker } of merged) {
    redacted += text.slice(cursor, start) + marker;
    cursor = end;
  }
  return redacted + text.slice(cursor);
}

/** A diagnostic made safe by shape alone, for a detail whose configured
 *  credential values are not at hand; `sentText`, what a synthesis sent, goes
 *  in the same pass under its own marker. */
export function redactSecrets(text: string, sentText = ""): string {
  const dropped = mergeSpans(urlSecretSpans(text));
  const shaped = shapedSpans(text);
  const omitted = groupSpans(text, [{ values: [sentText], marker: TEXT_OMITTED }], dropped, shaped);
  return redactSpans(text, [{ spans: shaped, marker: REDACTED }, ...omitted], dropped);
}

type Configured = Iterable<readonly [TtsProvider, Record<string, string>]>;

function configuredValues(credentials: Configured): string[] {
  return [...credentials].flatMap(([provider, typed]) => credentialValues(provider, typed));
}

/** Only the configured values, nothing by shape: for a field that is not a
 *  diagnostic (a sentence, a link) and must keep its shape, query and all.
 *  `sentText`, what a synthesis sent, goes in the same pass under its own
 *  marker: a provider's reading can lift it from the body into the sentence. */
export function redactCredentials(text: string, credentials: Configured, sentText = ""): string {
  const groups = [
    { values: configuredValues(credentials), marker: REDACTED },
    { values: [sentText], marker: TEXT_OMITTED },
  ];
  return redactSpans(text, groupSpans(text, groups));
}

/** A group of values blanked under one marker. */
export interface ValueGroup {
  values: readonly string[];
  marker: string;
}

/** The spellings a body can carry a value in beyond what configuredSpans decodes: after the UTF-8
 *  round trip fetch put the body through (the encoder replaces a lone surrogate, the decoder drops
 *  a byte-order mark that opens the body), trimmed (the detail is, so a value echoed at its edge
 *  lost its own edge spaces), both at once, and JSON-escaped as is (a plain-text backslash just
 *  before an escaped echo shifts the decoder's left-to-right reading). */
function spellings(value: string): string[] {
  const asRead = uint8ArrayToString(stringToUint8Array(value));
  const escaped = JSON.stringify(value).slice(1, -1);
  return [...new Set([value, asRead, value.trim(), asRead.trim(), escaped])];
}

/** The spans of each group's values, every group's whole-token test seeing every group's long
 *  spans and whatever `elsewhere` blanks, so a short credential followed by the sent text goes
 *  with it. */
function groupSpans(
  text: string,
  groups: readonly ValueGroup[],
  dropped: ReadonlyArray<[number, number]> = [],
  elsewhere: readonly Span[] = [],
): Marks[] {
  const spelled = groups
    .map(({ values, marker }) => ({
      values: values.flatMap(spellings).filter((value) => value.length > 0),
      marker,
    }))
    // A group with nothing to find would still have the views decoded for it.
    .filter(({ values }) => values.length > 0);
  const long = spelled.flatMap(({ values }) =>
    configuredSpans(
      text,
      values.filter((value) => value.length >= WHOLE_TOKEN_BELOW),
      dropped,
    ),
  );
  const going = [...elsewhere, ...long];
  return spelled.map(({ values, marker }) => ({
    spans: configuredSpans(text, values, dropped, going),
    marker,
  }));
}

/** `groups` blanked in one pass, each under its own marker, wherever the text echoes a value in
 *  the spellings configuredSpans reads (as served, JSON-escaped, percent-encoded, stacked) or
 *  `spellings` adds; a value under WHOLE_TOKEN_BELOW characters only as a whole token. The groups
 *  are in priority order: a span merged across them takes the earliest group's marker, so a sent
 *  text inside an echoed credential leaves the credential marked whole. */
export function redactValues(text: string, groups: readonly ValueGroup[]): string {
  return redactSpans(text, groupSpans(text, groups));
}

function credentialValues(provider: TtsProvider, credentials: Record<string, string>): string[] {
  const credentialKeys = new Set(provider.credentialSchema.map((field) => field.key));
  return Object.entries(credentials)
    .filter(([key, value]) => credentialKeys.has(key) && value.trim().length > 0)
    .map(([, value]) => value);
}

/** Safe to show in the popup or write to logs. Shaped secrets and URL parts
 *  are found on the intact text; configured values also on the text with
 *  those URL parts dropped, where a value the user info split (a proxy's base
 *  URL) is contiguous. `sentText`, what a synthesis sent, goes in the same
 *  pass under its own marker: a selection inside an echoed key leaves the key
 *  marked whole. */
export function sanitizeDetail(text: string, credentials: Configured, sentText = ""): string {
  const dropped = mergeSpans(urlSecretSpans(text));
  const shaped = shapedSpans(text);
  const groups = [
    { values: configuredValues(credentials), marker: REDACTED },
    { values: [sentText], marker: TEXT_OMITTED },
  ];
  return redactSpans(
    text,
    [{ spans: shaped, marker: REDACTED }, ...groupSpans(text, groups, dropped, shaped)],
    dropped,
  );
}
