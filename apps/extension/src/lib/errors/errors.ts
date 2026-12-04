import type { ProviderId } from "@cloud-speech/constants";
import { browser } from "#imports";
import { i18n, type MessageKey, tDynamic } from "@/lib/text/i18n-runtime";
import { getProvider, providerList } from "@/providers";
import type { ErrorDescription, FailureKind, TtsProvider } from "@/providers/types";
import {
  type BackgroundErrorEvent,
  type ErrorPayload,
  type ErrorToast,
  emit,
} from "../messaging/protocol";
import { describeProviderFailure, ProviderHttpError } from "../messaging/provider-http";
import { credentialsFor } from "../settings/provider-state";
import { getSettings, type Settings } from "../settings/storage";
import { errorText } from "./error-text";
import {
  redactCredentials,
  redactSecrets,
  redactValues,
  sanitizeDetail,
  TEXT_OMITTED,
} from "./redaction";
import { UserFacingError } from "./user-facing-error";

// Failure classes are provider-neutral; a provider only recognizes its own
// error bodies (TtsProvider.describeError). Nothing here switches on a
// provider id.

/** What the user asked for when it failed; the notice's title names it. */
export type FailureOperation = "read" | "download" | "preview" | "scan";

/** What the error itself may not carry: a fetch that never got an answer
 *  names no provider, so without `providerId` the notice names none; without
 *  `operation` it is titled as a read. */
export interface FailureContext {
  providerId?: ProviderId;
  operation?: FailureOperation;
}

const OPERATION_TITLE: Record<FailureOperation, MessageKey> = {
  read: "errors.read_failed_title",
  download: "errors.download_failed_title",
  preview: "errors.preview_failed_title",
  // A scan runs inside Save & test, so its notice borrows that verdict's
  // generic "check failed" title.
  scan: "settings.validation_unknown_title",
};

const STOCK_MESSAGE: Record<FailureKind, MessageKey> = {
  key_rejected: "errors.key_rejected_message",
  permission_denied: "errors.permission_denied_message",
  region_rejected: "errors.region_invalid_message",
  api_disabled: "errors.api_disabled_message",
  quota_exhausted: "errors.quota_exhausted_message",
  rate_limited: "errors.rate_limited_message",
  provider_outage: "errors.provider_outage_message",
  request_refused: "errors.request_refused_message",
  unreachable: "errors.unreachable_message",
  unknown: "errors.unknown_message",
};

/** How one notice is made safe. `blank` runs over every text: the title, the
 *  message, the fix link's label, and the detail, which travels to the bug
 *  report. The fix link is kept whole while `linkStays` says so and dropped
 *  otherwise: a blanked URL would lead nowhere. */
interface Redaction {
  blank: (text: string) => string;
  linkStays: (url: string) => boolean;
}

/** Shape alone, and the text a synthesis sent with it; the fix link as it came
 *  (an inline notice shows the console link with its project) unless it
 *  carries that text. */
function shapeOnly(sentText: string): Redaction {
  const blank = (text: string) => redactSecrets(text, sentText);
  const omitted = [{ values: [sentText], marker: TEXT_OMITTED }];
  return { blank, linkStays: (url) => redactValues(url, omitted) === url };
}

/** Shape alone, and a fix link the shape rules or the sent text would change
 *  dropped: with the settings unread, nothing tells a key in it from a project
 *  id. */
function shapeOnlyLinksSuspect(sentText: string): Redaction {
  const shape = shapeOnly(sentText);
  return { ...shape, linkStays: (url) => shape.blank(url) === url };
}

interface Attribution {
  provider?: TtsProvider;
  description: ErrorDescription;
}

function attribute(error: unknown, context: FailureContext): Attribution {
  if (error instanceof ProviderHttpError) {
    const provider = getProvider(error.provider);
    return { provider, description: describeProviderFailure(error, provider) };
  }
  if (context.providerId) {
    const provider = getProvider(context.providerId);
    return { provider, description: describeProviderFailure(error, provider) };
  }
  for (const provider of providerList) {
    const description = provider.describeError?.(error);
    if (description) return { provider, description };
  }
  return { description: describeProviderFailure(error, undefined) };
}

type PlainWords = Omit<ErrorPayload, "detail">;

/** A surface with a title of its own (the Save & test verdict) shows these
 *  under that title. */
export type ReadingAdvice = Omit<PlainWords, "title">;

export function readingAdvice(
  provider: TtsProvider | undefined,
  description: ErrorDescription,
): ReadingAdvice {
  const providerName = provider ? tDynamic(provider.labelKey) : undefined;
  const substitutions = [providerName ?? "", description.feature ?? ""];
  const messageKey =
    description.messageKey ??
    (description.kind === "unreachable" ? provider?.unreachableMessageKey : undefined);
  let message: string;
  if (messageKey) {
    message = tDynamic(messageKey, substitutions);
  } else if (description.kind === "unreachable" && providerName === undefined) {
    message = i18n.t("errors.unreachable_service_message");
  } else {
    message = i18n.t(STOCK_MESSAGE[description.kind], substitutions);
  }
  const advice: ReadingAdvice = { message };
  if (description.actionUrl && providerName) {
    advice.action = {
      label: i18n.t("errors.fix_on_provider_site", [providerName]),
      url: description.actionUrl,
    };
  }
  return advice;
}

function notice(
  provider: TtsProvider | undefined,
  description: ErrorDescription,
  operation: FailureOperation,
): PlainWords {
  return { title: i18n.t(OPERATION_TITLE[operation]), ...readingAdvice(provider, description) };
}

interface DescribedFailure {
  /** Already localized; the notice and a stored voice issue show them as they are. */
  words: PlainWords;

  /** Unredacted: the thrower's own statement for a failure the extension explains itself, the error's text otherwise. */
  detail: string;

  /** What a synthesis sent, blanked out of the detail at render time with the credentials: a server can quote it back. */
  sentText: string;

  /** Absent for the failures the extension explains itself (no voice, no selection). */
  providerId?: ProviderId;
}

function toDescribedFailure(error: unknown, context: FailureContext): DescribedFailure {
  if (error instanceof UserFacingError) {
    const words: PlainWords = {
      title: i18n.t(error.titleKey),
      message: i18n.t(error.messageKey),
    };
    if (error.action) {
      words.action = { label: i18n.t(error.action.labelKey), url: error.action.url };
    }
    return { words, detail: error.detail, sentText: "" };
  }

  const { provider, description } = attribute(error, context);
  const words = notice(provider, description, context.operation ?? "read");
  const detail = errorText(error);
  const sentText = error instanceof ProviderHttpError ? error.sentText : "";
  return provider
    ? { words, detail, sentText, providerId: provider.id }
    : { words, detail, sentText };
}

/** A provider's words come from its body too (a feature name, a console link),
 *  so the redaction runs over every field, not the detail alone. */
function payloadOf({ words, detail }: DescribedFailure, redaction: Redaction): ErrorPayload {
  const safe: ErrorPayload = {
    title: redaction.blank(words.title),
    message: redaction.blank(words.message),
    detail: redaction.blank(detail),
  };
  if (words.action && redaction.linkStays(words.action.url)) {
    safe.action = { label: redaction.blank(words.action.label), url: words.action.url };
  }
  return safe;
}

/** Secrets a provider echoed back are blanked by shape: the detail reaches
 *  the bug report form, and the user's key must not travel with it.
 *  surfaceError also blanks the configured credential values themselves. */
export function describeFailure(error: unknown, context: FailureContext = {}): ErrorPayload {
  const described = toDescribedFailure(error, context);
  return payloadOf(described, shapeOnly(described.sentText));
}

/** A server that quotes the key it rejected would put it in Details and in
 *  the bug report, and a provider reading its own body can carry server text
 *  into the sentence and the fix link, so the shaped secrets, the configured
 *  values of every provider (a value under four characters only as a whole
 *  token; see configuredSpans in lib/errors/redaction.ts), and the text a
 *  synthesis sent are blanked from every field in one pass, each under its
 *  own mark; a key-shaped feature name reads `[redacted]` whole whether or not
 *  it is configured.
 *
 *  fix link carrying a configured value or the sent text -> dropped; blanked, it would lead nowhere
 *  settings unreadable                                   -> shapeOnlyLinksSuspect
 */
async function withoutCredentials(described: DescribedFailure): Promise<ErrorPayload> {
  let settings: Settings;
  try {
    settings = await getSettings();
  } catch {
    return payloadOf(described, shapeOnlyLinksSuspect(described.sentText));
  }
  const configured = providerList.map(
    (provider) => [provider, credentialsFor(settings, provider.id)] as const,
  );
  const { sentText } = described;
  return payloadOf(described, {
    blank: (text) => sanitizeDetail(text, configured, sentText),
    linkStays: (url) => redactCredentials(url, configured, sentText) === url,
  });
}

/** What surfaceError shows and what a voice issue records, so the picker
 *  shows the failure exactly as the user saw it. */
export function describeFailureWithoutCredentials(
  error: unknown,
  context: FailureContext = {},
): Promise<ErrorPayload> {
  return withoutCredentials(toDescribedFailure(error, context));
}

/** Toast on the active tab plus a popup banner event. Never throws. A `signal` aborted by the time
 *  an emit is due silences it: the stop or newer work that aborted it owns the news now, and the
 *  settings read and the tab lookup before the emits are both windows for that to happen. */
export async function surfaceError(
  error: unknown,
  context: FailureContext = {},
  signal?: AbortSignal,
): Promise<void> {
  const described = toDescribedFailure(error, context);
  const payload = await withoutCredentials(described);

  try {
    const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
    // The page has no i18n runtime, so the toast's two controls are labelled
    // here, in the display language the user chose, like the notice itself.
    const toast: ErrorToast = {
      ...payload,
      labels: { details: i18n.t("errors.details"), dismiss: i18n.t("common.dismiss") },
    };
    if (tab?.id && !signal?.aborted) emit("content", "setError", toast, { tabId: tab.id });
  } catch {
    // No active tab (e.g. chrome:// page); the popup event below still lands.
  }
  if (signal?.aborted) return;
  // The popup also learns which provider failed, for the bug report.
  const event: BackgroundErrorEvent = described.providerId
    ? { ...payload, providerId: described.providerId }
    : payload;
  emit("popup", "backgroundError", event);
}
