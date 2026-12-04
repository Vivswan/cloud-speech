import { describe, expect, it } from "vitest";
import { redactValues } from "@/lib/errors/redaction";

/** Not the production marker, so a renderer that ignored the argument would fail here. */
const MARKER = "<gone>";

/** Drift guarded: values blanked under their caller's marker, found in the spellings a server body
 *  can carry (as served, JSON-escaped, `\uXXXX` for non-ASCII, as fetch's decoder read it) with
 *  overlapping finds merged into one mark, and two groups rendered in one pass; the sent-text
 *  redaction relies on every one of these, and a sent text inside an echoed credential must leave
 *  the credential marked whole. */
describe("redactValues", () => {
  const MEMO = "\\private-memo\\";

  it.each([
    [
      "under the caller's marker",
      "Rejected: Résumé review",
      ["Résumé review"],
      `Rejected: ${MARKER}`,
    ],
    [
      "spelled with a \\u escape for non-ASCII",
      '{"input":"R\\u00e9sum\\u00e9 review"}',
      ["Résumé review"],
      `{"input":"${MARKER}"}`,
    ],
    [
      "echoed three times adjacent, each ending in a backslash",
      `Rejected: ${MEMO}${MEMO}${MEMO}`,
      [MEMO],
      `Rejected: ${MARKER}`,
    ],
    [
      "two values that overlap, as one mark",
      "see abcdefghi here",
      ["abcdef", "defghi"],
      `see ${MARKER} here`,
    ],
    // Under four characters a value is blanked only as a whole token, so "a" inside "valid" stays.
    [
      "a one-letter value, whole tokens only",
      "Not a valid key: a",
      ["a"],
      `Not ${MARKER} valid key: ${MARKER}`,
    ],
    // fetch's UTF-8 decoder drops a byte-order mark that opens the body.
    [
      "that opened the body with a byte-order mark the decoder dropped",
      "Quiet morning",
      ["\uFEFFQuiet morning"],
      MARKER,
    ],
    // A byte-order mark inside the body survives the decoder, so the value is looked for as is too:
    // read the other way it is three characters, and "foo" beside "-bar" is no whole token.
    [
      "keeping a byte-order mark inside the body",
      "Rejected: \uFEFFfoo-bar",
      ["\uFEFFfoo"],
      `Rejected: ${MARKER}-bar`,
    ],
    // A plain-text backslash before the escaped echo shifts a left-to-right reading of the escapes.
    [
      "JSON-escaped right after a plain-text backslash",
      `Rejected\\${JSON.stringify("\nQuiet morning").slice(1, -1)}`,
      ["\nQuiet morning"],
      `Rejected${MARKER}`,
    ],
    // The detail is trimmed, so a value echoed at its edge lost its own edge spaces.
    [
      "sent with edge spaces and echoed at the trimmed detail's edge",
      "Rejected: Quiet morning",
      [" Quiet morning "],
      `Rejected: ${MARKER}`,
    ],
  ])("blanks a value %s", (_, text, values, expected) => {
    expect(redactValues(text, [{ values, marker: MARKER }])).toBe(expected);
  });

  it("renders two groups in one pass, each under its own marker", () => {
    const text = "token abcd1234 rejected the input Hello world";
    const groups = [
      { values: ["abcd1234"], marker: "[redacted]" },
      { values: ["Hello world"], marker: MARKER },
    ];
    expect(redactValues(text, groups)).toBe(`token [redacted] rejected the input ${MARKER}`);
  });

  // A selection inside an echoed key: the key stays marked whole, under the credential's marker.
  it("marks a span that merges across groups with the earlier group's marker", () => {
    const key = "0123456789ABCDEFtimeGHIJKLMNOPQRSTUVWXYZ";
    const groups = [
      { values: [key], marker: "[redacted]" },
      { values: ["time"], marker: MARKER },
    ];
    expect(redactValues(`Incorrect API key provided: ${key}`, groups)).toBe(
      "Incorrect API key provided: [redacted]",
    );
  });

  // Group order decides, not which match starts first: here the first group's match starts later,
  // and a pass per group in either order would leave a fragment of the key.
  it("lets the earlier group win a partial overlap its match starts later in", () => {
    const groups = [
      { values: ["CDEFgh"], marker: "[redacted]" },
      { values: ["abCDEF"], marker: MARKER },
    ];
    expect(redactValues("see abCDEFgh here", groups)).toBe("see [redacted] here");
  });

  // A short credential's whole-token test must see the other group's span beside it, or the
  // credential stands when the sent text that followed it is blanked.
  it("blanks a short credential whose only neighbour is a sent text another group blanks", () => {
    const groups = [
      { values: ["ABC"], marker: "[redacted]" },
      { values: ["tail"], marker: MARKER },
    ];
    expect(redactValues("ABCtail", groups)).toBe("[redacted]");
  });
});
