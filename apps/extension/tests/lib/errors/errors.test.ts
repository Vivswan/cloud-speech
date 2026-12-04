import { describe, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import { NoVoiceSelectedError, ProviderDisabledError } from "@/lib/audio/synthesize";
import { describeFailure, surfaceError } from "@/lib/errors/errors";
import { TEXT_OMITTED } from "@/lib/errors/redaction";
import { UserFacingError } from "@/lib/errors/user-facing-error";
import type { ErrorPayload } from "@/lib/messaging/protocol";
import { describeProviderFailure, ProviderHttpError } from "@/lib/messaging/provider-http";
import { classifyValidationError } from "@/lib/messaging/provider-validation";
import { withProviderPrefs } from "@/lib/settings/provider-state";
import { DEFAULT_SETTINGS } from "@/lib/settings/storage";
import { getProvider } from "@/providers";
import { AzureRegionError } from "@/providers/azure";
import {
  FAKE_GOOGLE_PROJECT,
  GOOGLE_CONSOLE_URL,
  GOOGLE_DISABLED_DETAIL,
} from "../../helpers/google-disabled";
import { sdkError } from "../../helpers/sdk-error";
import { seedSettings } from "../../helpers/seed-settings";

// The substituted sentences are the product, so the test resolves the real en.yml instead of asserting key names.
vi.mock("@/lib/text/i18n-runtime", async () =>
  (await import("../../helpers/en-locale")).englishRuntime(),
);

const OPENAI_RATE_LIMIT_DETAIL =
  "Rate limit reached for gpt-4o-mini-tts on requests per min (RPM): Limit 3, Used 3, Requested 1. " +
  "Please try again in 20s. You can increase your rate limit by adding a payment method to your " +
  "account at https://platform.openai.com/account/billing.";

const TITLE = "Could not read aloud";

function http(provider: ProviderHttpError["provider"], status: number, detail = "") {
  return new ProviderHttpError(provider, "synthesis", status, detail);
}

function networkError(): TypeError {
  return new TypeError("Failed to fetch");
}

describe("describeFailure", () => {
  it.each([
    {
      failure: "a Google key that lacks the API the voice needs",
      error: http("google", 403, GOOGLE_DISABLED_DETAIL),
      payload: {
        title: TITLE,
        message:
          "This voice needs the Agent Platform API switched on in your Google Cloud TTS account. Turn it on, wait a minute, then try again.",
        action: {
          label: "Fix it on the Google Cloud TTS website",
          url: GOOGLE_CONSOLE_URL,
        },
        // The console link keeps its project in the action; the detail, which
        // travels to bug reports, loses every URL query.
        detail: `ProviderHttpError: Google Cloud TTS synthesis failed: HTTP 403 (${GOOGLE_DISABLED_DETAIL.replace(`?project=${FAKE_GOOGLE_PROJECT}`, "")})`,
      },
    },
    {
      failure: "a Google key rejected as a 400",
      error: http("google", 400, "API key not valid. Please pass a valid API key."),
      payload: {
        title: TITLE,
        message:
          "Your Google Cloud TTS key was rejected. Check it in Settings, or pick a voice from another provider.",
        detail:
          "ProviderHttpError: Google Cloud TTS synthesis failed: HTTP 400 (API key not valid. Please pass a valid API key.)",
      },
    },
    {
      failure: "a 401 from any provider",
      error: http("azure", 401, "Access denied due to invalid subscription key"),
      payload: {
        title: TITLE,
        message:
          "Your Azure Speech key was rejected. Check it in Settings, or pick a voice from another provider.",
        detail:
          "ProviderHttpError: Azure Speech synthesis failed: HTTP 401 (Access denied due to invalid subscription key)",
      },
    },
    {
      failure: "a 403 without a recognisable story",
      error: http("openai", 403),
      payload: {
        title: TITLE,
        message:
          "Your OpenAI key is not allowed to use speech. Give it permission in your OpenAI account, or pick a voice from another provider.",
        detail: "ProviderHttpError: OpenAI synthesis failed: HTTP 403",
      },
    },
    {
      failure: "an Azure quota used up (a 403 too)",
      error: http("azure", 403, "Quota Exceeded"),
      payload: {
        title: TITLE,
        message:
          "Your Azure Speech account has used up its quota. Wait for it to reset or upgrade the plan, or pick a voice from another provider.",
        detail: "ProviderHttpError: Azure Speech synthesis failed: HTTP 403 (Quota Exceeded)",
      },
    },
    {
      failure: "a throttled request",
      error: http("azure", 429),
      payload: {
        title: TITLE,
        message: "Azure Speech is busy right now. Try again in a moment.",
        detail: "ProviderHttpError: Azure Speech synthesis failed: HTTP 429",
      },
    },
    {
      failure: "an OpenAI account out of credit (a 429 too)",
      error: http(
        "openai",
        429,
        "You exceeded your current quota, please check your plan and billing details.",
      ),
      payload: {
        title: TITLE,
        message:
          "Your OpenAI account is out of credit. Add credit, or pick a voice from another provider.",
        action: {
          label: "Fix it on the OpenAI website",
          url: "https://platform.openai.com/settings/organization/billing/overview",
        },
        detail:
          "ProviderHttpError: OpenAI synthesis failed: HTTP 429 (You exceeded your current quota, please check your plan and billing details.)",
      },
    },
    {
      failure: "an OpenAI rate limit whose body also mentions billing",
      error: http("openai", 429, OPENAI_RATE_LIMIT_DETAIL),
      payload: {
        title: TITLE,
        message: "OpenAI is busy right now. Try again in a moment.",
        detail: `ProviderHttpError: OpenAI synthesis failed: HTTP 429 (${OPENAI_RATE_LIMIT_DETAIL})`,
      },
    },
    {
      failure: "a Google account without billing",
      error: http(
        "google",
        403,
        "This API method requires billing to be enabled. Please enable billing on project #42 by visiting https://console.developers.google.com/billing/enable?project=42 then retry.",
      ),
      payload: {
        title: TITLE,
        message:
          "Your Google Cloud TTS account needs billing switched on. Turn it on, wait a minute, then try again.",
        action: {
          label: "Fix it on the Google Cloud TTS website",
          url: "https://console.developers.google.com/billing/enable?project=42",
        },
        detail:
          "ProviderHttpError: Google Cloud TTS synthesis failed: HTTP 403 (This API method requires billing to be enabled. Please enable billing on project #42 by visiting https://console.developers.google.com/billing/enable then retry.)",
      },
    },
    {
      failure: "a provider outage",
      error: http("google", 503),
      payload: {
        title: TITLE,
        message:
          "Google Cloud TTS is having trouble. Try again later, or pick a voice from another provider.",
        detail: "ProviderHttpError: Google Cloud TTS synthesis failed: HTTP 503",
      },
    },
    {
      failure: "a voice or text the provider refuses",
      error: http("azure", 400, "Unsupported voice"),
      payload: {
        title: TITLE,
        message: "Azure Speech could not read this text with this voice. Try another voice.",
        detail: "ProviderHttpError: Azure Speech synthesis failed: HTTP 400 (Unsupported voice)",
      },
    },
    {
      failure: "a custom server with no speech route",
      error: http("custom", 404, "Not Found"),
      payload: {
        title: TITLE,
        message: "The server at that URL does not offer speech. Check the server URL in Settings.",
        detail: "ProviderHttpError: OpenAI-compatible synthesis failed: HTTP 404 (Not Found)",
      },
    },
    {
      failure: "a custom speech route that knows no such model",
      error: http("custom", 404, "The model tts-1 does not exist"),
      payload: {
        title: TITLE,
        message:
          "The server does not know this voice or model. Check the voices and model in Settings.",
        detail:
          "ProviderHttpError: OpenAI-compatible synthesis failed: HTTP 404 (The model tts-1 does not exist)",
      },
    },
    {
      failure: "a gateway passing OpenAI's exhausted quota through",
      error: http(
        "custom",
        429,
        "You exceeded your current quota, please check your plan and billing details.",
      ),
      payload: {
        title: TITLE,
        message:
          "Your OpenAI-compatible account is out of credit. Add credit, or pick a voice from another provider.",
        detail:
          "ProviderHttpError: OpenAI-compatible synthesis failed: HTTP 429 (You exceeded your current quota, please check your plan and billing details.)",
      },
    },
    {
      failure: "a gateway echoing the key it rejected",
      error: http("custom", 401, "Invalid authentication. Received API Key = EXAMPLEKEY0000"),
      payload: {
        title: TITLE,
        message:
          "Your OpenAI-compatible key was rejected. Check it in Settings, or pick a voice from another provider.",
        detail:
          "ProviderHttpError: OpenAI-compatible synthesis failed: HTTP 401 (Invalid authentication. Received API Key = [redacted])",
      },
    },
    {
      failure: "a custom server answering with a web page",
      error: http("custom", 200, "<html>"),
      payload: {
        title: TITLE,
        message: "The server at that URL does not offer speech. Check the server URL in Settings.",
        detail: "ProviderHttpError: OpenAI-compatible synthesis failed: HTTP 200 (<html>)",
      },
    },
    {
      failure: "a fetch that never got an answer, provider unknown",
      error: networkError(),
      payload: {
        title: TITLE,
        message: "Could not reach the speech service. Check your internet connection.",
        detail: "TypeError: Failed to fetch",
      },
    },
    {
      failure: "a deadline that ran out, provider unknown",
      error: new DOMException("signal timed out", "TimeoutError"),
      payload: {
        title: TITLE,
        message: "Could not reach the speech service. Check your internet connection.",
        detail: "TimeoutError: signal timed out",
      },
    },
    {
      failure: "Polly credentials the SDK rejects (a 400 by status)",
      error: sdkError("UnrecognizedClientException", 400),
      payload: {
        title: TITLE,
        message:
          "Your Amazon Polly key was rejected. Check it in Settings, or pick a voice from another provider.",
        detail: "UnrecognizedClientException: UnrecognizedClientException",
      },
    },
    {
      failure: "a Polly key that may list voices but not speak (a 403 by status)",
      error: sdkError("AccessDeniedException", 403),
      payload: {
        title: TITLE,
        message:
          "Your Amazon Polly key is not allowed to use speech. Give it permission in your Amazon Polly account, or pick a voice from another provider.",
        detail: "AccessDeniedException: AccessDeniedException",
      },
    },
    {
      failure: "Polly throttling (a 400 by status)",
      error: sdkError("ThrottlingException", 400),
      payload: {
        title: TITLE,
        message: "Amazon Polly is busy right now. Try again in a moment.",
        detail: "ThrottlingException: ThrottlingException",
      },
    },
    {
      failure: "a Polly request the SDK names nothing special",
      error: sdkError("InvalidSsmlException", 400),
      payload: {
        title: TITLE,
        message: "Amazon Polly could not read this text with this voice. Try another voice.",
        detail: "InvalidSsmlException: InvalidSsmlException",
      },
    },
    {
      failure: "a malformed Azure region, refused before any request",
      error: new AzureRegionError("East US"),
      payload: {
        title: TITLE,
        message:
          "The Azure Speech region in Settings looks wrong. Fix it, or pick a voice from another provider.",
        detail: 'AzureRegionError: Azure region "East US" is invalid',
      },
    },
    {
      failure: "the notice the background throws when nothing is selected",
      error: new UserFacingError({
        titleKey: "errors.read_failed_title",
        messageKey: "errors.no_selection",
        detail: "NoSelection: readActiveTabSelection() returned no text",
      }),
      payload: {
        title: TITLE,
        message: "Select some text on the page first.",
        detail: "NoSelection: readActiveTabSelection() returned no text",
      },
    },
    {
      failure: "a notice with its own fix link",
      error: new UserFacingError({
        titleKey: "settings.storage_error_newer_title",
        messageKey: "settings.storage_error_newer",
        detail: "SettingsNewerError: stored schemaVersion 3 > 2",
        action: { labelKey: "settings.storage_error_newer_action", url: "https://store.example/" },
      }),
      payload: {
        title: "Settings locked by a newer version",
        message:
          "Update the extension to change settings. This device is reading settings saved by a newer version.",
        detail: "SettingsNewerError: stored schemaVersion 3 > 2",
        action: { label: "Open the store page", url: "https://store.example/" },
      },
    },
    {
      failure: "a plain Error carrying one of our sentences (no longer a notice)",
      error: new Error("Select some text on the page first."),
      payload: {
        title: TITLE,
        message: "Something went wrong. Try again, or pick another voice.",
        detail: "Error: Select some text on the page first.",
      },
    },
    {
      failure: "a plain Error with technical text (Firefox's audio session)",
      error: new Error("Error loading audio source: NS_ERROR_DOM_MEDIA_METADATA_ERR"),
      payload: {
        title: TITLE,
        message: "Something went wrong. Try again, or pick another voice.",
        detail: "Error: Error loading audio source: NS_ERROR_DOM_MEDIA_METADATA_ERR",
      },
    },
    {
      failure: "machinery nobody recognizes",
      error: new RangeError("Invalid array length"),
      payload: {
        title: TITLE,
        message: "Something went wrong. Try again, or pick another voice.",
        detail: "RangeError: Invalid array length",
      },
    },
    {
      failure: "no voice selected",
      error: new NoVoiceSelectedError(),
      payload: {
        title: "No voice selected",
        message: "Open the extension popup and pick a voice in Preferences.",
        detail: "NoVoiceSelectedError: settings.selection is null",
      },
    },
    {
      failure: "a disabled provider",
      error: new ProviderDisabledError("google"),
      payload: {
        title: "Provider is disabled",
        message: "Enable the provider in Settings or pick a voice from another provider.",
        detail: "ProviderDisabledError: settings.perProvider.google.enabled is false",
      },
    },
    {
      failure: "a rejection carrying no text at all",
      error: "",
      payload: {
        title: TITLE,
        message: "Something went wrong. Try again, or pick another voice.",
        detail: "Error: the thrown value has no text",
      },
    },
  ])("tells the user what to do about $failure", ({ error, payload }) => {
    expect(describeFailure(error)).toEqual(payload);
  });

  it.each([
    {
      provider: "google" as const,
      message: "Could not reach Google Cloud TTS. Check your internet connection.",
    },
    {
      provider: "azure" as const,
      message:
        "Could not reach Azure Speech. Check the region in Settings and your internet connection.",
    },
    {
      provider: "polly" as const,
      message:
        "Could not reach Amazon Polly. Check the region in Settings and your internet connection.",
    },
    {
      provider: "custom" as const,
      message:
        "Could not reach your server. Check the server URL in Settings and that the server is running.",
    },
  ])("names $provider when the caller knows whose fetch got no answer", ({ provider, message }) => {
    expect(describeFailure(networkError(), { providerId: provider })).toEqual({
      title: TITLE,
      message,
      detail: "TypeError: Failed to fetch",
    });
  });

  it("recognizes the disabled API whatever Google calls it and wherever the link sits", () => {
    const detail =
      "Access Not Configured. Cloud Text-to-Speech API has not been used in project 42 before or it is disabled. Enable it by visiting https://console.cloud.google.com/apis/api/texttospeech.googleapis.com/overview?project=42. Then retry.";
    expect(describeFailure(http("google", 403, detail))).toEqual({
      title: TITLE,
      message:
        "This voice needs the Cloud Text-to-Speech API switched on in your Google Cloud TTS account. Turn it on, wait a minute, then try again.",
      action: {
        label: "Fix it on the Google Cloud TTS website",
        url: "https://console.cloud.google.com/apis/api/texttospeech.googleapis.com/overview?project=42",
      },
      detail: `ProviderHttpError: Google Cloud TTS synthesis failed: HTTP 403 (${detail.replace("?project=42.", "")})`,
    });
  });

  it("trusts the error's own provider over the caller's context", () => {
    expect(describeFailure(http("openai", 401), { providerId: "google" })).toEqual({
      title: TITLE,
      message:
        "Your OpenAI key was rejected. Check it in Settings, or pick a voice from another provider.",
      detail: "ProviderHttpError: OpenAI synthesis failed: HTTP 401",
    });
  });

  // The title names what the user asked for; the sentence and the detail are the failure's own, whatever the operation.
  it.each([
    { operation: "download" as const, title: "Could not download" },
    { operation: "preview" as const, title: "Could not play the sample" },
    { operation: "scan" as const, title: "Check failed" },
    { operation: "read" as const, title: TITLE },
    { operation: undefined, title: TITLE },
  ])("titles a $operation failure as one", ({ operation, title }) => {
    const context = operation ? { operation } : {};
    expect(describeFailure(http("openai", 429), context)).toEqual({
      title,
      message: "OpenAI is busy right now. Try again in a moment.",
      detail: "ProviderHttpError: OpenAI synthesis failed: HTTP 429",
    });
    expect(describeFailure(networkError(), { ...context, providerId: "google" })).toEqual({
      title,
      message: "Could not reach Google Cloud TTS. Check your internet connection.",
      detail: "TypeError: Failed to fetch",
    });
  });
});

// The read banner and the Save & test verdict read one failure the same way: the class the banner's
// sentence names is the class the verdict's code names, whatever the error's text says.
describe("the banner and the Save & test verdict agree on a failure's class", () => {
  it.each([
    {
      failure: "a 500 whose body talks about the connection",
      provider: "polly" as const,
      error: http("polly", 500, "connection reset by peer"),
      message:
        "Amazon Polly is having trouble. Try again later, or pick a voice from another provider.",
      code: "unknown",
    },
    {
      failure: "a 401",
      provider: "azure" as const,
      error: http("azure", 401),
      message:
        "Your Azure Speech key was rejected. Check it in Settings, or pick a voice from another provider.",
      code: "authentication",
    },
    {
      failure: "a 403 without a recognisable story",
      provider: "openai" as const,
      error: http("openai", 403),
      message:
        "Your OpenAI key is not allowed to use speech. Give it permission in your OpenAI account, or pick a voice from another provider.",
      code: "permission",
    },
    {
      failure: "the Azure region refused before any request",
      provider: "azure" as const,
      error: new AzureRegionError("east us"),
      message:
        "The Azure Speech region in Settings looks wrong. Fix it, or pick a voice from another provider.",
      code: "region",
    },
    {
      failure: "a Polly key IAM denies (a 403 by status)",
      provider: "polly" as const,
      error: sdkError("AccessDeniedException", 403),
      message:
        "Your Amazon Polly key is not allowed to use speech. Give it permission in your Amazon Polly account, or pick a voice from another provider.",
      code: "permission",
    },
    {
      failure: "a fetch that got no answer",
      provider: "google" as const,
      error: networkError(),
      message: "Could not reach Google Cloud TTS. Check your internet connection.",
      code: "network",
    },
    {
      failure: "a deadline that ran out",
      provider: "openai" as const,
      error: new DOMException("The operation timed out", "TimeoutError"),
      message: "Could not reach OpenAI. Check your internet connection.",
      code: "network",
    },
  ])("$failure", ({ provider, error, message, code }) => {
    expect(describeFailure(error, { providerId: provider }).message).toBe(message);
    expect(classifyValidationError(error, getProvider(provider), {})).toMatchObject({
      ok: false,
      code,
    });
  });
});

describe("surfaceError", () => {
  it("sends the same notice to the active tab's toast and the popup banner", async () => {
    fakeBrowser.reset();
    const toTab = vi.fn(async () => undefined);
    Object.assign(fakeBrowser.tabs, {
      query: vi.fn(async () => [{ id: 7 }]),
      sendMessage: toTab,
    });
    const toPopup = vi.spyOn(fakeBrowser.runtime, "sendMessage").mockResolvedValue(undefined);

    await surfaceError(http("google", 403, GOOGLE_DISABLED_DETAIL));

    const payload = describeFailure(http("google", 403, GOOGLE_DISABLED_DETAIL));
    expect(payload).toMatchObject({ action: expect.anything(), detail: expect.any(String) });
    // The toast alone also gets its control labels, in the display language.
    expect(toTab).toHaveBeenCalledExactlyOnceWith(7, {
      to: "content",
      id: "setError",
      payload: { ...payload, labels: { details: "Details", dismiss: "Dismiss" } },
    });
    // The popup alone also learns which provider failed, for the bug report.
    expect(toPopup).toHaveBeenCalledExactlyOnceWith({
      to: "popup",
      id: "backgroundError",
      payload: { ...payload, providerId: "google" },
    });
  });

  it("still reaches the popup when no tab can take the toast", async () => {
    fakeBrowser.reset();
    Object.assign(fakeBrowser.tabs, {
      query: vi.fn(async () => {
        throw new Error("no tabs here");
      }),
    });
    const toPopup = vi.spyOn(fakeBrowser.runtime, "sendMessage").mockResolvedValue(undefined);

    await surfaceError(
      new UserFacingError({
        titleKey: "errors.read_failed_title",
        messageKey: "errors.no_selection",
        detail: "NoSelection: readActiveTabSelection() returned no text",
      }),
    );

    expect(toPopup).toHaveBeenCalledExactlyOnceWith({
      to: "popup",
      id: "backgroundError",
      payload: {
        title: TITLE,
        message: "Select some text on the page first.",
        detail: "NoSelection: readActiveTabSelection() returned no text",
      },
    });
  });

  it("blanks a configured key a provider carried from the body into the sentence, and drops a fix link carrying it", async () => {
    fakeBrowser.reset();
    Object.assign(fakeBrowser.tabs, { query: vi.fn(async () => []) });
    const toPopup = vi.spyOn(fakeBrowser.runtime, "sendMessage").mockResolvedValue(undefined);
    const apiKey = "AIzaSyExampleKey1234";
    await seedSettings({
      ...DEFAULT_SETTINGS,
      ...withProviderPrefs(DEFAULT_SETTINGS, "google", { credentials: { apiKey } }),
    });
    // Google's reading takes the feature name and the console link from the
    // body; a body that quotes the key in both puts it in message and action.
    const body = `${apiKey} has not been used in project 42 before or it is disabled. Enable it by visiting https://console.cloud.google.com/apis/api/x/overview?key=${apiKey} then retry.`;
    const error = http("google", 403, body);
    expect(describeFailure(error).message).toContain(apiKey);
    expect(describeFailure(error).action?.url).toContain(apiKey);

    await surfaceError(error);

    expect(toPopup).toHaveBeenCalledExactlyOnceWith({
      to: "popup",
      id: "backgroundError",
      payload: {
        title: TITLE,
        message:
          "This voice needs the [redacted] switched on in your Google Cloud TTS account. Turn it on, wait a minute, then try again.",
        detail:
          "ProviderHttpError: Google Cloud TTS synthesis failed: HTTP 403 ([redacted] has not been used in project 42 before or it is disabled. Enable it by visiting https://console.cloud.google.com/apis/api/x/overview then retry.)",
        providerId: "google",
      },
    });
  });

  // A JWT: a header under 40 characters, then two long segments. The shape rule blanks the segments and
  // leaves the head, which no longer matches as part of the whole key.
  const JWT_HEAD = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9";
  const JWT = `${JWT_HEAD}.${"a".repeat(40)}.${"b".repeat(40)}`;

  it.each([
    {
      key: "a key too short to be recognized by shape",
      apiKey: "short-secret-123",
      echoed: "Rejected credential short-secret-123",
      shapeLeaves: "short-secret-123",
      shown: "Rejected credential [redacted]",
    },
    {
      key: "a JWT-shaped key, whose head the shape rules alone keep",
      apiKey: JWT,
      echoed: `Invalid token ${JWT}`,
      shapeLeaves: JWT_HEAD,
      shown: "Invalid token [redacted]",
    },
  ])("blanks $key when the server echoes it", async ({ apiKey, echoed, shapeLeaves, shown }) => {
    fakeBrowser.reset();
    Object.assign(fakeBrowser.tabs, { query: vi.fn(async () => []) });
    const toPopup = vi.spyOn(fakeBrowser.runtime, "sendMessage").mockResolvedValue(undefined);
    await seedSettings({
      ...DEFAULT_SETTINGS,
      ...withProviderPrefs(DEFAULT_SETTINGS, "custom", {
        credentials: { baseUrl: "https://tts.example/v1", apiKey },
      }),
    });
    const error = http("custom", 401, echoed);
    expect(describeFailure(error).detail).toContain(shapeLeaves);

    await surfaceError(error);

    expect(toPopup).toHaveBeenCalledExactlyOnceWith({
      to: "popup",
      id: "backgroundError",
      payload: expect.objectContaining({
        detail: `ProviderHttpError: OpenAI-compatible synthesis failed: HTTP 401 (${shown})`,
      }),
    });
  });

  // Google's reading takes the feature name and the console link from the body, so a key-shaped
  // value there reaches the sentence and the fix link; with no settings to blank from, the shape
  // rules are all that stands between it and the banner and the toast. The flag read is the first
  // storage read, so its rejection is the whole failure.
  it("shape-redacts the sentence and drops the fix link too when settings cannot be read, so a key-shaped value never reaches the banner or the toast raw", async () => {
    fakeBrowser.reset();
    const toTab = vi.fn(async () => undefined);
    Object.assign(fakeBrowser.tabs, { query: vi.fn(async () => [{ id: 7 }]), sendMessage: toTab });
    const toPopup = vi.spyOn(fakeBrowser.runtime, "sendMessage").mockResolvedValue(undefined);
    vi.spyOn(fakeBrowser.storage.local, "get").mockRejectedValue(new Error("storage unavailable"));
    const key = "AIzaSyExampleKey0123456789abcdefghijklmnop";
    const body = `${key} has not been used in project 42 before or it is disabled. Enable it by visiting https://console.cloud.google.com/apis/api/x/overview?key=${key} then retry.`;
    const error = http("google", 403, body);
    expect(describeFailure(error).action?.url).toContain(key);

    await surfaceError(error);

    const shown = {
      title: TITLE,
      message:
        "This voice needs the [redacted] switched on in your Google Cloud TTS account. Turn it on, wait a minute, then try again.",
      detail:
        "ProviderHttpError: Google Cloud TTS synthesis failed: HTTP 403 ([redacted] has not been used in project 42 before or it is disabled. Enable it by visiting https://console.cloud.google.com/apis/api/x/overview then retry.)",
    };
    expect(toTab).toHaveBeenCalledExactlyOnceWith(7, {
      to: "content",
      id: "setError",
      payload: { ...shown, labels: { details: "Details", dismiss: "Dismiss" } },
    });
    expect(toPopup).toHaveBeenCalledExactlyOnceWith({
      to: "popup",
      id: "backgroundError",
      payload: { ...shown, providerId: "google" },
    });
  });
});

/** Drift guarded: the text a user had read aloud reaching the popup's Details panel and the
 *  bug-report URL through a provider's echo, and the pass that blanks it undoing the credential
 *  redaction or the classification on the way. A FastAPI server answers a request Pydantic rejects
 *  with a 422 that quotes the rejected value back; Kokoro-FastAPI's input length limit is one such
 *  rejection, and the value is then the whole text. */
describe("the render pass blanks the sent text with the credentials", () => {
  const SENTENCE = 'Mira said "not today"\nand closed the book.';

  /** The 422 body FastAPI builds from a Pydantic error, the rejected value quoted as JSON. */
  function fastApi422(input: string): string {
    const msg = "String should have at most 20 characters";
    return JSON.stringify({
      detail: [{ type: "string_too_long", loc: ["body", "input"], msg, input }],
    });
  }

  /** The popup's copy of the notice, which the Details panel and the bug report read. */
  async function surfacedToPopup(error: ProviderHttpError): Promise<ErrorPayload> {
    Object.assign(fakeBrowser.tabs, { query: vi.fn(async () => []) });
    const toPopup = vi.spyOn(fakeBrowser.runtime, "sendMessage").mockResolvedValue(undefined);
    await surfaceError(error);
    expect(toPopup).toHaveBeenCalledExactlyOnceWith({
      to: "popup",
      id: "backgroundError",
      payload: expect.objectContaining({ providerId: error.provider }),
    });
    const message: unknown = toPopup.mock.calls[0]?.[0];
    return (message as { payload: ErrorPayload }).payload;
  }

  // A sent-text pass before the credential pass leaves the key in fragments neither the configured
  // value nor its shape matches; the merged pass keeps it whole. (The unit case with a partial
  // overlap is the one that shows neither order works in general.)
  it("keeps an echoed key whole under [redacted] when the sent text sits inside it", async () => {
    fakeBrowser.reset();
    const apiKey = "0123456789ABCDEFtimeGHIJ";
    await seedSettings({
      ...DEFAULT_SETTINGS,
      ...withProviderPrefs(DEFAULT_SETTINGS, "openai", { credentials: { apiKey } }),
    });
    const body = `Incorrect API key provided: ${apiKey}. Rejected input: time`;
    const error = new ProviderHttpError("openai", "synthesis", 401, body, "time");

    const payload = await surfacedToPopup(error);

    // The two markers spelled out: a credential and the sent text must read apart.
    expect(payload.detail).toBe(
      "ProviderHttpError: OpenAI synthesis failed: HTTP 401 (Incorrect API key provided: [redacted]. Rejected input: [text omitted])",
    );
  });

  it("classifies on the body as served and blanks the sent text only in the shown detail", async () => {
    fakeBrowser.reset();
    const body = "API key not valid. Please pass a valid API key.";
    const error = new ProviderHttpError("google", "synthesis", 400, body, "API");
    expect(describeProviderFailure(error, getProvider("google")).kind).toBe("key_rejected");

    const payload = await surfacedToPopup(error);

    expect(payload.message).toBe(
      "Your Google Cloud TTS key was rejected. Check it in Settings, or pick a voice from another provider.",
    );
    expect(payload.detail).toBe(
      `ProviderHttpError: Google Cloud TTS synthesis failed: HTTP 400 (${TEXT_OMITTED} key not valid. Please pass a valid ${TEXT_OMITTED} key.)`,
    );
  });

  it("blanks the whole text a FastAPI 422 quoted back", async () => {
    fakeBrowser.reset();
    const error = new ProviderHttpError("custom", "synthesis", 422, fastApi422(SENTENCE), SENTENCE);

    const payload = await surfacedToPopup(error);

    expect(payload.detail).toBe(
      `ProviderHttpError: OpenAI-compatible synthesis failed: HTTP 422 (${fastApi422(TEXT_OMITTED)})`,
    );
    expect(payload.detail).not.toContain("Mira said");
  });

  // The fallback for an unreadable settings store renders by shape alone; the sent text must leave
  // there too, or a selection reaches the toast, the popup, and the bug report whenever the store
  // fails.
  it("blanks the sent text when the settings cannot be read", async () => {
    fakeBrowser.reset();
    const read = vi
      .spyOn(fakeBrowser.storage.local, "get")
      .mockRejectedValue(new Error("Access to storage is not allowed from this context"));
    try {
      const error = new ProviderHttpError(
        "custom",
        "synthesis",
        422,
        fastApi422(SENTENCE),
        SENTENCE,
      );

      const payload = await surfacedToPopup(error);

      expect(payload.detail).toContain(TEXT_OMITTED);
      expect(JSON.stringify(payload)).not.toContain("Mira said");
    } finally {
      read.mockRestore();
    }
  });

  // describeFailure renders by shape alone and never reads the settings; the inline notices that
  // call it directly must lose the sent text as well.
  it("blanks the sent text on the direct shape-only renderer", () => {
    const error = new ProviderHttpError("custom", "synthesis", 422, fastApi422(SENTENCE), SENTENCE);

    const payload = describeFailure(error, { operation: "download" });

    expect(payload.detail).toContain(TEXT_OMITTED);
    expect(JSON.stringify(payload)).not.toContain("Mira said");
  });

  // Google's reading lifts the feature name out of the body into the sentence; a body that echoes
  // the selection as the feature name would read it aloud in the notice.
  const DISABLED_FEATURE_BODY =
    `Private Memo has not been used in project ${FAKE_GOOGLE_PROJECT} before or it is disabled. ` +
    `Enable it by visiting ${GOOGLE_CONSOLE_URL} then retry.`;
  const DISABLED_FEATURE_SENTENCE = `This voice needs the ${TEXT_OMITTED} switched on in your Google Cloud TTS account. Turn it on, wait a minute, then try again.`;

  it("blanks the sent text out of the notice's sentence", async () => {
    fakeBrowser.reset();
    const error = new ProviderHttpError(
      "google",
      "synthesis",
      403,
      DISABLED_FEATURE_BODY,
      "Private Memo",
    );

    const payload = await surfacedToPopup(error);

    expect(payload.message).toBe(DISABLED_FEATURE_SENTENCE);
    expect(payload.action?.url).toBe(GOOGLE_CONSOLE_URL);
    expect(payload.detail).not.toContain("Private Memo");
  });

  it("blanks the sent text out of the sentence on the shape-only path too", () => {
    const error = new ProviderHttpError(
      "google",
      "synthesis",
      403,
      DISABLED_FEATURE_BODY,
      "Private Memo",
    );

    const payload = describeFailure(error);

    expect(payload.message).toBe(DISABLED_FEATURE_SENTENCE);
    expect(payload.detail).not.toContain("Private Memo");
  });

  // A billing body quotes the console link; a user who selected that very link would get it back as
  // the fix link, so the action goes, as it does for a link the credential redaction would change.
  it("drops an action whose link carries the sent text", async () => {
    fakeBrowser.reset();
    const body =
      `This API method requires billing to be enabled. Please enable billing on project ${FAKE_GOOGLE_PROJECT} ` +
      `by visiting ${GOOGLE_CONSOLE_URL} then retry.`;
    const error = new ProviderHttpError("google", "synthesis", 403, body, GOOGLE_CONSOLE_URL);

    const payload = await surfacedToPopup(error);

    expect(payload.message).toBe(
      "Your Google Cloud TTS account needs billing switched on. Turn it on, wait a minute, then try again.",
    );
    expect(payload.action).toBeUndefined();
    expect(payload.detail).not.toContain("console.developers.google.com");

    // The inline renderer keeps a link the shape rules would change, but not one carrying the text.
    expect(describeFailure(error).action).toBeUndefined();
    const otherSelection = new ProviderHttpError("google", "synthesis", 403, body, "Private Memo");
    expect(describeFailure(otherSelection).action?.url).toBe(GOOGLE_CONSOLE_URL);
  });

  // A key-shaped feature name that is not configured: the sentence pass must carry the shape rules
  // too, or the sent text inside the key leaves it in fragments around the marker.
  it("renders an unconfigured key-shaped feature name as one [redacted] in the sentence", async () => {
    fakeBrowser.reset();
    const key = `AIzaEXAMPLE${"x".repeat(28)}`;
    const body =
      `${key} has not been used in project ${FAKE_GOOGLE_PROJECT} before or it is disabled. ` +
      `Enable it by visiting ${GOOGLE_CONSOLE_URL} then retry.`;
    const error = new ProviderHttpError("google", "synthesis", 403, body, "EXAMPLE");

    const payload = await surfacedToPopup(error);

    expect(payload.message).toBe(
      "This voice needs the [redacted] switched on in your Google Cloud TTS account. Turn it on, wait a minute, then try again.",
    );
    expect(payload.action?.url).toBe(GOOGLE_CONSOLE_URL);
  });
});
