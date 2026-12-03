# Store listing answers

Copy-paste answers for the store dashboards. Every claim below about the extension is taken from the built manifest, the code, or the website in this repository (the "How to update" table at the end says where). Notes on what a dashboard currently holds are maintainer observations from the last look at it: check them in the dashboard before acting.

Listings covered:

| Listing      | Store              | ID                                 | State                           |
| ------------ | ------------------ | ---------------------------------- | ------------------------------- |
| Cloud Speech | Chrome Web Store   | `kdcbeehimalgmeoeajnflggejlemclnn` | Published                       |
| Cloud Speech | addons.mozilla.org | gecko id `cloud-speech@vivswan`    | Published (slug `cloud-speech`) |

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

**Description** (limit 16000; this text is about 2500 chars):

```text
Cloud Speech reads highlighted text aloud with a cloud voice you choose.
Use your own credentials where needed. Your browser keeps them. The extension has no servers of its own.

Works with Amazon Polly, Azure Speech, Google Cloud Text-to-Speech, OpenAI, and any OpenAI-compatible speech server.

🔊 How it works

1. In Settings, set up a provider. Press Save & test.
2. In Preferences, pick a voice.
3. Select text. Right-click > Cloud Speech > Read aloud.

Shortcuts: Ctrl+Shift+S to read, Ctrl+Shift+E to download. On Mac, use Command instead of Ctrl.

✨ Features

- Find, filter, preview, and star voices in one picker
- Mini-player: pause, skip back or ahead 15 seconds, change speed while it plays
- Download any selection as an MP3: right-click > Cloud Speech > Download audio
- Speed presets (1.5x, 2x), pitch, volume, and speaking style, where the voice supports them
- Read long passages
- A Sandbox to try any text
- Settings export and import as JSON
- Light, dark, or system theme
- English, Hindi, Simplified Chinese, and Traditional Chinese

🔑 Your keys, your data

Your browser stores your keys. If your browser syncs extensions, Cloud Speech syncs your keys by default. Turn off Sync in Settings to keep them here.

For reading and downloads, we send text straight to your chosen provider. We use any credentials you entered. Other providers get requests only for Save & test, previews, or voice lists.

No analytics or tracking. No servers of ours. The source code is public.

Full details, including what a bug report carries: https://vivswan.github.io/cloud-speech/privacy/

💳 Pricing

Free for individuals and for small organizations' internal use (Individual and Small Organization License).
Your provider may charge for use. Several offer free usage.
Comparison and tips: https://vivswan.github.io/cloud-speech/pricing/

📘 Setup guides

Amazon Polly: https://vivswan.github.io/cloud-speech/setup/polly/
Azure Speech: https://vivswan.github.io/cloud-speech/setup/azure/
Google Cloud TTS: https://vivswan.github.io/cloud-speech/setup/google/
OpenAI: https://vivswan.github.io/cloud-speech/setup/openai/
OpenAI-compatible services: https://vivswan.github.io/cloud-speech/setup/custom/
Self-hosted or proxied models: https://vivswan.github.io/cloud-speech/setup/local/

🛠 Support

Troubleshooting: https://vivswan.github.io/cloud-speech/troubleshooting/
Bugs and feature requests: https://github.com/vivswan/cloud-speech/issues
Source code: https://github.com/vivswan/cloud-speech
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
Cloud Speech हाइलाइट किए गए टेक्स्ट को आपकी चुनी हुई क्लाउड आवाज़ में पढ़कर सुनाता है।
जहाँ ज़रूरत हो, अपने क्रेडेंशियल इस्तेमाल करें। आपका ब्राउज़र उन्हें रखता है। एक्सटेंशन का अपना कोई सर्वर नहीं है।

Amazon Polly, Azure Speech, Google Cloud Text-to-Speech, OpenAI और किसी भी OpenAI-संगत स्पीच सर्वर के साथ काम करता है।

🔊 यह कैसे काम करता है

1. "सेटिंग्स" में एक प्रदाता सेट करें। "सहेजें और जाँचें" दबाएँ।
2. "प्राथमिकताएँ" में एक आवाज़ चुनें।
3. टेक्स्ट चुनें। राइट-क्लिक > Cloud Speech > "पढ़कर सुनाएँ"।

शॉर्टकट: पढ़ने के लिए Ctrl+Shift+S, डाउनलोड के लिए Ctrl+Shift+E। Mac पर Ctrl की जगह Command।

✨ विशेषताएँ

- एक ही चयनकर्ता में आवाज़ें खोजें, फ़िल्टर करें, सुनकर देखें और स्टार करें
- मिनी-प्लेयर: रोकें, 15 सेकंड पीछे या आगे जाएँ, चलते-चलते गति बदलें
- किसी भी चयन को MP3 के रूप में डाउनलोड करें: राइट-क्लिक > Cloud Speech > "ऑडियो डाउनलोड करें"
- गति प्रीसेट (1.5x, 2x), पिच, वॉल्यूम और बोलने की शैली, जहाँ आवाज़ इनका समर्थन करे
- लंबे अंश पढ़वाएँ
- किसी भी टेक्स्ट को आज़माने के लिए एक सैंडबॉक्स
- सेटिंग्स का JSON के रूप में निर्यात और आयात
- हल्की, गहरी या सिस्टम थीम
- अंग्रेज़ी, हिंदी, सरलीकृत चीनी और पारंपरिक चीनी

🔑 आपकी कुंजियाँ, आपका डेटा

आपकी कुंजियाँ आपका ब्राउज़र रखता है। यदि आपका ब्राउज़र एक्सटेंशन सिंक करता है, तो Cloud Speech डिफ़ॉल्ट रूप से आपकी कुंजियाँ सिंक करता है। उन्हें यहीं रखने के लिए सेटिंग्स में सिंक बंद करें।

पढ़ने और डाउनलोड के लिए हम टेक्स्ट सीधे आपके चुने हुए प्रदाता को भेजते हैं। आपने जो भी क्रेडेंशियल दर्ज किए हों, हम वही इस्तेमाल करते हैं। अन्य प्रदाताओं को अनुरोध केवल "सहेजें और जाँचें", पूर्वावलोकन या आवाज़ सूची के लिए जाते हैं।

कोई एनालिटिक्स या ट्रैकिंग नहीं। हमारा कोई सर्वर नहीं। स्रोत कोड सार्वजनिक है।

पूरा विवरण, जिसमें यह भी कि बग रिपोर्ट में क्या जाता है: https://vivswan.github.io/cloud-speech/privacy/

💳 मूल्य

व्यक्तियों के लिए और छोटे संगठनों के आंतरिक उपयोग के लिए निःशुल्क (Individual and Small Organization License)।
आपका प्रदाता उपयोग के लिए शुल्क ले सकता है। कई निःशुल्क उपयोग देते हैं।
तुलना और सुझाव: https://vivswan.github.io/cloud-speech/pricing/

📘 सेटअप गाइड

Amazon Polly: https://vivswan.github.io/cloud-speech/setup/polly/
Azure Speech: https://vivswan.github.io/cloud-speech/setup/azure/
Google Cloud TTS: https://vivswan.github.io/cloud-speech/setup/google/
OpenAI: https://vivswan.github.io/cloud-speech/setup/openai/
OpenAI-संगत सेवाएँ: https://vivswan.github.io/cloud-speech/setup/custom/
स्व-होस्टेड या प्रॉक्सी किए गए मॉडल: https://vivswan.github.io/cloud-speech/setup/local/

🛠 सहायता

समस्या निवारण: https://vivswan.github.io/cloud-speech/troubleshooting/
बग और सुविधा अनुरोध: https://github.com/vivswan/cloud-speech/issues
स्रोत कोड: https://github.com/vivswan/cloud-speech
```

**Simplified Chinese** (`zh_CN`):

```text
Cloud Speech 会用你选择的云端语音朗读选中的文字。
需要时使用你自己的凭据。凭据由你的浏览器保存。扩展没有自己的服务器。

支持 Amazon Polly, Azure Speech, Google Cloud Text-to-Speech, OpenAI, 以及任何兼容 OpenAI 的语音服务器。

🔊 工作方式

1. 在"设置"中配置一个服务商。点击"保存并测试"。
2. 在"偏好设置"中选择一个语音。
3. 选中文字。右键 > Cloud Speech > "朗读"。

快捷键: Ctrl+Shift+S 朗读, Ctrl+Shift+E 下载。Mac 上用 Command 代替 Ctrl。

✨ 功能

- 在一个选择器中查找, 筛选, 试听和收藏语音
- 迷你播放器: 暂停, 快进或后退 15 秒, 播放时调节语速
- 将任意选中内容下载为 MP3: 右键 > Cloud Speech > "下载音频"
- 语速预设 (1.5x, 2x), 音高, 音量和说话风格, 所选语音支持时可用
- 朗读长篇内容
- 一个沙盒, 可试读任意文字
- 设置可导出和导入为 JSON
- 浅色, 深色或跟随系统主题
- 英语, 印地语, 简体中文和繁体中文

🔑 你的密钥, 你的数据

浏览器会保存你的密钥。如果你的浏览器同步扩展, Cloud Speech 默认会同步你的密钥。在"设置"中关闭同步, 即可只保留在本机。

朗读和下载时, 我们把文字直接发送给你选择的服务商。如果你输入了凭据, 就使用这些凭据。其他服务商只会收到"保存并测试", 试听或语音列表的请求。

没有分析或跟踪。没有我们自己的服务器。源代码公开。

完整说明, 包括问题报告包含的内容: https://vivswan.github.io/cloud-speech/privacy/

💳 价格

对个人以及小型组织的内部使用免费 (Individual and Small Organization License)。
你的服务商可能按用量收费。不少服务商提供免费用量。
对比与建议: https://vivswan.github.io/cloud-speech/pricing/

📘 设置指南

Amazon Polly: https://vivswan.github.io/cloud-speech/setup/polly/
Azure Speech: https://vivswan.github.io/cloud-speech/setup/azure/
Google Cloud TTS: https://vivswan.github.io/cloud-speech/setup/google/
OpenAI: https://vivswan.github.io/cloud-speech/setup/openai/
兼容 OpenAI 的服务: https://vivswan.github.io/cloud-speech/setup/custom/
自托管或经代理的模型: https://vivswan.github.io/cloud-speech/setup/local/

🛠 支持

故障排除: https://vivswan.github.io/cloud-speech/troubleshooting/
问题与功能请求: https://github.com/vivswan/cloud-speech/issues
源代码: https://github.com/vivswan/cloud-speech
```

**Traditional Chinese** (`zh_TW`):

```text
Cloud Speech 會用你選擇的雲端語音朗讀選取的文字。
需要時使用你自己的憑證。憑證由你的瀏覽器保存。擴充功能沒有自己的伺服器。

支援 Amazon Polly, Azure Speech, Google Cloud Text-to-Speech, OpenAI, 以及任何相容 OpenAI 的語音伺服器。

🔊 運作方式

1. 在"設定"中設定一個服務商。點選"儲存並測試"。
2. 在"偏好設定"中選擇一個語音。
3. 選取文字。右鍵 > Cloud Speech > "朗讀"。

快速鍵: Ctrl+Shift+S 朗讀, Ctrl+Shift+E 下載。Mac 上用 Command 代替 Ctrl。

✨ 功能

- 在一個選擇器中尋找, 篩選, 試聽和收藏語音
- 迷你播放器: 暫停, 快轉或倒轉 15 秒, 播放時調整語速
- 將任意選取內容下載為 MP3: 右鍵 > Cloud Speech > "下載音訊"
- 語速預設 (1.5x, 2x), 音高, 音量和說話風格, 所選語音支援時可用
- 也能朗讀長篇內容
- 一個沙盒, 可試讀任意文字
- 設定可匯出和匯入為 JSON
- 淺色, 深色或跟隨系統主題
- 英文, 印地文, 簡體中文和繁體中文

🔑 你的金鑰, 你的資料

瀏覽器會儲存你的金鑰。如果你的瀏覽器會同步擴充功能, Cloud Speech 預設會同步你的金鑰。在"設定"中關閉同步, 即可只保留在本機。

朗讀和下載時, 我們把文字直接傳送給你選擇的服務商。如果你輸入了憑證, 就使用這些憑證。其他服務商只會收到"儲存並測試", 試聽或語音清單的請求。

沒有分析或追蹤。沒有我們自己的伺服器。原始碼公開。

完整說明 (含問題回報內容): https://vivswan.github.io/cloud-speech/privacy/

💳 價格

對個人以及小型組織的內部使用免費 (Individual and Small Organization License)。
你的服務商可能依用量收費。不少服務商提供免費用量。
比較與建議: https://vivswan.github.io/cloud-speech/pricing/

📘 設定指南

Amazon Polly: https://vivswan.github.io/cloud-speech/setup/polly/
Azure Speech: https://vivswan.github.io/cloud-speech/setup/azure/
Google Cloud TTS: https://vivswan.github.io/cloud-speech/setup/google/
OpenAI: https://vivswan.github.io/cloud-speech/setup/openai/
相容 OpenAI 的服務: https://vivswan.github.io/cloud-speech/setup/custom/
自架或經代理的模型: https://vivswan.github.io/cloud-speech/setup/local/

🛠 支援

疑難排解: https://vivswan.github.io/cloud-speech/troubleshooting/
回報問題或建議功能: https://github.com/vivswan/cloud-speech/issues
原始碼: https://github.com/vivswan/cloud-speech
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

| Field                  | Value                                                                                                                                                                                                                                                                                         |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Name                   | Cloud Speech (from the manifest)                                                                                                                                                                                                                                                              |
| Add-on URL slug        | your choice, e.g. `cloud-speech`; copy it into `FIREFOX_ADDON_SLUG` afterwards (see "Pipeline")                                                                                                                                                                                               |
| Summary                | see below. AMO's current form caps name and summary at 70 characters combined (`mozilla/addons-server`, `src/olympia/devhub/forms.py`: `CombinedNameSummaryCleanMixin.MAX_LENGTH = 70`, used by `DescribeFormContentOptimization`), so with the 12-character name the summary gets at most 58 |
| Description            | the section 1 description as written; it holds on Firefox: the shortcuts are the same, and the "Your keys, your data" section speaks of the browser's own sync, which covers Firefox Sync                                                                                                     |
| Firefox for Android    | tick the compatibility box; the manifest declares the 142.0 floor. Entry points and the extra description paragraph: see "Firefox for Android" below                                                                                                                                          |
| Categories             | AMO has no Accessibility category. Pick `Language Support` (primary) and `Other`                                                                                                                                                                                                              |
| Homepage               | `https://vivswan.github.io/cloud-speech/`                                                                                                                                                                                                                                                     |
| Support website        | `https://github.com/vivswan/cloud-speech/issues`                                                                                                                                                                                                                                              |
| Support email          | leave empty (issues are the support channel)                                                                                                                                                                                                                                                  |
| Privacy policy         | AMO wants the text, not a URL: paste the text of `https://vivswan.github.io/cloud-speech/privacy/` (source `apps/web/src/pages/privacy.astro`) and put the URL on its first line                                                                                                              |
| License                | `Custom License`; paste `LICENSE.md` (Individual and Small Organization License 1.1.0). The same file also ships inside the package, at its root, for both browsers                                                                                                                           |
| Data collection        | declared in the manifest (`data_collection_permissions.required`: `websiteContent`, `authenticationInfo`); if the form asks again, answer the same two, nothing optional                                                                                                                      |
| Source code submission | Yes, upload the sources zip. Notes for the reviewer: below                                                                                                                                                                                                                                    |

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
