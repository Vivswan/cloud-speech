import { PROVIDER_NAMES, type ProviderId } from "@cloud-speech/constants";
import type { ErrorDescription, FailureKind, TtsProvider } from "@/providers/types";
import { isAbortError } from "./slot";

export type ProviderOperation = "synthesis" | "voices" | "validation";

/** A synthesis names the text it sent, so the redaction can blank it out of the detail: a FastAPI
 *  server's 422 quotes the rejected input back, and the detail rides into the bug-report URL. The
 *  other operations send no text of the user's. */
export type ProviderRequest =
  | Exclude<ProviderOperation, "synthesis">
  | { operation: "synthesis"; text: string };

/** Carries the status so the validation classifier and the retry policy never
 *  parse it out of text. A 2xx whose body is not audio counts too. A synthesis
 *  error also carries the text it sent (`sentText`), for the redaction to blank
 *  out of the detail; the field is never appended to the message, which holds
 *  the detail as served until that redaction runs. */
export class ProviderHttpError extends Error {
  /** Set so String(error) and the console line name the class; classification goes by `instanceof`. */
  override readonly name = "ProviderHttpError";

  /** The message minus the body, for the console line (lib/errors/log.ts): the body can echo the rejected key. */
  readonly summary: string;

  constructor(
    readonly provider: ProviderId,
    readonly operation: ProviderOperation,
    readonly status: number,
    readonly detail = "",
    readonly sentText = "",
  ) {
    const summary = `${PROVIDER_NAMES[provider]} ${operation} failed: HTTP ${status}`;
    super(detail ? `${summary} (${detail})` : summary);
    this.summary = summary;
  }
}

/** The detail of a 2xx synthesis answer that carried no audio bytes. */
export const NO_AUDIO_DETAIL = "no audio in the response";

/** A proxy's login page, a plain-text quota notice, or an error object sent
 *  with the wrong status would play as silence or noise. Audio types,
 *  octet-stream, and a missing header all pass: custom servers send those for
 *  real audio. */
function isNonAudioResponse(response: Response): boolean {
  const header = response.headers.get("content-type") ?? "";
  const mediaType = header.split(";", 1)[0]?.trim().toLowerCase() ?? "";
  return (
    mediaType.startsWith("text/") || mediaType === "application/json" || mediaType.endsWith("+json")
  );
}

function operationOf(request: ProviderRequest): ProviderOperation {
  return typeof request === "string" ? request : request.operation;
}

function sentTextOf(request: ProviderRequest): string {
  return typeof request === "string" ? "" : request.text;
}

/** Zero bytes would play as silence and later read as "audio is gone" with no
 *  hint that the service returned nothing, so an empty 2xx is an error that
 *  names it. */
export async function audioBytes(
  provider: ProviderId,
  request: ProviderRequest,
  response: Response,
): Promise<Uint8Array> {
  if (!response.ok) throw await providerHttpError(provider, request, response);
  if (isNonAudioResponse(response)) {
    throw await providerHttpError(provider, request, response, NO_AUDIO_DETAIL);
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.byteLength === 0) {
    const { status } = response;
    throw new ProviderHttpError(
      provider,
      operationOf(request),
      status,
      NO_AUDIO_DETAIL,
      sentTextOf(request),
    );
  }
  return bytes;
}

/** A status never names a disabled API; only a body read by its provider
 *  does. */
export function failureKindForStatus(status: number): Exclude<FailureKind, "api_disabled"> {
  if (status === 401) return "key_rejected";
  if (status === 403) return "permission_denied";
  if (status === 429) return "rate_limited";
  if (status >= 500) return "provider_outage";
  if (status >= 400) return "request_refused";
  return "unknown";
}

/** The request never got an answer: fetch's network TypeError (its message
 *  varies by browser), or a deadline (AbortSignal.timeout) that ran out. */
function isNetworkFailure(error: unknown): boolean {
  if (error instanceof TypeError) {
    return /failed to fetch|networkerror|network request failed|load failed/i.test(error.message);
  }
  return (
    typeof error === "object" &&
    error !== null &&
    "name" in error &&
    (error.name === "TimeoutError" || error.name === "NetworkError")
  );
}

export type ErrorReader = Pick<TtsProvider, "describeError">;

/** The one reading of a provider failure: the read banner, the Save & test verdict, and the retry
 *  policy all take their class from it, so a failure never changes class between them. The provider
 *  reads its error first: only it knows a disabled API or an exhausted quota behind a 403, or a
 *  rejected key behind an SDK exception. */
export function describeProviderFailure(
  error: unknown,
  provider: ErrorReader | undefined,
): ErrorDescription {
  const own = provider?.describeError?.(error);
  if (own) return own;
  if (error instanceof ProviderHttpError) return { kind: failureKindForStatus(error.status) };
  if (isNetworkFailure(error)) return { kind: "unreachable" };
  return { kind: "unknown" };
}

export async function providerHttpError(
  provider: ProviderId,
  request: ProviderRequest,
  response: Response,
  fallbackDetail = "",
): Promise<ProviderHttpError> {
  const detail = (await errorDetail(response)) || fallbackDetail;
  const { status } = response;
  return new ProviderHttpError(provider, operationOf(request), status, detail, sentTextOf(request));
}

/** An OpenAI/Google style `{ error: { message } }` envelope is unwrapped;
 *  anything else is trimmed but never truncated, since the server's text is
 *  often the only clue the user gets. */
async function errorDetail(response: Response): Promise<string> {
  let text: string;
  try {
    text = (await response.text()).trim();
  } catch (error) {
    // A cancellation mid-read stays a cancellation; otherwise the status alone
    // will have to do.
    if (isAbortError(error)) throw error;
    return "";
  }
  try {
    const message = (JSON.parse(text) as { error?: { message?: unknown } } | null)?.error?.message;
    if (typeof message === "string" && message) return message;
  } catch {
    // Not JSON: the text is the detail.
  }
  return text;
}
