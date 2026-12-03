# Store listing answers

Copy-paste answers for the store dashboards. Every claim below about the extension is taken from the built manifest, the code, or the website in this repository (the "How to update" table at the end says where). Notes on what a dashboard currently holds are maintainer observations from the last look at it: check them in the dashboard before acting.

Listings covered:

| Listing                                  | Store              | ID                                 | State                                                             |
| ---------------------------------------- | ------------------ | ---------------------------------- | ----------------------------------------------------------------- |
| Cloud Speech (formerly Polly for Chrome) | Chrome Web Store   | `kdcbeehimalgmeoeajnflggejlemclnn` | Published; its listing text was still Polly-era at the last check |
| Cloud Speech                             | addons.mozilla.org | gecko id `cloud-speech@vivswan`    | First submission is manual                                        |

## Do first

At the last check these fields still pointed at the Polly-era site or described Polly only. Check each in the dashboard and replace it on the Cloud Speech listing:

1. Store listing > Homepage URL -> `https://vivswan.github.io/cloud-speech/`
2. Store listing > Support URL -> `https://github.com/vivswan/cloud-speech/issues`
3. Privacy > Privacy policy URL -> `https://vivswan.github.io/cloud-speech/privacy/`
4. Store listing > Official URL -> re-check the dropdown; it must not name a polly-for-chrome site (see "Official URL" below)
5. Privacy > Single purpose -> replace the Polly-only text with the one in "Single purpose description"

## What the built manifest says

Source: `apps/extension/.output/chrome-mv3/manifest.json` after `bun run build:chrome` (Firefox: `bun run build:firefox`, `.output/firefox-mv3/manifest.json`).

| Field                                              | Chrome                                                                                                                                                                                | Firefox                                |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- |
| `name`                                             | Cloud Speech                                                                                                                                                                          | Cloud Speech                           |
| `description` (the store summary, 86 of 132 chars) | Turn highlighted text into high-quality natural speech using multiple cloud providers.                                                                                                | same                                   |
| `permissions`                                      | `contextMenus`, `downloads`, `storage`, `scripting`, `offscreen` (`activeTab` was dropped by PR #165 "fix: drop the redundant activeTab permission": `<all_urls>` already covered it) | same minus `offscreen`                 |
| `optional_permissions`                             | none                                                                                                                                                                                  | none                                   |
| `host_permissions`                                 | `<all_urls>`                                                                                                                                                                          | `<all_urls>`                           |
| `content_scripts[].matches`                        | `<all_urls>` (`content-scripts/content.js`)                                                                                                                                           | same                                   |
| `commands`                                         | `readAloudShortcut` Ctrl+Shift+S (Mac: Command+Shift+S); `downloadShortcut` Ctrl+Shift+E (Mac: Command+Shift+E)                                                                       | same                                   |
| `homepage_url`                                     | `https://vivswan.github.io/cloud-speech/`                                                                                                                                             | same                                   |
| `minimum_chrome_version` / `strict_min_version`    | 116                                                                                                                                                                                   | 140.0                                  |
| Firefox `data_collection_permissions.required`     | n/a                                                                                                                                                                                   | `websiteContent`, `authenticationInfo` |

Network traffic (grep of `fetch(` plus the AWS SDK in `src/providers/`; the one other `fetch(`, in `lib/text/i18n-runtime.ts`, reads the bundled locale files from the package through `runtime.getURL`, not from the network): the extension itself talks only to the providers the user gives credentials to. No analytics, no telemetry, no server of ours. A provider is contacted:

- on Save & test of its credentials:
  - a validation call (`lib/messaging/provider-validation.ts` runs the provider's `validateAndFetchVoices`; throttling and 5xx are retried and Polly's voice list is paginated, so it can be more than one request). For Amazon Polly, Azure, and Google that call IS the voice-list request. OpenAI gets a speech request for the word "Hi". An OpenAI-compatible server gets its voice-list request (unless the list is typed) and then the same "Hi" speech request
  - once the validation succeeds, a one-character voice check per voice family (`lib/settings/probe.ts`, started by Settings)
- while enabled and configured, on every voice-list refresh (`lib/settings/voices.ts` `fetchAllVoices`), except where the list needs no request: OpenAI's ships in the package (`providers/openai.ts` `STATIC_VOICES`), and an OpenAI-compatible server with a typed voice list is not asked (`providers/custom.ts`)
- for synthesis, only when its voice is selected (or previewed): the user's text goes to that provider alone

Pages that open in a new tab when the user clicks (every `browser.tabs.create` under `apps/extension/src`):

- The website: Help opens the homepage (`components/app/Sidebar.tsx`, `homepageUrl`) and each provider's "Where do I get this?" link opens its setup guide (`components/app/views/Settings.tsx`, `guideUrl`); `lib/text/guide.ts` only builds the URLs
- The GitHub repository (the Sidebar's GitHub button)
- A GitHub new-issue page (`components/app/views/Feedback.tsx`; PR #164 "fix: prefill the bug report's environment field from the Feedback view" added the `environment` field):
  - Report a bug puts what the extension knows in the URL under the bug form's field ids, so GitHub prefills them: `version` (extension version), `listing` (install source), `environment` (browser and its version, "Chrome 1xx..." or "Firefox 1xx"; left out when the user agent hides the version), `provider` (selected provider name; left out when no voice is selected)
  - Request a feature carries only the template name, no environment data
- The store review page of the listing the install came from (Feedback > Leave a review, `lib/text/listing.ts` `reviewUrl`; store installs only)
- `chrome://extensions/shortcuts` (Preferences > Edit shortcuts, `components/app/views/Preferences.tsx`)

| Provider          | Hosts contacted                                                                                                                                                                                     | Credentials asked for                                |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| Amazon Polly      | the AWS Polly endpoint of the entered region, resolved by the AWS SDK (`polly.<region>.amazonaws.com` in the standard partition; China, sovereign, and isolated partitions have their own suffixes) | Access Key ID, Secret Access Key, Region             |
| Azure Speech      | `<region>.tts.speech.microsoft.com` (`.azure.cn` / `.azure.us` for sovereign regions)                                                                                                               | Subscription Key, Region                             |
| Google Cloud TTS  | `texttospeech.googleapis.com`                                                                                                                                                                       | API Key                                              |
| OpenAI            | `api.openai.com`                                                                                                                                                                                    | API Key                                              |
| OpenAI-compatible | the Server URL the user types (`<base>/audio/speech`, `<base>/audio/voices`)                                                                                                                        | Server URL; API key, voice list, model list optional |

## 1. Chrome Web Store: Cloud Speech (`kdcbeehimalgmeoeajnflggejlemclnn`)

### Store listing tab

**Title**: taken from the manifest (`Cloud Speech`). Not editable.

**Summary**: taken from the manifest description (`extDescription` in `apps/extension/src/locales/en.yml`). Not editable in the dashboard.

**Description** (limit 16000; this text is about 4500 chars):

```text
Cloud Speech reads any highlighted text aloud with the cloud voice you choose. Bring your own API key for Amazon Polly, Azure Speech, Google Cloud Text-to-Speech, OpenAI, or any OpenAI-compatible server. The extension has no servers of its own: it talks only to the providers you give credentials to, your text goes only to the one whose voice you picked, and your keys are stored in your browser profile (synced through your browser account while Sync is on, the default), never sent to the extension's author.

HOW IT WORKS
1. Connect one or more providers in Settings with your own credentials. Save & test checks them.
2. Pick a voice in Preferences. Every voice from every connected provider is in one searchable picker, tagged by provider.
3. Highlight text on any page, then right-click > Read aloud, or press Ctrl+Shift+S (Command+Shift+S on Mac).

FEATURES
- Works with the four cloud providers above and with any OpenAI-compatible server, hosted or self-hosted
- One voice picker for all providers: search, filter by language, preview any voice before selecting it, star your favorites
- Read aloud from the context menu (normal, 1.5x, 2x speed), the keyboard shortcut, or the popup Sandbox
- Mini-player: play/pause, back and forward 15 seconds, live speed control
- Download any selection as an MP3 file: right-click > Download audio, or Ctrl+Shift+E (Command+Shift+E on Mac)
- Speed, pitch, volume gain, and speaking style, where the selected voice supports them
- Long selections are split into chunks automatically and stitched back together
- Interface in English, Hindi, Simplified Chinese, and Traditional Chinese
- Light, dark, or system theme
- Export and import your settings as a JSON file

YOUR KEYS, YOUR DATA
- Credentials are stored in your browser profile. While Sync is on (the default) the browser syncs them through your browser account; turn it off in Settings > Sync to keep them on this device only. They are never sent to the extension's author.
- Selected text is sent directly to the one provider whose voice you selected, with your own credentials.
- The other providers you gave credentials to are contacted only when you click Save & test (a short validation request and a voice check), when you preview one of their voices (a built-in sample sentence), and, while enabled, when their voice list is fetched (OpenAI's list is built in, and a voice list you type for an OpenAI-compatible server is used as is, so neither is asked). No other provider is contacted.
- The four named cloud providers are HTTPS-only; an OpenAI-compatible server URL you type yourself may be plain http, in which case your key and text travel unencrypted to that server.
- No analytics, no tracking, no servers of ours. The source code is public.
- Feedback > Report a bug opens GitHub's new-issue page in a new tab. Its fields travel in the page address, so GitHub receives them as the page opens, before anything is submitted. On the form you can change them and leave the optional ones out; submitting creates a public report.
- The prefilled fields: the extension version, the install source, browser information derived from the user-agent string, when it carries a version (such as "Chrome 1xx..."), and, if the popup recorded a failed request (such as a read, a preview, or a download), that error with credentials redacted and, when known, its provider.
- Feedback > Request a feature opens the feature form with nothing prefilled.
- Feedback > Leave a review opens this listing's review page on the store.
- Privacy policy: https://vivswan.github.io/cloud-speech/privacy/

PRICING
- The extension is free for individuals and for small organizations' internal use (Individual and Small Organization License, LICENSE.md in the repository). You pay your provider for what you use; most providers have a free tier.
- Comparison and tips: https://vivswan.github.io/cloud-speech/pricing/

SETUP GUIDES
- Amazon Polly: https://vivswan.github.io/cloud-speech/setup/polly/
- Azure Speech: https://vivswan.github.io/cloud-speech/setup/azure/
- Google Cloud TTS: https://vivswan.github.io/cloud-speech/setup/google/
- OpenAI: https://vivswan.github.io/cloud-speech/setup/openai/
- OpenAI-compatible services: https://vivswan.github.io/cloud-speech/setup/custom/
- Self-hosted or proxied models: https://vivswan.github.io/cloud-speech/setup/local/

SUPPORT
- Troubleshooting: https://vivswan.github.io/cloud-speech/troubleshooting/
- Bugs and feature requests: https://github.com/vivswan/cloud-speech/issues
- Source code: https://github.com/vivswan/cloud-speech

FORMERLY POLLY FOR CHROME
Cloud Speech is the same extension, renamed. Amazon Polly is still fully supported, and settings from Polly for Chrome were carried over by the update.
```

**Category**: Accessibility.

**Language**: English, with Hindi, Simplified Chinese, and Traditional Chinese descriptions under "Store translations" below. Paste each into its language in the dashboard's Store listing tab: the store compares the languages with one another and warns about inconsistencies, which its policies may treat as misleading metadata.

| Field        | Value                                                                                                                                                                                                                                                                   |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Homepage URL | `https://vivswan.github.io/cloud-speech/`                                                                                                                                                                                                                               |
| Support URL  | `https://github.com/vivswan/cloud-speech/issues`                                                                                                                                                                                                                        |
| Official URL | The dropdown lists only sites verified in Google Search Console for this developer account. Select `vivswan.github.io` if it is verified; otherwise leave it at None. Verifying needs a Search Console token on the site (an `apps/web` change, not a dashboard field). |

**Store icon (128 x 128)**: `apps/extension/.output/chrome-mv3/icons/128.png` (generated from `apps/extension/src/assets/icon.svg` by `@wxt-dev/auto-icons` on every build). Upload that 128 px PNG from the built package.

**Screenshots** (1280 x 800, JPEG; the store takes 3 to 5). No image file is committed to main: CI renders the sets from the built extension, one set per language the extension ships. Each set has two files per scene and one `crops.json`; the scenes and both file names are `SCREENSHOT_SCENES`, `storeFile`, and `fullFile` in `packages/store-screenshots/src/index.ts`.

| Set                   | Directory                             | Where it goes                                                                            |
| --------------------- | ------------------------------------- | ---------------------------------------------------------------------------------------- |
| English               | `en/`, and the same files at the root | The listing's Global screenshots (the ones every language without its own falls back to) |
| Hindi                 | `hi/`                                 | The dashboard's "Localized screenshots" field for Hindi                                  |
| Chinese (Simplified)  | `zh-CN/`                              | The same field for Chinese (Simplified)                                                  |
| Chinese (Traditional) | `zh-TW/`                              | The same field for Chinese (Traditional)                                                 |

The directory is the store's language code for the set (`storeLocale` in `packages/constants`, next to the extension's locale id and the website's URL prefix). In the dashboard, tick "Localized screenshots" for a language and upload that directory's `<scene>.jpg` files; the Global set is `en/`. Every set shows the same scenes, with the popup, the drawn context menu, and the sample article in that language.

| Variant                                       | Size        | File             | Shown                                            |
| --------------------------------------------- | ----------- | ---------------- | ------------------------------------------------ |
| Store upload, a focus crop of the composition | 1280 x 800  | `<scene>.jpg`    | The store listing; the walkthrough page's frames |
| Whole composition                             | 2560 x 1600 | `<scene>-2x.jpg` | The walkthrough page's lightbox                  |

`crops.json` records where each store crop sits in its composition (for checking a crop, and as the marker that a render finished: the renderer removes it first and writes it last):

| Field    | Meaning                                                                                     |
| -------- | ------------------------------------------------------------------------------------------- |
| `scene`  | The scene's name, `01-context-menu` and so on                                               |
| `store`  | The store file, `<scene>.jpg`                                                               |
| `full`   | The whole composition, `<scene>-2x.jpg`                                                     |
| `size`   | The `-2x` image's size, `{ width, height }` in its pixels                                   |
| `window` | The store crop's rectangle in the `-2x` image, `{ left, top, width, height }` in its pixels |

Get them from one of:

| Source                         | Where                                                                                                                                                     | Rendered from                           |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------- |
| The `store-screenshots` branch | `https://raw.githubusercontent.com/Vivswan/cloud-speech/store-screenshots/<locale>/<file>`, and the English set at `.../store-screenshots/<file>` as well | Latest green main                       |
| A green main commit            | The `store-screenshots-<sha>` artifact of that commit's CI run, holding the `<locale>/` directories                                                       | That commit                             |
| Your machine                   | `apps/extension/.output/store-screenshots/<locale>/` (gitignored)                                                                                         | Your working tree, with your OS's fonts |

- **The branch:** an orphan branch (one commit), replaced a minute or two after each green CI run of a push to main (`publish-screenshots.yml`); a copy of the newest artifact.
- **The artifact:** kept 90 days, uploaded by the `post-green.yml` job the run calls.
- **The pull-request check:** `checks.yml` renders every set on a pull request whose changed files reach the render (the extension source, the renderer, the workspace packages), uploads nothing, and fails the `all-green` gate when a set fails.
- **The local render:** `bun run screenshots:store` writes every language; `bun run screenshots:store -- --project=hi` one of them.
- **`bun run dev`:** renders the local sets first, when any is missing or older than the extension source, the workspace packages, or the renderer, and says which file made it stale. The website's dev server then serves them to the walkthrough pages, each language's page its own set, the English set at the root as well like the branch.
- **The production build:** serves the published branch.
- **A language with no published set yet:** its page shows the English set.
- **Frame and lightbox:** the frame shows the set's store crop and the lightbox its whole composition. Each image falls back to the English file on its own, when its own fails to load.

Upload scenes 1 to 5 as their `<scene>.jpg` files, as they are; the store takes five at most. The remaining scenes are rendered for the website's walkthrough pages (`apps/web/src/pages/walkthrough.astro` and its locale copies).

Take them from CI, not from a Mac:

- **Latin glyphs:** the popup bundles its Latin typeface, so they match everywhere.
- **Devanagari and Han glyphs:** come from the OS. Which faces the runner installs, and which one fontconfig picks for each language, is in `.github/actions/render-store-screenshots/action.yml` (its fonts step logs the picks); a Mac uses its own.
- **Shortcut labels:** follow the OS, `Ctrl` on the Linux runner and `Cmd` in a local render on macOS.

How they are made (`apps/extension/tests/e2e/store-screenshots.ts`, run through `apps/extension/playwright.screenshots.config.ts`):

- **The run:** the built extension runs in headless Chromium against the e2e fake speech server (`apps/extension/tests/e2e/fake-provider/`), so no provider keys are involved. The command builds `.output/chrome-mv3` first, every time, so the shots never come from a stale bundle.
- **One Playwright project per language,** named after the set's directory. The browser runs with that UI language (the popup follows it, its display language setting on its default), and the scenes find every control by the wording of the built locale file, so one scene list renders every set.
- **The sample text** (the article, the Sandbox passage, and the browser's own items in the drawn context menu) comes from `store-screenshots-copy.ts` in that language.
- **A label that overflows its scene** in one language fails that set, and a set fails whole: no scene is degraded to fit.
- **Three providers show as connected:** OpenAI-compatible points at the fake server, the OpenAI provider's requests to api.openai.com are routed to the same server, and Azure Speech (connected by scene 7) is answered from the script itself: a roster of three voices and silent audio.
- **Every label, voice name, and control is the real UI;** only the audio is fake. The OpenAI-compatible voice names (`Bella`, `Adam`, ...) are labels entered in the provider's voice-names field; the fake server accepts any name.

The popup:

- **One composition per scene,** rendered at device scale 2 (2560 x 1600): the popup keeps its real layout at the size `apps/extension/src/entrypoints/popup/index.html` pins on body, the store window's width by Chrome's popup height cap.
- **Pinned, not measured:** an action popup sizes itself to its content, so the renderer sizes every scene to the pinned size, after the view has filled in and again after a scene changes it, and fails a scene whose intrinsic width changes when a long unbreakable word is added, the sign that content still sizes the popup.
- **Overflow fails:** a scene whose content overflows its popup when it is captured fails.
- **The backdrop:** the popup is centered on a plain background with a drop shadow. That render is the `-2x.jpg` file.

The store crop, a focus crop of the same render:

- **A 640 x 400 window** of the composition, placed from the elements' bounding boxes and written pixel for pixel, so a 12 px popup label is 24 px tall in the file.
- **Nothing is scaled:** a focus that does not fit the window fails the scene, and so does a window that would leave the composition, instead of being moved back in.
- **Past the popup's top or bottom edge,** a window shows at least 12 px of the background there, so the edge and its corners read as the popup's.
- **Neither edge cuts through a line of text** anywhere across the window, the sidebar included: a window edge through a line of text fails the scene.
- **The popup is the window's width,** so every popup crop shows its whole width, the window flush with the popup's sides.

The files:

- **JPEG** at quality 92 with 4:4:4 chroma (no color fringing on text) through mozjpeg. Light theme unless noted.
- **The script exits non-zero** when a scene fails, the popup is not its pinned size or its content overflows its width when captured, a focus does not fit the store window or its window leaves the composition, or a written file is not an RGB JPEG of its set's size.
- **The names:** `SCREENSHOT_SCENES` in `packages/store-screenshots/src/index.ts` lists the scenes in file order; `storeFile` and `fullFile` there give each scene's store file and whole composition.

What each store crop shows, and how the script stages it:

1. **`01-context-menu`**

   **Store crop:** the highlighted paragraph with the context menu under its last line: `Read aloud`, `Read aloud at 1.5x`, `Read aloud at 2x`, `Download audio`, `Stop reading`. The composition adds the article's title and lede.

   **Staging:** headless Chromium cannot show a native context menu, so this scene is a drawn stand-in: an article page with a highlighted paragraph and a text-selection menu whose Cloud Speech submenu is open. The item titles come from the built locale file, and the icon from the build.

   The browser's own items (Copy, Print, Inspect, the search line) are Chrome's strings for that language on Linux, from the sample copy, with the quoted selection elided to the menu's width the way Chrome does.

2. **`02-preferences-voice-picker`**

   **Store crop:** the Voice field with Nova selected and the open picker: search box, provider chips on Favorites, the five starred rows with preview buttons and filled stars, the selected row highlighted. The window starts under the Voice language select and ends above the Keyboard shortcuts heading, the view scrolled so both edges miss the sidebar's labels.

   **Staging:** OpenAI and OpenAI-compatible connected; Nova selected; Nova, Bella, and Adam starred.

3. **`03-settings-providers`**

   **Store crop:** Settings from the popup's top corners down: the Providers heading, the Amazon Polly, Azure Speech, and Google Cloud TTS rows, and the expanded OpenAI card (Connected with its voice count, API key field, Enabled switch, `Save & test`), the window ending in the gap under the card. The composition shows the whole accordion.

   **Staging:** the view is scrolled the few pixels that put the gap under the card at the window's bottom edge.

4. **`04-sandbox-player`**

   **Store crop:** the bottom of the Sandbox during a read, the sidebar's lower items beside it: the last lines of the text box (cut between two lines, never through one), the character count, `Text is sent to OpenAI`, and the player (pause, timeline, back 15 / forward 15, speed, download) down to the card's bottom corners.

   **Staging:** the article text is pasted into the Sandbox; the read plays the fake server's silent audio and is captured 6 s in.

5. **`05-preferences-dark`**

   **Store crop:** screenshot 2 in the dark theme.

   **Staging:** Preferences > Appearance > Theme: Dark, and back to System afterwards.

6. **`06-sandbox-reading-page`**

   **Store crop:** the top of the Sandbox opened during a read of a page selection: the popup's top corners, the Sandbox title, the `Use selection` banner quoting the page's highlighted text, and the first lines of the article in the text box, cut between two lines.

   **Staging:** an article page holds the selection (the highlighted paragraph of screenshot 1); the read starts from it the way the context menu starts one, then the popup is reloaded so it mounts mid-read, and the article text goes back into the box.

7. **`07-preferences-prosody`**

   **Store crop:** the whole Voice & prosody card with the sidebar beside it: Voice language on All, the Voice field with Jenny (American English, Azure Speech), the preview tip, the Speed, Pitch, and Volume gain sliders, and the Speaking style select.

   The window ends in the gap above the Audio format heading and starts in the gap under the card's scrolled-out heading, or, where the card is too tall for that (its text is taller in some languages), above the popup's top corners.

   **Staging:** Azure Speech connected against the in-script stub; the language filter set to All and Jenny selected, the one voice here with pitch, volume, and styles.

8. **`08-settings-sync`**

   **Store crop:** the bottom of Settings: the Sync card with its switch on and the `Saved to your browser account` hint, the Backup card (`Export`, `Import`), the Display language card, down to the card's bottom corners.

   **Staging:** Settings scrolled to its end. The window starts in the gap above the Sync heading, where it reaches 12 px past the card's bottom edge, or, where the three cards are shorter than that leaves room for (their text is shorter in some languages), at the gap's start, with more backdrop under the card.

9. **`09-settings-save-test-error`**

   **Store crop:** the OpenAI card expanded after a failed `Save & test`: the key field, the verdict (`Key rejected`, `Re-copy the key and try again.`, the `Open the OpenAI setup guide` link, and a collapsed `Details` holding the HTTP 401 and OpenAI's own wording), the row's `Not connected` chip, and the Not connected Google Cloud TTS row above it, down to the card's bottom corners.

   The window starts in the gap above the Google Cloud TTS row.

   **Staging:** runs first, before any provider is connected; a request carrying the scene's revoked key is answered with 401 and OpenAI's rejected-key error envelope instead of reaching the fake server.

10. **`10-preferences-shortcuts`**

    **Store crop:** the end of Preferences: the Audio format card (Download, Read aloud), the Appearance card (Theme), and the Keyboard shortcuts card (the two bindings, `Edit shortcuts`), down to the popup's bottom corners.

    **Staging:** Preferences scrolled to its end; the window starts in the gap above the Audio format heading.

**Promo tiles** (optional): small 440 x 280, marquee 1400 x 560. Use the current 128 px icon plus the summary line.

### Store translations

The description above in the three other languages the package ships. The store holds one description per language and compares them with one another, so all four carry the same sections, bullets, and links, and a change to the English block changes the three below in the same PR. Quoted UI labels are the extension's own strings for that language (`apps/extension/src/locales/<locale>.yml`).

**Hindi** (`hi`):

```text
Cloud Speech किसी भी चयनित (हाइलाइट किए गए) टेक्स्ट को आपकी चुनी हुई क्लाउड आवाज़ में पढ़कर सुनाता है। Amazon Polly, Azure Speech, Google Cloud Text-to-Speech, OpenAI या किसी भी OpenAI-संगत सर्वर के लिए अपनी API कुंजी लाएँ। एक्सटेंशन का अपना कोई सर्वर नहीं है: यह केवल उन्हीं प्रदाताओं से बात करता है जिनके क्रेडेंशियल आपने दिए हैं, आपका टेक्स्ट केवल उसी प्रदाता को जाता है जिसकी आवाज़ आपने चुनी है, और आपकी कुंजियाँ आपके ब्राउज़र प्रोफ़ाइल में संग्रहीत रहती हैं (सिंक चालू रहने पर, जो डिफ़ॉल्ट है, आपके ब्राउज़र खाते के ज़रिए सिंक होती हैं); वे एक्सटेंशन के लेखक को कभी नहीं भेजी जातीं।

यह कैसे काम करता है
1. सेटिंग्स में अपने क्रेडेंशियल से एक या अधिक प्रदाता जोड़ें। "सहेजें और जाँचें" उन्हें जाँचता है।
2. प्राथमिकताएँ में एक आवाज़ चुनें। सभी जुड़े प्रदाताओं की हर आवाज़ एक ही खोजने योग्य चयनकर्ता में है, प्रदाता के टैग के साथ।
3. किसी भी पेज पर टेक्स्ट चुनें, फिर राइट-क्लिक > "पढ़कर सुनाएँ", या Ctrl+Shift+S दबाएँ (Mac पर Command+Shift+S)।

विशेषताएँ
- ऊपर बताए चारों क्लाउड प्रदाताओं और किसी भी OpenAI-संगत सर्वर के साथ काम करता है, होस्टेड हो या स्व-होस्टेड
- सभी प्रदाताओं के लिए एक ही आवाज़ चयनकर्ता: खोजें, भाषा के अनुसार फ़िल्टर करें, चुनने से पहले किसी भी आवाज़ का पूर्वावलोकन सुनें, अपनी पसंदीदा आवाज़ों को स्टार करें
- संदर्भ मेनू (सामान्य, 1.5x, 2x गति), कीबोर्ड शॉर्टकट या पॉपअप के सैंडबॉक्स से पढ़कर सुनाएँ
- मिनी-प्लेयर: चलाएँ/रोकें, 15 सेकंड पीछे और आगे, लाइव गति नियंत्रण
- किसी भी चयन को MP3 फ़ाइल के रूप में डाउनलोड करें: राइट-क्लिक > "ऑडियो डाउनलोड करें", या Ctrl+Shift+E (Mac पर Command+Shift+E)
- गति, पिच, वॉल्यूम गेन और बोलने की शैली, जहाँ चुनी हुई आवाज़ इनका समर्थन करती है
- लंबे चयन अपने आप टुकड़ों में बाँटे जाते हैं और फिर जोड़ दिए जाते हैं
- इंटरफ़ेस अंग्रेज़ी, हिंदी, सरलीकृत चीनी और पारंपरिक चीनी में
- हल्की, गहरी या सिस्टम थीम
- अपनी सेटिंग्स को JSON फ़ाइल के रूप में निर्यात और आयात करें

आपकी कुंजियाँ, आपका डेटा
- क्रेडेंशियल आपके ब्राउज़र प्रोफ़ाइल में संग्रहीत रहते हैं। सिंक चालू रहने पर (डिफ़ॉल्ट) ब्राउज़र उन्हें आपके ब्राउज़र खाते के ज़रिए सिंक करता है; उन्हें केवल इसी डिवाइस पर रखने के लिए सेटिंग्स > सिंक में इसे बंद करें। वे एक्सटेंशन के लेखक को कभी नहीं भेजे जाते।
- चयनित टेक्स्ट सीधे केवल उसी प्रदाता को भेजा जाता है जिसकी आवाज़ आपने चुनी है, आपके अपने क्रेडेंशियल के साथ।
- जिन अन्य प्रदाताओं के क्रेडेंशियल आपने दिए हैं, उनसे संपर्क केवल तब होता है जब आप "सहेजें और जाँचें" पर क्लिक करते हैं (एक छोटा सत्यापन अनुरोध और एक आवाज़ जाँच), जब आप उनकी किसी आवाज़ का पूर्वावलोकन सुनते हैं (एक अंतर्निहित नमूना वाक्य), और, सक्षम रहते हुए, जब उनकी आवाज़ सूची लाई जाती है (OpenAI की सूची अंतर्निहित है, और OpenAI-संगत सर्वर के लिए आपकी टाइप की हुई आवाज़ सूची जस की तस उपयोग होती है, इसलिए इन दोनों से नहीं पूछा जाता)। किसी अन्य प्रदाता से संपर्क नहीं किया जाता।
- चारों नामित क्लाउड प्रदाता केवल HTTPS पर काम करते हैं; आपके द्वारा स्वयं टाइप किया गया OpenAI-संगत सर्वर URL सादा http हो सकता है, ऐसे में आपकी कुंजी और टेक्स्ट उस सर्वर तक बिना एन्क्रिप्शन के जाते हैं।
- कोई एनालिटिक्स नहीं, कोई ट्रैकिंग नहीं, हमारा कोई सर्वर नहीं। स्रोत कोड सार्वजनिक है।
- प्रतिक्रिया > "बग रिपोर्ट करें" एक नए टैब में GitHub का नया-इश्यू पेज खोलता है। उसके फ़ील्ड पेज के पते में जाते हैं, इसलिए पेज खुलते ही, कुछ भी सबमिट करने से पहले, GitHub उन्हें पा लेता है। फ़ॉर्म में आप उन्हें बदल सकते हैं और वैकल्पिक फ़ील्ड छोड़ सकते हैं; सबमिट करने पर सार्वजनिक रिपोर्ट बनती है।
- पहले से भरे फ़ील्ड: एक्सटेंशन का संस्करण, इंस्टॉल स्रोत, यूज़र-एजेंट स्ट्रिंग से निकाली गई ब्राउज़र जानकारी, जब उसमें संस्करण हो (जैसे "Chrome 1xx..."), और यदि पॉपअप ने कोई विफल अनुरोध दर्ज किया था (जैसे कोई पढ़ना, पूर्वावलोकन या डाउनलोड) तो वह त्रुटि, जिसमें से क्रेडेंशियल हटा दिए गए हों, और जब ज्ञात हो, उसका प्रदाता।
- प्रतिक्रिया > "सुविधा / प्रदाता का अनुरोध करें" सुविधा फ़ॉर्म खोलता है, जिसमें कुछ भी पहले से भरा नहीं होता।
- प्रतिक्रिया > "समीक्षा लिखें" स्टोर पर इस लिस्टिंग का समीक्षा पेज खोलता है।
- गोपनीयता नीति: https://vivswan.github.io/cloud-speech/privacy/

मूल्य
- यह एक्सटेंशन व्यक्तियों के लिए और छोटे संगठनों के आंतरिक उपयोग के लिए निःशुल्क है (Individual and Small Organization License, रिपॉज़िटरी में LICENSE.md)। आप जितना उपयोग करते हैं उसका भुगतान अपने प्रदाता को करते हैं; अधिकांश प्रदाताओं के पास निःशुल्क स्तर है।
- तुलना और सुझाव: https://vivswan.github.io/cloud-speech/pricing/

सेटअप गाइड
- Amazon Polly: https://vivswan.github.io/cloud-speech/setup/polly/
- Azure Speech: https://vivswan.github.io/cloud-speech/setup/azure/
- Google Cloud TTS: https://vivswan.github.io/cloud-speech/setup/google/
- OpenAI: https://vivswan.github.io/cloud-speech/setup/openai/
- OpenAI-संगत सेवाएँ: https://vivswan.github.io/cloud-speech/setup/custom/
- स्व-होस्टेड या प्रॉक्सी किए गए मॉडल: https://vivswan.github.io/cloud-speech/setup/local/

सहायता
- समस्या निवारण: https://vivswan.github.io/cloud-speech/troubleshooting/
- बग और सुविधा अनुरोध: https://github.com/vivswan/cloud-speech/issues
- स्रोत कोड: https://github.com/vivswan/cloud-speech

पहले POLLY FOR CHROME
Cloud Speech वही एक्सटेंशन है, नए नाम के साथ। Amazon Polly अब भी पूरी तरह समर्थित है, और Polly for Chrome की सेटिंग्स अपडेट के साथ स्थानांतरित कर दी गईं।
```

**Simplified Chinese** (`zh_CN`):

```text
Cloud Speech 会用你选择的云端语音朗读任何选中的文字。自带你自己的 API 密钥, 可用于 Amazon Polly, Azure Speech, Google Cloud Text-to-Speech, OpenAI, 或任何兼容 OpenAI 的服务器。扩展没有自己的服务器: 它只与你提供了凭据的服务商通信, 你的文字只会发送给你所选语音所属的那一家, 你的密钥保存在浏览器配置文件中 (同步开启时, 即默认设置, 会通过你的浏览器账号同步), 绝不会发送给扩展作者。

工作方式
1. 在"设置"中用你自己的凭据连接一个或多个服务商。"保存并测试"会检查它们。
2. 在"偏好设置"中选择一个语音。所有已连接服务商的全部语音都在同一个可搜索的选择器中, 并标注所属服务商。
3. 在任意页面选中文字, 然后右键 > "朗读", 或按 Ctrl+Shift+S (Mac 上为 Command+Shift+S)。

功能
- 支持上述四家云服务商, 以及任何兼容 OpenAI 的服务器, 无论托管还是自托管
- 一个选择器涵盖所有服务商的语音: 搜索, 按语言筛选, 选择前试听任意语音, 收藏喜欢的语音
- 从右键菜单 (常速, 1.5x, 2x), 键盘快捷键, 或弹出窗口中的沙盒朗读
- 迷你播放器: 播放/暂停, 后退和前进 15 秒, 实时调节语速
- 将任意选中内容下载为 MP3 文件: 右键 > "下载音频", 或 Ctrl+Shift+E (Mac 上为 Command+Shift+E)
- 语速, 音高, 音量增益和说话风格 (所选语音支持时)
- 较长的选中内容会自动分段并重新拼接
- 界面支持英语, 印地语, 简体中文和繁体中文
- 浅色, 深色或跟随系统主题
- 将你的设置导出和导入为 JSON 文件

你的密钥, 你的数据
- 凭据保存在你的浏览器配置文件中。同步开启时 (默认), 浏览器会通过你的浏览器账号同步它们; 在"设置" > "同步"中关闭即可只保留在本设备上。它们绝不会发送给扩展作者。
- 选中的文字会使用你自己的凭据, 直接发送给你所选语音所属的那一家服务商。
- 你提供了凭据的其他服务商, 只会在以下情况被联系: 你点击"保存并测试"时 (一次简短的验证请求和一次语音检查), 你试听它们的某个语音时 (一句内置示例), 以及在启用期间获取其语音列表时 (OpenAI 的列表是内置的, 你为兼容 OpenAI 的服务器输入的语音列表会按原样使用, 因此这两者都不会被询问)。不会联系任何其他服务商。
- 四家具名云服务商仅使用 HTTPS; 你自己输入的兼容 OpenAI 的服务器 URL 可能是纯 http, 这种情况下你的密钥和文字会以未加密方式传到该服务器。
- 没有分析, 没有跟踪, 没有我们自己的服务器。源代码公开。
- "反馈" > "报告问题"会在新标签页打开 GitHub 的新建 issue 页面。它的字段随页面地址传送, 因此页面一打开, 在提交任何内容之前, GitHub 就已收到它们。在表单中你可以修改它们, 并省去可选字段; 提交后才会创建公开的报告。
- 预填的字段: 扩展版本, 安装来源, 从用户代理字符串得出的浏览器信息 (含版本时, 如 "Chrome 1xx..."), 以及如果弹出窗口记录过失败的请求 (例如朗读, 试听或下载), 该错误 (已去除凭据) 及其服务商 (已知时)。
- "反馈" > "请求功能 / 服务商"会打开功能表单, 不预填任何内容。
- "反馈" > "留下评价"会打开本商店页面的评价页。
- 隐私政策: https://vivswan.github.io/cloud-speech/privacy/

价格
- 本扩展对个人以及小型组织的内部使用免费 (Individual and Small Organization License, 见仓库中的 LICENSE.md)。你按用量向服务商付费; 大多数服务商提供免费额度。
- 对比与建议: https://vivswan.github.io/cloud-speech/pricing/

设置指南
- Amazon Polly: https://vivswan.github.io/cloud-speech/setup/polly/
- Azure Speech: https://vivswan.github.io/cloud-speech/setup/azure/
- Google Cloud TTS: https://vivswan.github.io/cloud-speech/setup/google/
- OpenAI: https://vivswan.github.io/cloud-speech/setup/openai/
- 兼容 OpenAI 的服务: https://vivswan.github.io/cloud-speech/setup/custom/
- 自托管或经代理的模型: https://vivswan.github.io/cloud-speech/setup/local/

支持
- 故障排除: https://vivswan.github.io/cloud-speech/troubleshooting/
- 问题与功能请求: https://github.com/vivswan/cloud-speech/issues
- 源代码: https://github.com/vivswan/cloud-speech

前身为 POLLY FOR CHROME
Cloud Speech 就是同一个扩展, 只是改了名字。Amazon Polly 仍然完全支持, Polly for Chrome 的设置已在更新时自动迁移。
```

**Traditional Chinese** (`zh_TW`):

```text
Cloud Speech 會用你選擇的雲端語音朗讀任何選取的文字。自備你自己的 API 金鑰, 可用於 Amazon Polly, Azure Speech, Google Cloud Text-to-Speech, OpenAI, 或任何相容 OpenAI 的伺服器。擴充功能沒有自己的伺服器: 它只與你提供了憑證的服務商通訊, 你的文字只會傳送給你所選語音所屬的那一家, 你的金鑰儲存在瀏覽器設定檔中 (同步開啟時, 即預設設定, 會透過你的瀏覽器帳號同步), 絕不會傳送給擴充功能作者。

運作方式
1. 在"設定"中用你自己的憑證連接一個或多個服務商。"儲存並測試"會檢查它們。
2. 在"偏好設定"中選擇一個語音。所有已連接服務商的全部語音都在同一個可搜尋的選擇器中, 並標注所屬服務商。
3. 在任意頁面選取文字, 然後按右鍵 > "朗讀", 或按 Ctrl+Shift+S (Mac 上為 Command+Shift+S)。

功能
- 支援上述四家雲端服務商, 以及任何相容 OpenAI 的伺服器, 無論託管還是自架
- 一個選擇器涵蓋所有服務商的語音: 搜尋, 依語言篩選, 選擇前試聽任意語音, 收藏喜愛的語音
- 從右鍵選單 (常速, 1.5x, 2x), 鍵盤快速鍵, 或彈出視窗中的沙盒朗讀
- 迷你播放器: 播放/暫停, 後退和前進 15 秒, 即時調整語速
- 將任意選取內容下載為 MP3 檔案: 右鍵 > "下載音訊", 或 Ctrl+Shift+E (Mac 上為 Command+Shift+E)
- 語速, 音高, 音量增益和說話風格 (所選語音支援時)
- 較長的選取內容會自動分段並重新拼接
- 介面支援英文, 印地文, 簡體中文和繁體中文
- 淺色, 深色或跟隨系統主題
- 將你的設定匯出和匯入為 JSON 檔案

你的金鑰, 你的資料
- 憑證儲存在你的瀏覽器設定檔中。同步開啟時 (預設), 瀏覽器會透過你的瀏覽器帳號同步它們; 在"設定" > "同步"中關閉即可只保留在本裝置上。它們絕不會傳送給擴充功能作者。
- 選取的文字會使用你自己的憑證, 直接傳送給你所選語音所屬的那一家服務商。
- 你提供了憑證的其他服務商, 只會在以下情況被聯絡: 你點選"儲存並測試"時 (一次簡短的驗證請求和一次語音檢查), 你試聽它們的某個語音時 (一句內建範例), 以及在啟用期間取得其語音清單時 (OpenAI 的清單是內建的, 你為相容 OpenAI 的伺服器輸入的語音清單會按原樣使用, 因此這兩者都不會被詢問)。不會聯絡任何其他服務商。
- 四家具名雲端服務商僅使用 HTTPS; 你自己輸入的相容 OpenAI 的伺服器 URL 可能是純 http, 這種情況下你的金鑰和文字會以未加密方式傳到該伺服器。
- 沒有分析, 沒有追蹤, 沒有我們自己的伺服器。原始碼公開。
- "意見回饋" > "回報問題"會在新分頁開啟 GitHub 的建立 issue 頁面。它的欄位隨頁面網址傳送, 因此頁面一開啟, 在送出任何內容之前, GitHub 就已收到它們。在表單中你可以修改它們, 並省去選填欄位; 送出後才會建立公開的回報。
- 預先填入的欄位: 擴充功能版本, 安裝來源, 從使用者代理字串得出的瀏覽器資訊 (含版本時, 如 "Chrome 1xx..."), 以及如果彈出視窗記錄過失敗的請求 (例如朗讀, 試聽或下載), 該錯誤 (已去除憑證) 及其服務商 (已知時)。
- "意見回饋" > "請求功能 / 服務商"會開啟功能表單, 不預填任何內容。
- "意見回饋" > "留下評價"會開啟本商店頁面的評價頁。
- 隱私權政策: https://vivswan.github.io/cloud-speech/privacy/

價格
- 本擴充功能對個人以及小型組織的內部使用免費 (Individual and Small Organization License, 見儲存庫中的 LICENSE.md)。你依用量向服務商付費; 大多數服務商提供免費額度。
- 比較與建議: https://vivswan.github.io/cloud-speech/pricing/

設定指南
- Amazon Polly: https://vivswan.github.io/cloud-speech/setup/polly/
- Azure Speech: https://vivswan.github.io/cloud-speech/setup/azure/
- Google Cloud TTS: https://vivswan.github.io/cloud-speech/setup/google/
- OpenAI: https://vivswan.github.io/cloud-speech/setup/openai/
- 相容 OpenAI 的服務: https://vivswan.github.io/cloud-speech/setup/custom/
- 自架或經代理的模型: https://vivswan.github.io/cloud-speech/setup/local/

支援
- 疑難排解: https://vivswan.github.io/cloud-speech/troubleshooting/
- 問題與功能請求: https://github.com/vivswan/cloud-speech/issues
- 原始碼: https://github.com/vivswan/cloud-speech

前身為 POLLY FOR CHROME
Cloud Speech 就是同一個擴充功能, 只是改了名字。Amazon Polly 仍然完全支援, Polly for Chrome 的設定已在更新時自動移轉。
```

### Privacy tab

**Single purpose description** (limit 1000; this text is about 650 chars):

```text
Cloud Speech has one purpose: turn text the user highlights on a web page (or types in the popup) into speech with a cloud text-to-speech provider the user has connected with their own credentials (Amazon Polly, Azure Speech, Google Cloud Text-to-Speech, OpenAI, or an OpenAI-compatible server), then play that audio in the browser or save it as an audio file. Everything in the extension serves that: the context menu items and keyboard shortcuts start or stop a reading or save its audio as a file, the popup holds the voice picker and playback controls, and Settings stores the provider credentials the synthesis requests are authenticated with.
```

**Permission justifications** (limit 1000 each). One entry per permission in the package the dashboard currently holds. The dashboard refuses to save the Privacy tab while any declared permission lacks a justification, so a permission only the OLD package declares still needs text until the new package is uploaded; delete it afterwards.

`activeTab` (declared by every 1.x package, 1.0.8 and older; the 2.x package drops it, so delete this entry once 2.x is uploaded). This block describes the 1.x code, while every other block in this section describes the 2.x package, so the two differ on purpose: in 2.x the Sandbox also reads the page selection through `scripting`, in 1.x it did not:

```text
Reads the text the user has highlighted on the current tab when they press the read-aloud or download keyboard shortcut. In response to that key press the extension runs one packaged function on the active tab through chrome.scripting.executeScript; it returns the selected text (the selection inside a focused text field, otherwise the page selection) and nothing else. No code is fetched from a server, and pages are never read in the background or on other tabs. Context-menu reads use the selection text Chrome passes with the menu click and need no injection; the popup Sandbox reads the text typed into it. The next version drops this permission because the host permission already covers the same read.
```

`contextMenus`:

```text
Adds the right-click items "Read aloud", "Read aloud at 1.5x", "Read aloud at 2x", and "Download audio" on selected text, and "Stop reading" on every context. They are the main way to start reading the highlighted text; the menu titles follow the extension's display language.
```

`downloads`:

```text
Saves synthesized speech as a file (tts-download.mp3) when the user picks "Download audio" in the context menu, presses the download shortcut (Ctrl+Shift+E), or clicks Download in the popup Sandbox for the text typed there. Also saves the optional settings export (cloud-speech-settings-<date>.json) from Settings > Backup. Every file is built locally from data the user explicitly asked to save; nothing is downloaded on its own.
```

`storage`:

```text
Keeps the user's settings as one object: provider credentials, selected voice, favorites, speed, pitch, volume gain, theme, display language. While the Sync toggle is on (the default) it lives in chrome.storage.sync, which the browser syncs through the user's browser account; when off, in chrome.storage.local. The toggle itself is always local. Session storage holds the cached voice lists, the playback state (position, rate, text digest), and the voice being previewed. Local storage also holds the voice-check results and the backup kept before a settings import. The extension's own IndexedDB caches the last synthesized audio, keyed by text, voice settings, and a credential hash; the popup mirrors the theme in localStorage. Nothing in it goes to the extension's author.
```

`scripting`:

```text
Runs chrome.scripting.executeScript with a single inline function, window.getSelection().toString(), in the active tab to read the highlighted text when a keyboard shortcut fires or the popup Sandbox opens. Nothing else is injected this way, and no code is fetched from anywhere: the function is part of the packaged extension.
```

`offscreen`:

```text
Manifest V3 service workers cannot play audio. The extension creates one offscreen document (reason AUDIO_PLAYBACK) that owns the audio element for readings and voice previews; the popup's mini-player controls it through extension messages. It is created on demand and does nothing else.
```

Host permission `<all_urls>` (also the content script's match pattern):

```text
Two uses. (1) A small content script shows an error toast on the current page when a reading fails (invalid key, provider error, no voice selected). The user's selection can be on any site, so the script must be able to run on any URL. It only listens for messages from the extension's own background and draws the toast inside a shadow DOM; it reads nothing from the page and sends nothing anywhere. (2) The OpenAI-compatible provider sends synthesis requests to a server URL the user types in (for example a LiteLLM proxy or a LocalAI instance on localhost), so the hosts cannot be listed in advance. The four named providers use fixed HTTPS endpoints derived from the region the user enters: the AWS Polly endpoint for that region (polly.<region>.amazonaws.com, or the suffix of a China, sovereign, or isolated AWS partition), <region>.tts.speech.microsoft.com (or .azure.cn / .azure.us), texttospeech.googleapis.com, and api.openai.com.
```

**Remote code**: No. Reason (paste if a text box appears):

```text
All JavaScript ships inside the package. The only network requests the extension makes go to the text-to-speech providers the user gave credentials to (audio bytes and voice-list JSON, never executed as code); its locale files are read from the package itself, not from the network. Help and Feedback buttons open web pages in new tabs; no code is loaded from them.
```

**Data usage** (tick exactly these two):

| Checkbox                            | Tick | Why                                                                                                                                                                                           |
| ----------------------------------- | ---- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Personally identifiable information | no   | Nothing of the kind is collected                                                                                                                                                              |
| Health information                  | no   |                                                                                                                                                                                               |
| Financial and payment information   | no   |                                                                                                                                                                                               |
| Authentication information          | yes  | The user's own provider API keys / access keys are stored in the browser profile (synced through the browser account while Sync is on) and sent to that provider to authenticate each request |
| Personal communications             | no   |                                                                                                                                                                                               |
| Location                            | no   | The "Region" fields are cloud data-center regions the user picks, not the user's location                                                                                                     |
| Web history                         | no   |                                                                                                                                                                                               |
| User activity                       | no   | No analytics or telemetry of any kind                                                                                                                                                         |
| Website content                     | yes  | The text the user highlights is sent to the provider the user selected, to be synthesized                                                                                                     |

**Certifications**: tick all three (no sale or transfer to third parties outside the approved use cases; no use unrelated to the single purpose; no use for creditworthiness or lending).

All three are true. User data leaves the extension by these routes, each set up by the user:

- Every provider the user gives credentials to receives them: on Save & test (validation request and voice check), on a preview of one of its voices (built-in sample sentence), and, while enabled, whenever its voice list is fetched from it (not OpenAI, whose list is built in, nor an OpenAI-compatible server with a typed voice list). The one whose voice is selected also receives the selected text, for synthesis.
- The browser's own sync carries the settings object (credentials included) through the user's browser account while Sync is on (the default); the extension writes to chrome.storage.sync and the browser does the rest.
- GitHub receives the bug form's version, listing, environment, and provider values (extension version, install source, browser and its version, selected provider name; each only when the extension knows it) in the URL of the new-issue page Feedback > Report a bug opens (`Feedback.tsx` `bugReportFields`); Request a feature sends only the template name. The form is editable before submitting.
- Files the user saves go to the user's own disk: audio downloads, and the settings export, which includes the credentials.

**Privacy policy URL**: `https://vivswan.github.io/cloud-speech/privacy/`

The page (`apps/web/src/pages/privacy.astro`) names all five providers and says an OpenAI-compatible server URL may be plain `http://` (PR #163 "fix(web): make the privacy policy match the five providers and self-hosted http servers").

### Distribution and Visibility tabs

Check that they read Public, all regions, free (what they showed at the last check); nothing in this repository sets them.

### Pipeline

The "Publish to the Chrome Web Store" step of `.github/workflows/update-release.yml` sends each release's Chrome zip through `wxt submit` to Chrome Web Store API v2 (v1.1 support ended on 2026-10-15), authenticated as a service account, once the four secrets below exist.

1. Google Cloud console (`https://console.cloud.google.com/`): create or pick a project, enable the "Chrome Web Store API", then under IAM & Admin > Service Accounts create a service account with no roles and download a JSON key for it (`https://developer.chrome.com/docs/webstore/service-accounts`).
2. Developer Dashboard (`https://chrome.google.com/webstore/devconsole/`): under Account, add the service account's email; a publisher takes one service account. The publisher ID is under Publisher > Settings.
3. Add the repository secrets `CWS_PUBLISHER_ID`, `CWS_SERVICE_ACCOUNT_CLIENT_EMAIL` (the key file's `client_email`), `CWS_SERVICE_ACCOUNT_PRIVATE_KEY` (its `private_key`, stored with real newlines, which `jq -r .private_key key.json` prints), and `CWS_EXTENSION_ID` (the listing ID in this section's heading, `CHROME_LISTING_ID` in `packages/constants/src/index.ts`). With none of them set the step skips with a notice and the zip is only attached to the GitHub release; with some set and some empty it fails rather than skip.
4. A failure naming an upload state of `IN_PROGRESS` means Chrome was still processing the zip: publish-browser-extension 6.x stops there instead of polling `fetchStatus`. Re-run the failed job: it uploads the zip again and, when that upload completes at once, submits it for review.

## 2. addons.mozilla.org: Cloud Speech

Package: `apps/extension/.output/cloud-speech-<version>-firefox.zip`, built by `bun run build:firefox` together with the sources zip AMO asks for (`cloud-speech-<version>-firefox-sources.zip`).

| Field                  | Value                                                                                                                                                                                                                                                                                                                                                                |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Name                   | Cloud Speech (from the manifest)                                                                                                                                                                                                                                                                                                                                     |
| Add-on URL slug        | your choice, e.g. `cloud-speech`; copy it into `FIREFOX_ADDON_SLUG` afterwards (see "Pipeline")                                                                                                                                                                                                                                                                      |
| Summary                | see below. AMO's current form caps name and summary at 70 characters combined (`mozilla/addons-server`, `src/olympia/devhub/forms.py`: `CombinedNameSummaryCleanMixin.MAX_LENGTH = 70`, used by `DescribeFormContentOptimization`), so with the 12-character name the summary gets at most 58                                                                        |
| Description            | the section 1 description with two edits: drop the FORMERLY POLLY FOR CHROME paragraph, and drop the "Feedback > Leave a review" sentence until `FIREFOX_ADDON_SLUG` is set (the button is hidden on Firefox until then). The rest holds on Firefox as written: the shortcuts are the same, and the YOUR KEYS line says "browser account", which covers Firefox Sync |
| Firefox for Android    | tick the compatibility box; the manifest declares the 142.0 floor. Entry points and the extra description paragraph: see "Firefox for Android" below                                                                                                                                                                                                                 |
| Categories             | AMO has no Accessibility category. Pick `Language Support` (primary) and `Other`                                                                                                                                                                                                                                                                                     |
| Homepage               | `https://vivswan.github.io/cloud-speech/`                                                                                                                                                                                                                                                                                                                            |
| Support website        | `https://github.com/vivswan/cloud-speech/issues`                                                                                                                                                                                                                                                                                                                     |
| Support email          | leave empty (issues are the support channel)                                                                                                                                                                                                                                                                                                                         |
| Privacy policy         | AMO wants the text, not a URL: paste the text of `https://vivswan.github.io/cloud-speech/privacy/` (source `apps/web/src/pages/privacy.astro`) and put the URL on its first line                                                                                                                                                                                     |
| License                | `Custom License`; paste `LICENSE.md` (Individual and Small Organization License 1.1.0). The same file also ships inside the package, at its root, for both browsers                                                                                                                                                                                                  |
| Data collection        | declared in the manifest (`data_collection_permissions.required`: `websiteContent`, `authenticationInfo`); if the form asks again, answer the same two, nothing optional                                                                                                                                                                                             |
| Source code submission | Yes, upload the sources zip. Notes for the reviewer: below                                                                                                                                                                                                                                                                                                           |

**Summary** (57 of 58 chars; 69 of 70 with the name):

```text
Read highlighted text aloud with your own cloud TTS keys.
```

**Firefox for Android** (the same listing serves desktop and Android):

- Tick the Firefox for Android compatibility box. The manifest declares `gecko_android` with `strict_min_version` 142.0, the first Android release that reads `data_collection_permissions`.
- Android has no context menu and no keyboard shortcuts. The entry points are the toolbar popup and its Sandbox: highlight text, open Cloud Speech from the extensions menu, tap `Use selection`, press play.
- The background feature-detects both APIs (`apps/extension/src/lib/ui/platform.ts`); the popup hides the shortcuts card where they are missing.
- Append this paragraph to the description (the desktop text above it stays):

```text
ON ANDROID
Firefox for Android has no right-click menu and no keyboard shortcuts. Highlight the text, open Cloud Speech from the extensions menu, tap Use selection in the Sandbox, and press play.
```

**Notes to the reviewer** (source code submission):

```text
Build instructions are in README.md. Install Bun at the version pinned in .bun-version, then run: bun install --frozen-lockfile && bun run --cwd apps/extension build:firefox. The zip appears in apps/extension/.output/ and rebuilds to the same contents from the same commit. The extension has no servers: the only network calls it makes are to the TTS providers the user gave credentials to (credential validation and a voice check on Save & test; a built-in sample sentence on voice preview; voice lists while enabled, where the list is not built in or typed by the user; the user's text to the one whose voice is selected; see apps/extension/src/providers/, src/lib/settings/voices.ts, src/lib/settings/probe.ts); Help and Feedback buttons open the website or a GitHub issue page in a new tab; once FIREFOX_ADDON_SLUG in packages/constants/src/index.ts names this listing, builds also show a button that opens its review page. Audio plays in the background event page (no offscreen API on Firefox; see apps/extension/src/lib/audio/audio-host.ts).
```

**Pipeline** (`.github/workflows/update-release.yml`, "Publish to addons.mozilla.org" step):

1. The first submission is manual on the AMO Developer Hub (the listing must exist before the API can update it).
2. Set `FIREFOX_ADDON_SLUG` in `packages/constants/src/index.ts` to the slug you chose. That flips `firefoxListing` to `published`:
   - the website shows "Add to Firefox"
   - the extension shows its review button on Firefox
3. Add the repository secrets `AMO_JWT_ISSUER` and `AMO_JWT_SECRET` (API credentials from the Developer Hub) and `AMO_EXTENSION_ID` (`cloud-speech@vivswan`). Until they exist the step skips with a notice and the zips are only attached to the GitHub release.

## 3. How to update

| Field                                                                              | Source                                | Where to change it                                                                                                                                                                                                                                                                                   |
| ---------------------------------------------------------------------------------- | ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Title (all stores)                                                                 | manifest `name`                       | `EXTENSION_NAME` in `packages/constants/src/index.ts`                                                                                                                                                                                                                                                |
| Summary (CWS)                                                                      | manifest `description`                | `extDescription` in `apps/extension/src/locales/en.yml` (and the other three locales)                                                                                                                                                                                                                |
| Version                                                                            | manifest `version`                    | root `package.json`, bumped by release-please                                                                                                                                                                                                                                                        |
| Permissions, host permissions, commands, default shortcuts                         | manifest                              | `apps/extension/wxt.config.ts` (`manifest`), shortcuts via `SHORTCUTS` in `packages/constants/src/index.ts`                                                                                                                                                                                          |
| Content script match pattern                                                       | manifest                              | `apps/extension/src/entrypoints/content.ts`                                                                                                                                                                                                                                                          |
| `activeTab` justification                                                          | manifest                              | Needed while the dashboard holds a package that declares it (every 1.x package, 1.0.8 and older): paste the block in section 1. The 2.x package drops the permission (`<all_urls>` already authorizes the `scripting.executeScript` selection read), so delete the entry after the first 2.x upload. |
| Firefox data collection declaration                                                | manifest                              | `apps/extension/wxt.config.ts` (`data_collection_permissions`)                                                                                                                                                                                                                                       |
| Firefox and Firefox for Android minimum versions                                   | manifest                              | `apps/extension/wxt.config.ts` (`strict_min_version` under `gecko` and `gecko_android`)                                                                                                                                                                                                              |
| Homepage URL                                                                       | manifest `homepage_url` and dashboard | `SITE_URL` in `packages/constants/src/index.ts`; also retype in the dashboard                                                                                                                                                                                                                        |
| Icon                                                                               | package                               | `apps/extension/src/assets/icon.svg` (auto-icons renders the PNG files); also re-upload in the dashboard                                                                                                                                                                                             |
| Store listing ID, AMO slug                                                         | code                                  | `CHROME_LISTING_ID`, `FIREFOX_ADDON_SLUG` in `packages/constants/src/index.ts`                                                                                                                                                                                                                       |
| Provider roster and display names                                                  | code                                  | `PROVIDER_IDS`, `PROVIDER_NAMES` in `packages/constants/src/index.ts`; credential fields in `apps/extension/src/providers/<id>.ts`                                                                                                                                                                   |
| Context menu titles, UI strings quoted in justifications                           | code                                  | `apps/extension/src/locales/*.yml`                                                                                                                                                                                                                                                                   |
| Description, category, support URL, official URL, screenshots, promo tiles         | dashboard only                        | this file, then the dashboard                                                                                                                                                                                                                                                                        |
| Store description translations (CWS)                                               | dashboard only                        | "Store translations" under section 1 in this file, changed with the English block, then each language in the dashboard                                                                                                                                                                               |
| Single purpose, permission justifications, remote code, data usage, certifications | dashboard only                        | this file, then the dashboard                                                                                                                                                                                                                                                                        |
| Privacy policy text                                                                | website                               | `apps/web/src/pages/privacy.astro` (URL stays `/privacy/`)                                                                                                                                                                                                                                           |
| Setup, pricing, troubleshooting URLs quoted in the description                     | website                               | `apps/web/src/pages/**` (paths are the page file names; `setup/custom/hosted/` and `setup/custom/local/` are redirects in `apps/web/astro.config.mts`)                                                                                                                                               |
| Which listings get published                                                       | CI                                    | `.github/workflows/update-release.yml` plus the `CWS_*` and `AMO_*` repository secrets                                                                                                                                                                                                               |

When a manifest permission changes, update the justification block in section 1 in the same PR, then paste it into the Chrome listing.
