import { describe, expect, it } from "vitest";
import { audioBytes, providerHttpError, TEXT_OMITTED } from "@/lib/messaging/provider-http";
import { httpResponse } from "../../helpers/http-response";

const BODY = new TextEncoder().encode("quota exceeded");

/** A synthesis whose sent text shares no word with the bodies below, so the detail stays whole. */
const SYNTHESIS = { operation: "synthesis", text: "Hello." } as const;

function ok200(contentType: string | null): Response {
  return httpResponse({ contentType, body: BODY });
}

describe("audioBytes content-type gate", () => {
  it.each([
    "text/plain",
    "text/plain; charset=utf-8",
    "text/html; charset=utf-8",
    "application/json",
    "application/problem+json",
    "Application/JSON; charset=UTF-8",
  ])("rejects a 200 typed %s with the body as the detail", async (contentType) => {
    await expect(audioBytes("custom", SYNTHESIS, ok200(contentType))).rejects.toMatchObject({
      name: "ProviderHttpError",
      status: 200,
      message: "OpenAI-compatible synthesis failed: HTTP 200 (quota exceeded)",
    });
  });

  it.each([
    "audio/mpeg",
    "audio/ogg; codecs=opus",
    "application/octet-stream",
    "binary/octet-stream",
  ])("returns the bytes of a 200 typed %s", async (contentType) => {
    await expect(audioBytes("custom", SYNTHESIS, ok200(contentType))).resolves.toEqual(BODY);
  });

  it("returns the bytes of a 200 without a content-type header", async () => {
    await expect(audioBytes("custom", SYNTHESIS, ok200(null))).resolves.toEqual(BODY);
  });
});

/** Drift guarded: the text a user had read aloud reaching the error detail, and from there the
 *  popup's Details panel and the bug-report URL. A FastAPI server answers a request Pydantic
 *  rejects with a 422 that quotes the rejected value back; Kokoro-FastAPI's input length limit is
 *  one such rejection, and the value is then the whole text. */
describe("providerHttpError keeps the sent text out of the detail", () => {
  const SENTENCE = 'Mira said "not today"\nand closed the book.';
  const PADDED = " Dentist at nine ";
  const MEMO = "\\private-memo\\";

  /** The 422 body FastAPI builds from a Pydantic error, the rejected value quoted as JSON. */
  function fastApi422(input: string): string {
    const msg = "String should have at most 20 characters";
    return JSON.stringify({
      detail: [{ type: "string_too_long", loc: ["body", "input"], msg, input }],
    });
  }

  function failed(contentType: string, body: string): Response {
    return httpResponse({ status: 422, contentType, body });
  }

  it.each([
    [
      "raw, in a plain-text body",
      SENTENCE,
      "text/plain",
      `input too long: ${SENTENCE}`,
      `input too long: ${TEXT_OMITTED}`,
    ],
    [
      "raw, with the edge spaces it was sent with",
      PADDED,
      "text/plain",
      `Rejected:${PADDED}`,
      `Rejected:${TEXT_OMITTED}`,
    ],
    [
      "JSON-escaped, in a FastAPI body",
      SENTENCE,
      "application/json",
      fastApi422(SENTENCE),
      fastApi422(TEXT_OMITTED),
    ],
    [
      "JSON-escaped, in an error envelope's message",
      SENTENCE,
      "application/json",
      JSON.stringify({ error: { message: `Unsupported input: ${SENTENCE}` } }),
      `Unsupported input: ${TEXT_OMITTED}`,
    ],
    // Adjacent echoes ending in a backslash: the escaped form of one straddles the raw forms of two.
    [
      "raw, three adjacent echoes ending in a backslash",
      MEMO,
      "text/plain",
      `Rejected: ${MEMO}${MEMO}${MEMO}`,
      `Rejected: ${TEXT_OMITTED}`,
    ],
    // fetch's UTF-8 decoder drops a byte-order mark that opens the body.
    [
      "raw, as the whole body, opening with a byte-order mark",
      "\uFEFFQuiet morning",
      "text/plain",
      "\uFEFFQuiet morning",
      TEXT_OMITTED,
    ],
    // Python's json.dumps escapes non-ASCII by default; JSON.stringify leaves an accented letter as is.
    [
      "JSON-escaped, with non-ASCII as \\u escapes",
      "R\u00e9sum\u00e9 review",
      "application/json",
      '{"detail":[{"input":"R\\u00e9sum\\u00e9 review"}]}',
      `{"detail":[{"input":"${TEXT_OMITTED}"}]}`,
    ],
    // A byte-order mark inside the body survives the decoder, so the text is looked for as sent too:
    // read the other way it is three characters, and "foo" beside "-bar" is no whole token.
    [
      "raw, keeping a byte-order mark inside the body",
      "\ufefffoo",
      "text/plain",
      "Rejected: \ufefffoo-bar",
      `Rejected: ${TEXT_OMITTED}-bar`,
    ],
    // A plain-text backslash before the escaped echo shifts a left-to-right reading of the escapes.
    [
      "JSON-escaped, right after a plain-text backslash",
      "\nQuiet morning",
      "text/plain",
      `Rejected\\${JSON.stringify("\nQuiet morning").slice(1, -1)}`,
      `Rejected${TEXT_OMITTED}`,
    ],
  ])("replaces the text echoed %s with the marker", async (_, text, contentType, body, detail) => {
    const request = { operation: "synthesis", text } as const;
    const error = await providerHttpError("custom", request, failed(contentType, body));
    expect(error.detail).toBe(detail);
    expect(error.message).not.toContain(text.trim());
  });

  // Replacing on the raw body would rename the envelope's key and defeat the unwrapping.
  it("still unwraps the envelope when the sent text is one of its keys", async () => {
    const body = JSON.stringify({ error: { message: "Incorrect API key" } });
    const request = { operation: "synthesis", text: "error" } as const;
    const error = await providerHttpError("custom", request, failed("application/json", body));
    expect(error.detail).toBe("Incorrect API key");
  });

  // replaceAll with an empty needle would thread the marker between every character.
  it("leaves the body whole when the sent text is empty", async () => {
    const request = { operation: "synthesis", text: "" } as const;
    const error = await providerHttpError("custom", request, failed("text/plain", "bad request"));
    expect(error.detail).toBe("bad request");
  });
});
