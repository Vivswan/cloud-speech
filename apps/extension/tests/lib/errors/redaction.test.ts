import { describe, expect, it } from "vitest";
import { redactValues } from "@/lib/errors/redaction";

/** Not the production marker, so a renderer that ignored the argument would fail here. */
const MARKER = "<gone>";

/** Drift guarded: a value blanked under a caller's marker, found in the spellings a server body
 *  can carry (as served, JSON-escaped, `\uXXXX` for non-ASCII) with overlapping finds merged into
 *  one mark; the sent-text scrub in lib/messaging/provider-http.ts relies on every one of these. */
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
  ])("blanks a value %s", (_, text, values, expected) => {
    expect(redactValues(text, values, MARKER)).toBe(expected);
  });
});
