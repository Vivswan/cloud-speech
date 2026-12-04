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
import { readSettingsRecord, type SettingsRecord } from "../settings/storage";
import { errorText } from "./error-text";
import { logWarning } from "./log";
import { redactCredentials, redactSecrets, sanitizeDetail } from "./redaction";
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

const DETAIL_WITHHELD =
  "[detail withheld: settings could not be read in full, so credentials could not be redacted from it]";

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

/** What the settings read could say about the configured credentials. */
interface ConfiguredCredentials {
  /** Every provider's configured values the read recovered. */
  values: ReadonlyArray<readonly [TtsProvider, Record<string, string>]>;

  /** False when the read cannot vouch for all of them: it threw, or the decode salvaged a provider entry away (SettingsRecord.dropped). */
  complete: boolean;
}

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

  /** The notice with nothing taken from the provider's body: what a read that could not recover every credential may show, since a body can echo one. */
  stockWords: PlainWords;

  /** Unredacted: the thrower's own statement for a failure the extension explains itself, the error's text otherwise. */
  detail: string;

  /** Absent for the failures the extension explains itself (no voice, no selection). */
  providerId?: ProviderId;
}

/** The feature name and the fix link come from the body and go; a sentence
 *  key is locale text naming the provider alone and stays. api_disabled's
 *  stock sentence names the feature, so that kind without a sentence of its
 *  own reads as permission_denied, as the Save & test verdict already classes
 *  it (lib/messaging/provider-validation.ts). */
function bodyFreeReading(description: ErrorDescription): ErrorDescription {
  const { kind, messageKey } = description;
  if (kind !== "api_disabled") return messageKey ? { kind, messageKey } : { kind };
  return messageKey ? { kind, messageKey } : { kind: "permission_denied" };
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
    // Locale keys and a fixed URL, nothing from a provider's body: its own stock form.
    return { words, stockWords: words, detail: error.detail };
  }

  const { provider, description } = attribute(error, context);
  const operation = context.operation ?? "read";
  const words = notice(provider, description, operation);
  const stockWords = notice(provider, bodyFreeReading(description), operation);
  const detail = errorText(error);
  const described: DescribedFailure = { words, stockWords, detail };
  return provider ? { ...described, providerId: provider.id } : described;
}

/** Detail made safe by shape alone (redactSecrets), for a caller without the
 *  settings at hand. */
function payloadOf({ words, detail }: DescribedFailure): ErrorPayload {
  return { ...words, detail: redactSecrets(detail) };
}

/** Secrets a provider echoed back are blanked by shape: the detail reaches
 *  the bug report form, and the user's key must not travel with it.
 *  surfaceError also blanks the configured credential values themselves. */
export function describeFailure(error: unknown, context: FailureContext = {}): ErrorPayload {
  return payloadOf(toDescribedFailure(error, context));
}

/** A read that throws recovers nothing and is logged here: the notice no
 *  longer carries its text. */
async function configuredCredentials(): Promise<ConfiguredCredentials> {
  let record: SettingsRecord;
  try {
    record = await readSettingsRecord();
  } catch (error) {
    logWarning("Could not read settings for the redaction", error);
    return { values: [], complete: false };
  }
  const values = providerList.map(
    (provider) => [provider, credentialsFor(record.settings, provider.id)] as const,
  );
  return { values, complete: !record.dropped.includes("perProvider") };
}

/** A server that quotes the key it rejected would put it in Details and in
 *  the bug report, and a provider reading its own body can carry server text
 *  into the sentence and the fix link, so the configured values of every
 *  provider are blanked from every field (a value under four characters only
 *  as a whole token; see configuredSpans in lib/errors/redaction.ts).
 *
 *  fix link carrying a value  -> dropped; blanked, it would lead nowhere
 *  credentials not all known  -> the stock words and the detail replaced by DETAIL_WITHHELD: a body can
 *                                echo a key the shape rules miss into the sentence, the fix link, and the
 *                                detail that travels to the bug report
 */
async function withoutCredentials(described: DescribedFailure): Promise<ErrorPayload> {
  const { values, complete } = await configuredCredentials();
  const blank = (text: string) => redactCredentials(text, values);
  const words = complete ? described.words : described.stockWords;
  const safe: ErrorPayload = {
    title: blank(words.title),
    message: blank(words.message),
    detail: complete ? sanitizeDetail(described.detail, values) : DETAIL_WITHHELD,
  };
  if (words.action && blank(words.action.url) === words.action.url) {
    safe.action = { label: blank(words.action.label), url: words.action.url };
  }
  return safe;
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
