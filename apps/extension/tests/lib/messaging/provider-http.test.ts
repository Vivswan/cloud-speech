import { describe, expect, it } from "vitest";
import {
  audioBytes,
  NO_AUDIO_DETAIL,
  ProviderHttpError,
  providerHttpError,
} from "@/lib/messaging/provider-http";
import { httpResponse } from "../../helpers/http-response";

/** A 2xx body that is not audio, for the content-type gate. */
const BODY = new TextEncoder().encode("quota exceeded");

/** A synthesis request; what it sent rides on the error for the redaction. */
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

/** Drift guarded: the text a user had read aloud not reaching the redaction, which blanks it out
 *  of the detail in one pass with the credentials before the popup's Details panel and the
 *  bug-report URL see it. A FastAPI server answers a request Pydantic rejects with a 422 that
 *  quotes the rejected value back; Kokoro-FastAPI's input length limit is one such rejection, and
 *  the value is then the whole text. Until that pass, the detail is the body, verbatim. */
describe("providerHttpError carries the sent text beside the detail", () => {
  const SENTENCE = 'Mira said "not today"\nand closed the book.';
  const synthesis = { operation: "synthesis", text: SENTENCE } as const;

  /** The 422 body FastAPI builds from a Pydantic error, the rejected value quoted as JSON. */
  function fastApi422(input: string): string {
    const msg = "String should have at most 20 characters";
    return JSON.stringify({
      detail: [{ type: "string_too_long", loc: ["body", "input"], msg, input }],
    });
  }

  function answered(status: number, contentType: string, body: string): Response {
    return httpResponse({ status, contentType, body });
  }

  it("keeps a FastAPI 422 body as the detail and the text as sent on the error", async () => {
    const body = fastApi422(SENTENCE);
    const response = answered(422, "application/json", body);
    const error = await providerHttpError("custom", synthesis, response);
    expect(error).toMatchObject({ detail: body, sentText: SENTENCE });
  });

  it("carries the text through a 2xx that answered with JSON in place of audio", async () => {
    const body = JSON.stringify({ error: { message: `Unsupported input: ${SENTENCE}` } });
    const response = answered(200, "application/json", body);
    await expect(audioBytes("custom", synthesis, response)).rejects.toMatchObject({
      detail: `Unsupported input: ${SENTENCE}`,
      sentText: SENTENCE,
    });
  });

  // The zero-byte path builds the error itself, where a forgotten fifth argument still typechecks.
  it("carries the text through an empty 2xx", async () => {
    const response = httpResponse({ contentType: "audio/mpeg" });
    await expect(audioBytes("custom", synthesis, response)).rejects.toMatchObject({
      detail: NO_AUDIO_DETAIL,
      sentText: SENTENCE,
    });
  });

  it("carries no text for a voices request", async () => {
    const error = await providerHttpError("custom", "voices", answered(403, "text/plain", "nope"));
    expect(error).toMatchObject({ detail: "nope", sentText: "" });
  });

  it("never appends the sent text to the message", () => {
    const error = new ProviderHttpError("custom", "synthesis", 422, "input too long", SENTENCE);
    expect(error.message).toBe("OpenAI-compatible synthesis failed: HTTP 422 (input too long)");
  });
});
