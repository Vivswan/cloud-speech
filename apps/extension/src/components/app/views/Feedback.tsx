import { GITHUB_ISSUES_URL, GITHUB_NEW_ISSUE_URL, PROVIDER_NAMES } from "@cloud-speech/constants";
import { Bug, Lightbulb, Star } from "lucide-react";
import { useState } from "react";
import { browser } from "#imports";
import { Button } from "@/components/ui/button";
import { Card, SectionTitle } from "@/components/ui/card";
import { getLastReportedError } from "@/lib/errors/background-error";
import { i18n } from "@/lib/text/i18n-runtime";
import { isFirefoxStoreInstall, isStoreInstall, reviewUrl } from "@/lib/text/listing";

// Verbatim the dropdown options in .github/ISSUE_TEMPLATE/bug_report.yml: GitHub prefills only an exact match.
export const INSTALL_SOURCES = {
  chrome: "Chrome Web Store",
  firefox: "Firefox Add-ons",
  source: "Built from source",
} as const;

// How long a click waits for Firefox's install-source read before the form opens anyway.
export const INSTALL_SOURCE_READ_TIMEOUT_MS = 300;

/** "Chrome 120.0.6099.109", or undefined when the user agent hides the version. */
function browserEnvironment(): string | undefined {
  const ua = import.meta.env.FIREFOX
    ? { name: "Firefox", pattern: /Firefox\/([\d.]+)/ }
    : { name: "Chrome", pattern: /Chrome\/([\d.]+)/ };
  const version = ua.pattern.exec(navigator.userAgent)?.[1];
  return version ? `${ua.name} ${version}` : undefined;
}

function chromeInstallSource(): string {
  return isStoreInstall() ? INSTALL_SOURCES.chrome : INSTALL_SOURCES.source;
}

async function firefoxInstallSource(): Promise<string> {
  return (await isFirefoxStoreInstall()) ? INSTALL_SOURCES.firefox : INSTALL_SOURCES.source;
}

function settledOrFallback(read: Promise<string>): Promise<string> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const fallback = new Promise<string>((resolve) => {
    timer = setTimeout(() => resolve(INSTALL_SOURCES.source), INSTALL_SOURCE_READ_TIMEOUT_MS);
  });
  return Promise.race([read, fallback]).finally(() => clearTimeout(timer));
}

/** GitHub answers a request line above roughly 8 KB with 414; the other fields and the heading stay under 1 KB. */
export const MAX_REPORT_DETAIL_URL_BYTES = 6000;

function encodedLength(text: string): number {
  return new URLSearchParams({ text }).toString().length - "text=".length;
}

/** A custom server can send a whole HTML error page as detail (100 KB happens), and percent-encoding
 *  grows a CJK character to nine bytes. */
function reportDetail(detail: string): string {
  if (encodedLength(detail) <= MAX_REPORT_DETAIL_URL_BYTES) return detail;
  // Encoded length grows with the head, so binary search finds the longest fit.
  let fits = 0;
  let over = detail.length;
  while (over - fits > 1) {
    const middle = Math.floor((fits + over) / 2);
    if (encodedLength(detail.slice(0, middle)) <= MAX_REPORT_DETAIL_URL_BYTES) fits = middle;
    else over = middle;
  }
  // Never cut a surrogate pair: its lone half would encode as U+FFFD. The shorter head still fits.
  const cut = /[\uD800-\uDBFF]/.test(detail.charAt(fits - 1)) ? fits - 1 : fits;
  const omitted = detail.length - cut;
  const marker = `[detail truncated: ${omitted} more characters; open Details in the extension for the full text]`;
  return `${detail.slice(0, cut)}\n${marker}`;
}

/** Keyed by the bug report form's field ids (.github/ISSUE_TEMPLATE/bug_report.yml); GitHub drops
 *  keys that match no field. */
function bugReportFields(listing: string): Record<string, string> {
  const fields: Record<string, string> = {
    version: browser.runtime.getManifest().version,
    listing,
  };
  const environment = browserEnvironment();
  if (environment) fields.environment = environment;
  // The failure being reported, not the selected provider: a Google preview can fail while Polly is selected.
  const reported = getLastReportedError();
  const providerId = reported?.providerId;
  if (providerId) fields.provider = PROVIDER_NAMES[providerId];
  // Labelled as what it is: the failure the user has in mind may have been an inline one (Save &
  // test, an import), which the background never saw.
  if (reported) {
    fields.logs = `${i18n.t("feedback.last_background_error")}\n${reportDetail(reported.error.detail)}`;
  }
  return fields;
}

function openIssue(template: string, fields: Record<string, string> = {}): void {
  const query = new URLSearchParams({ template, ...fields }).toString();
  void browser.tabs.create({ url: `${GITHUB_NEW_ISSUE_URL}?${query}` });
}

function openBugReport(source: string): void {
  openIssue("bug_report.yml", bugReportFields(source));
}

/** Firefox waits for the read started at first render: it may still name an Add-ons install. */
function useBugReport(): () => void {
  const [firefoxSource] = useState(() => (import.meta.env.FIREFOX ? firefoxInstallSource() : null));

  return () => {
    if (firefoxSource === null) {
      openBugReport(chromeInstallSource());
      return;
    }
    void settledOrFallback(firefoxSource).then(openBugReport);
  };
}

export function Feedback() {
  const storeReviewUrl = reviewUrl();
  const reportBug = useBugReport();

  return (
    <div className="flex flex-col gap-5">
      <div>
        <SectionTitle>{i18n.t("feedback.title")}</SectionTitle>
        <Card className="flex flex-col gap-3">
          <div className="flex flex-col gap-2 text-xs text-body">
            <p>{i18n.t("feedback.description_lead")}</p>
            <div className="flex flex-col gap-1">
              <p>{i18n.t("feedback.description_prefill")}</p>
              <ul className="list-disc pl-4">
                <li>{i18n.t("feedback.description_field_build")}</li>
                <li>{i18n.t("feedback.description_field_error")}</li>
              </ul>
            </div>
            <div>
              <p>{i18n.t("feedback.description_edit")}</p>
              <p>{i18n.t("feedback.description_keys")}</p>
            </div>
          </div>
          <Button className="w-full" onClick={reportBug}>
            <Bug size={14} />
            {i18n.t("feedback.report_bug")}
          </Button>
          <Button className="w-full" onClick={() => openIssue("feature_request.yml")}>
            <Lightbulb size={14} />
            {i18n.t("feedback.request_feature")}
          </Button>
          <p className="text-xxs text-muted">
            {/* Schemeless: caption prose, not a link. */}
            {i18n.t("feedback.opens_github", [GITHUB_ISSUES_URL.replace(/^https:\/\//, "")])}
          </p>
          {storeReviewUrl && (
            <>
              <Button
                className="w-full"
                onClick={() => void browser.tabs.create({ url: storeReviewUrl })}
              >
                <Star size={14} />
                {i18n.t("feedback.leave_review")}
              </Button>
              <p className="text-xxs text-muted">{i18n.t("feedback.opens_store")}</p>
            </>
          )}
        </Card>
      </div>
    </div>
  );
}
