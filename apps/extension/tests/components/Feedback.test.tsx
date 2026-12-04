import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { GITHUB_NEW_ISSUE_URL, PROVIDER_NAMES } from "@cloud-speech/constants";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import { parse } from "yaml";
import { z } from "zod";
import {
  Feedback,
  INSTALL_SOURCE_READ_TIMEOUT_MS,
  MAX_REPORT_DETAIL_URL_BYTES,
} from "@/components/app/views/Feedback";
import {
  clearBackgroundError,
  getLastReportedError,
  reportBackgroundError,
} from "@/lib/errors/background-error";
import { DEFAULT_SETTINGS } from "@/lib/settings/storage";
import { i18n } from "@/lib/text/i18n-runtime";
import { localeRuntime } from "../helpers/en-locale";

// The templates live outside the TypeScript graph, so the test reads them from disk.
const templatesDir = resolve(__dirname, "../../../../.github/ISSUE_TEMPLATE");

// The last-reported slot is module state without a reset; the one test that
// needs a popup that saw no failure overrides the read.
vi.mock("@/lib/errors/background-error", { spy: true });

const IssueFormSchema = z.object({
  body: z.array(z.object({ id: z.string().optional() })),
});

function formFieldIds(template: string): string[] {
  const form = IssueFormSchema.parse(parse(readFileSync(resolve(templatesDir, template), "utf8")));
  return form.body.flatMap((field) => (field.id ? [field.id] : []));
}

const RAW_DETAIL = "ProviderHttpError: Google Cloud TTS synthesis failed: HTTP 403";
const LOGS = `feedback.last_background_error\n${RAW_DETAIL}`;

const manifest: ReturnType<typeof fakeBrowser.runtime.getManifest> = {
  manifest_version: 3,
  name: "Cloud Speech",
  version: "2.3.4",
};

const target = import.meta.env.FIREFOX
  ? {
      userAgent:
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 14.5; rv:128.0) Gecko/20100101 Firefox/128.0",
      environment: "Firefox 128.0",
      listing: "Firefox Add-ons",
    }
  : {
      userAgent:
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.6099.109 Safari/537.36",
      environment: "Chrome 120.0.6099.109",
      listing: "Built from source",
    };

/** fakeBrowser's management.getSelf throws "not implemented" synchronously; this answers as Firefox
 *  does, with the one field the listing reads. */
function answerGetSelf(installType: string): void {
  vi.spyOn(fakeBrowser.management, "getSelf").mockResolvedValue({ installType } as never);
}

async function openedIssueUrl(button: string): Promise<URL> {
  const create = vi.spyOn(fakeBrowser.tabs, "create").mockReturnValue(undefined);
  render(<Feedback />);
  fireEvent.click(screen.getByText(button));
  await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
  return new URL(create.mock.calls[0]?.[0]?.url ?? "");
}

describe("Feedback issue links", () => {
  const originalUserAgent = navigator.userAgent;

  beforeEach(async () => {
    fakeBrowser.reset();
    // No update_url in the manifest, which Cloud Speech reads as an unpacked Chrome build.
    vi.spyOn(fakeBrowser.runtime, "getManifest").mockReturnValue(manifest);
    // On Firefox, installType "normal": an ordinary package install, what "Firefox Add-ons" stands for.
    answerGetSelf("normal");
    Object.defineProperty(navigator, "userAgent", { configurable: true, value: target.userAgent });
    await fakeBrowser.storage.sync.set({
      settings: {
        ...DEFAULT_SETTINGS,
        selection: { providerId: "polly", voiceId: "Joanna", model: "neural" },
      },
    });
    // The failure the user is reporting: a Google preview failed while Polly is selected. Its banner has dismissed
    // itself by now, and its raw detail and its provider must still reach the form.
    reportBackgroundError(
      { title: "Could not read aloud", message: "m", detail: RAW_DETAIL },
      "google",
    );
    clearBackgroundError();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
    Object.defineProperty(navigator, "userAgent", { configurable: true, value: originalUserAgent });
  });

  it.each([
    {
      button: "feedback.report_bug",
      template: "bug_report.yml",
      fields: {
        version: manifest.version,
        listing: target.listing,
        environment: target.environment,
        provider: PROVIDER_NAMES.google,
        logs: LOGS,
      },
    },
    {
      button: "feedback.request_feature",
      template: "feature_request.yml",
      fields: {},
    },
  ])(
    "$button opens $template with every query key prefilling one of its fields",
    async ({ button, template, fields }) => {
      const url = await openedIssueUrl(button);

      expect(`${url.origin}${url.pathname}`).toBe(GITHUB_NEW_ISSUE_URL);
      expect(Object.fromEntries(url.searchParams)).toEqual({ template, ...fields });

      expect(existsSync(resolve(templatesDir, template)), `${template} exists`).toBe(true);
      // GitHub prefills a field only from a query key equal to its id in the named template; any
      // other key is silently dropped.
      const fieldIds = formFieldIds(template);
      for (const key of url.searchParams.keys()) {
        if (key === "template") continue;
        expect(fieldIds, `${template} declares a field with id "${key}"`).toContain(key);
      }
    },
  );

  it("attaches neither provider nor logs when no failure was seen", async () => {
    // Once: a lasting return value would outlive this test (restoreAllMocks does not undo a module spy's).
    vi.mocked(getLastReportedError).mockReturnValueOnce(null);

    const url = await openedIssueUrl("feedback.report_bug");

    expect(Object.fromEntries(url.searchParams)).toEqual({
      template: "bug_report.yml",
      version: manifest.version,
      listing: target.listing,
      environment: target.environment,
    });
  });

  describe("a detail too long for the new-issue URL", () => {
    // What URLSearchParams writes for a text: the budget is spent in this form.
    const encodedLength = (text: string) =>
      new URLSearchParams({ text }).toString().length - "text=".length;
    const MARKER =
      /\n\[detail truncated: (\d+) more characters; open Details in the extension for the full text\]$/;

    async function truncatedLogs(detail: string): Promise<{ head: string; omitted: number }> {
      reportBackgroundError({ title: "t", message: "m", detail }, "openai");
      clearBackgroundError();
      const url = await openedIssueUrl("feedback.report_bug");
      // GitHub refuses a request line above roughly 8 KB with 414.
      expect(url.href.length).toBeLessThan(8000);
      const logs = url.searchParams.get("logs") ?? "";
      const marker = MARKER.exec(logs);
      expect(marker, "the marker line ends the logs").not.toBeNull();
      const body = logs.slice("feedback.last_background_error\n".length, marker?.index);
      return { head: body, omitted: Number(marker?.[1]) };
    }

    it.each([
      // A custom server's HTML error page: ASCII, but `<` and spaces encode to three and one characters.
      { name: "a 100 KB HTML page", detail: "<html><body>EXAMPLE error page ".repeat(4000) },
      // Nine encoded characters per code unit: a character cap of 2000 would still make an 18 KB URL.
      { name: "2000 CJK characters", detail: "\u4E2D".repeat(2000) },
    ])("carries the longest head of $name that fits and counts the rest", async ({ detail }) => {
      const { head, omitted } = await truncatedLogs(detail);

      expect(detail.startsWith(head)).toBe(true);
      expect(omitted).toBe(detail.length - head.length);
      expect(encodedLength(head)).toBeLessThanOrEqual(MAX_REPORT_DETAIL_URL_BYTES);
      expect(encodedLength(detail.slice(0, head.length + 1))).toBeGreaterThan(
        MAX_REPORT_DETAIL_URL_BYTES,
      );
    });

    it("keeps a detail whose encoding is exactly the budget whole", async () => {
      const detail = "x".repeat(MAX_REPORT_DETAIL_URL_BYTES);
      reportBackgroundError({ title: "t", message: "m", detail }, "openai");
      clearBackgroundError();

      const url = await openedIssueUrl("feedback.report_bug");

      expect(url.searchParams.get("logs")).toBe(`feedback.last_background_error\n${detail}`);
    });

    it("never cuts a surrogate pair in half", async () => {
      // An emoji (twelve encoded characters) sits where the budget has room for its lone high half (nine) but not for the pair.
      const room = MAX_REPORT_DETAIL_URL_BYTES - 10;
      const detail = `${"x".repeat(room)}\u{1F600}${"y".repeat(10)}`;

      const { head, omitted } = await truncatedLogs(detail);

      expect(head).toBe("x".repeat(room));
      expect(head).not.toContain("\uFFFD");
      expect(omitted).toBe(12);
    });
  });

  it("names no provider when the failure was attributed to none, whatever is selected", async () => {
    reportBackgroundError({ title: "Could not read aloud", message: "m", detail: RAW_DETAIL });
    clearBackgroundError();

    const url = await openedIssueUrl("feedback.report_bug");

    expect(Object.fromEntries(url.searchParams)).toEqual({
      template: "bug_report.yml",
      version: manifest.version,
      listing: target.listing,
      environment: target.environment,
      logs: LOGS,
    });
  });

  describe("the listing field says where this copy came from", () => {
    describe.skipIf(!import.meta.env.FIREFOX)("Firefox asks management.getSelf", () => {
      it.each([
        // A temporary add-on: about:debugging or web-ext run.
        { answer: 'installType "development"', installType: "development" },
        // Installed by other software: no store the report can vouch for.
        { answer: 'installType "sideload"', installType: "sideload" },
      ])("$answer reports Built from source", async ({ installType }) => {
        answerGetSelf(installType);

        const url = await openedIssueUrl("feedback.report_bug");

        expect(url.searchParams.get("listing")).toBe("Built from source");
      });

      it("a rejected read reports Built from source", async () => {
        vi.spyOn(fakeBrowser.management, "getSelf").mockRejectedValue(new Error("unavailable"));

        const url = await openedIssueUrl("feedback.report_bug");

        expect(url.searchParams.get("listing")).toBe("Built from source");
      });

      it("no management namespace at all reports Built from source", async () => {
        // The call throws before any promise exists.
        vi.spyOn(fakeBrowser, "management", "get").mockReturnValue(undefined as never);

        const url = await openedIssueUrl("feedback.report_bug");

        expect(url.searchParams.get("listing")).toBe("Built from source");
      });

      it("a click before the read settles waits for it and sends Firefox Add-ons", async () => {
        const read = Promise.withResolvers<{ installType: string }>();
        const getSelf = vi
          .spyOn(fakeBrowser.management, "getSelf")
          .mockReturnValue(read.promise as never);
        const create = vi.spyOn(fakeBrowser.tabs, "create").mockReturnValue(undefined);
        render(<Feedback />);
        expect(getSelf).toHaveBeenCalledTimes(1);

        fireEvent.click(screen.getByText("feedback.report_bug"));
        expect(create).not.toHaveBeenCalled();
        expect(getSelf).toHaveBeenCalledTimes(1);
        read.resolve({ installType: "normal" });

        await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
        const url = new URL(create.mock.calls[0]?.[0]?.url ?? "");
        expect(url.searchParams.get("listing")).toBe("Firefox Add-ons");
      });

      it("a read that never settles still opens the form, with Built from source", async () => {
        vi.useFakeTimers();
        vi.spyOn(fakeBrowser.management, "getSelf").mockReturnValue(new Promise(() => {}) as never);
        const create = vi.spyOn(fakeBrowser.tabs, "create").mockReturnValue(undefined);
        render(<Feedback />);
        // The wait is the click's, not the render's: a timer started at render would be up by now.
        await vi.advanceTimersByTimeAsync(INSTALL_SOURCE_READ_TIMEOUT_MS);

        fireEvent.click(screen.getByText("feedback.report_bug"));
        await vi.advanceTimersByTimeAsync(INSTALL_SOURCE_READ_TIMEOUT_MS - 1);
        expect(create).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(1);

        expect(create).toHaveBeenCalledTimes(1);
        const url = new URL(create.mock.calls[0]?.[0]?.url ?? "");
        expect(url.searchParams.get("listing")).toBe("Built from source");
      });
    });

    describe.skipIf(import.meta.env.FIREFOX)("Chrome reads the manifest's update_url", () => {
      it("a store install reports Chrome Web Store in the click itself", () => {
        vi.spyOn(fakeBrowser.runtime, "getManifest").mockReturnValue({
          ...manifest,
          update_url: "https://clients2.google.com/service/update2/crx",
        });
        const create = vi.spyOn(fakeBrowser.tabs, "create").mockReturnValue(undefined);
        render(<Feedback />);

        fireEvent.click(screen.getByText("feedback.report_bug"));

        expect(create).toHaveBeenCalledTimes(1);
        const url = new URL(create.mock.calls[0]?.[0]?.url ?? "");
        expect(url.searchParams.get("listing")).toBe("Chrome Web Store");
      });
    });
  });
});

describe("Feedback description", () => {
  // With no locale loaded the view echoes keys, so a line dropped from the view, or the two fields folded
  // back into prose, would fail nothing else. Each locale's shipped strings are rendered in turn; a key
  // missing from one file throws inside its render.
  it.each(["en", "hi", "zh_CN", "zh_TW"])(
    "renders the %s lines in order: four paragraphs, the two pre-filled fields as one list",
    (locale) => {
      const { t } = localeRuntime(locale).i18n;
      vi.spyOn(i18n, "t").mockImplementation(t);

      render(<Feedback />);

      const block = screen.getByText(t("feedback.description_lead")).parentElement;
      const lines = [...(block?.querySelectorAll("p, ul > li") ?? [])];
      expect(lines.map((line) => [line.tagName, line.textContent])).toEqual([
        ["P", t("feedback.description_lead")],
        ["P", t("feedback.description_prefill")],
        ["LI", t("feedback.description_field_build")],
        ["LI", t("feedback.description_field_error")],
        ["P", t("feedback.description_edit")],
        ["P", t("feedback.description_keys")],
      ]);
      expect(block?.querySelectorAll("ul")).toHaveLength(1);
    },
  );
});
