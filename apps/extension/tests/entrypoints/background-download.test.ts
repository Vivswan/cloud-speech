import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";

const { fakeProvider } = vi.hoisted(() => {
  const audioFormats = [
    {
      id: "OGG_OPUS",
      label: "Ogg Opus",
      mimeType: "audio/ogg",
      extension: "ogg",
      stitchable: true,
      forDownload: true,
      forReadAloud: true,
    },
    {
      id: "MP3",
      label: "MP3",
      mimeType: "audio/mpeg",
      extension: "mp3",
      stitchable: true,
      forDownload: true,
      forReadAloud: true,
    },
  ] as const;
  const range = { min: 0.5, max: 4, default: 1, step: 0.1 };
  // Reports the format it was asked for; the file name is derived from that report, not the setting.
  const synthesize = vi.fn(
    async (
      args: import("@/providers/types").SynthesizeArgs,
    ): Promise<import("@/providers/types").SynthResult> => {
      const format = audioFormats.find((f) => f.id === args.encoding);
      if (!format) throw new Error(`unknown encoding ${args.encoding}`);
      return { bytes: new Uint8Array([1, 2, 3]), ...format };
    },
  );
  const fakeProvider = {
    id: "polly",
    audioFormats,
    credentialSchema: [],
    synthesize,
    ranges: () => ({ speed: range, pitch: range, volumeGainDb: range }),
  } satisfies Pick<
    import("@/providers/types").TtsProvider,
    "id" | "audioFormats" | "credentialSchema" | "synthesize" | "ranges"
  >;
  return { fakeProvider };
});

vi.mock("@/providers", () => ({ providerList: [fakeProvider], getProvider: () => fakeProvider }));
vi.mock("@/migrations", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/migrations")>()),
  runStartupMigrations: vi.fn(async () => {}),
}));
vi.mock("@/lib/text/i18n-runtime", () => ({
  i18n: { t: (key: string) => key },
  initI18n: vi.fn(async () => {}),
  subscribeLocale: vi.fn(),
}));
vi.mock("@/lib/settings/voices", () => ({ fetchAllVoices: vi.fn(async () => []) }));
vi.mock("@/lib/errors/errors", () => ({ surfaceError: vi.fn(async () => {}) }));
vi.mock("@/lib/audio/audio-host", () => ({
  ensureAudioHost: vi.fn(async () => {}),
  sendToAudioHost: vi.fn(async () => "ok"),
}));
vi.mock("idb-keyval", () => ({
  createStore: () => "store",
  get: async () => undefined,
  set: async () => {},
  del: async () => {},
}));

import background from "@/entrypoints/background";
import { sendToAudioHost } from "@/lib/audio/audio-host";
import { patchPlaybackRate, readPlayback } from "@/lib/audio/playback";
import { surfaceError } from "@/lib/errors/errors";
import { type SettingsInput, SettingsSchema, voicesSessionItem } from "@/lib/settings/storage";
import { SETTINGS_VERSION } from "@/migrations/ladder";
import { seedSettings } from "../helpers/seed-settings";

// Example values in Polly's three-field shape; the fake provider never signs with them.
const CREDENTIALS = {
  accessKeyId: "EXAMPLEKEY0DOWNLOAD",
  secretAccessKey: "EXAMPLE-secret-not-real",
  region: "us-east-1",
};

// Read-aloud and download formats differ on purpose: a download resolving the wrong purpose gets the other extension.
const SETTINGS: SettingsInput = {
  schemaVersion: SETTINGS_VERSION,
  selection: { providerId: "polly", voiceId: "Joanna", model: "neural", style: "calm" },
  perProvider: {
    polly: {
      credentials: CREDENTIALS,
      enabled: true,
      verified: true,
      readAloudEncoding: "OGG_OPUS",
      downloadEncoding: "MP3",
    },
  },
  speed: 1.25,
  pitch: -2,
  volumeGainDb: 3,
  // Differs from the cached voice's language: the request carries the voice's.
  language: "de-DE",
};

// Plain state, never a vi.fn(): Vitest's default clearMocks empties every mock's call record before each test, so a call main() made from beforeAll would be gone.
const menuIds: string[] = [];

let onMenuClick = async (_info: { menuItemId: string; selectionText?: string }): Promise<void> => {
  throw new Error("background did not register a context menu listener");
};

// Wired once, NO fakeBrowser.reset(): a reset would detach the background's
// message listener with no way to re-register it.
beforeAll(() => {
  Object.assign(fakeBrowser, {
    contextMenus: {
      removeAll: async () => {
        menuIds.length = 0;
      },
      create: (item: { id: string }) => {
        menuIds.push(item.id);
      },
      onClicked: {
        addListener: (listener: typeof onMenuClick) => {
          onMenuClick = listener;
        },
      },
    },
    commands: { onCommand: { addListener: vi.fn() } },
    downloads: { download: vi.fn(async () => 1) },
  });
  background.main();
});

beforeEach(async () => {
  fakeProvider.synthesize.mockClear();
  vi.mocked(fakeBrowser.downloads.download).mockClear();
  vi.mocked(surfaceError).mockClear();
  await seedSettings(SettingsSchema.parse(SETTINGS));
  await voicesSessionItem.setValue([
    {
      id: "Joanna",
      providerId: "polly",
      displayName: "Joanna",
      languageCodes: ["en-GB"],
      gender: "female",
      models: ["neural"],
    },
  ]);
  // The mini-player rate the user picked; it outlives the read it was set in.
  await patchPlaybackRate(1.5);
});

function send(id: "download" | "readAloud" | "stopReading", text?: string): Promise<unknown> {
  return fakeBrowser.runtime.sendMessage({
    to: "background",
    id,
    payload: text === undefined ? undefined : { text },
  });
}

const synthesized = () => fakeProvider.synthesize.mock.calls.map(([args]) => args);

describe("context menu speed presets", () => {
  // A preset is the player rate the audio element multiplies the synthesized speed by (startReading in
  // lib/messaging/transport). Three drifts would otherwise pass unnoticed: a case mapped to another preset's rate plays
  // at that rate, a case passing no rate plays at the player's last rate, and a case missing from the switch plays nothing.
  it.each([
    ["readAloud1_25x", 1.25],
    ["readAloud1_5x", 1.5],
    ["readAloud2x", 2],
  ])("%s plays the selection at player rate %s", async (menuItemId, rate) => {
    // Neither equals any preset: a case baking its preset into the synthesis, or passing no rate, would otherwise pass on the one it matches.
    await seedSettings(SettingsSchema.parse({ ...SETTINGS, speed: 0.9 }));
    await patchPlaybackRate(0.75);

    await onMenuClick({ menuItemId, selectionText: "Preset me" });
    // The click is injected with the id, so the created items are checked separately: a real click on an item that
    // create alone renamed would deliver the new id and reach no case.
    expect(menuIds).toContain(menuItemId);

    await vi.waitFor(() => {
      expect(sendToAudioHost).toHaveBeenCalledWith("play", expect.objectContaining({ rate }));
    });
    // The settings speed alone: the preset reaches the ear through the player, never through the synthesis.
    expect(synthesized().map((args) => args.speed)).toEqual([0.9]);
    expect((await readPlayback()).rate).toBe(rate);
    await send("stopReading");
  });
});

describe("background download", () => {
  it("names the file and the data URL after the download format's extension, while a read of the same text keeps the read-aloud format", async () => {
    expect(await send("download", "Download me")).toEqual({ ok: true, value: true });
    await send("readAloud", "Download me");
    await vi.waitFor(() => {
      expect(synthesized().map((args) => args.encoding)).toEqual(["MP3", "OGG_OPUS"]);
    });

    expect(fakeBrowser.downloads.download).toHaveBeenCalledTimes(1);
    expect(fakeBrowser.downloads.download).toHaveBeenCalledWith({
      url: expect.stringMatching(/^data:audio\/mp3;base64,/),
      filename: "tts-download.mp3",
    });
    await send("stopReading");
  });

  it("synthesizes the file with the selected voice, engine and style at the settings speed times the player rate", async () => {
    expect(await send("download", "Read <b>this</b> & that")).toEqual({ ok: true, value: true });

    const [request] = synthesized();
    expect(request).toEqual({
      text: "Read this & that",
      voiceId: "Joanna",
      model: "neural",
      style: "calm",
      language: "en-GB",
      encoding: "MP3",
      speed: 1.25 * 1.5,
      pitch: -2,
      volumeGainDb: 3,
      credentials: CREDENTIALS,
      signal: expect.any(AbortSignal),
    });
  });

  it("completes the file when a read starts and stops during its synthesis", async () => {
    const { promise: held, resolve: release } = Promise.withResolvers<void>();
    // Like fetch: the held request settles when released or when its signal aborts.
    fakeProvider.synthesize.mockImplementationOnce(async (args) => {
      await Promise.race([
        held,
        new Promise<never>((_, reject) => {
          args.signal.addEventListener("abort", () => reject(args.signal.reason));
        }),
      ]);
      return { bytes: new Uint8Array([1]), mimeType: "audio/mpeg", extension: "mp3" };
    });

    const reply = send("download", "Long download");
    await vi.waitFor(() => {
      expect(synthesized()).toHaveLength(1);
    });
    const [download] = synthesized();

    expect(await send("readAloud", "Something else")).toEqual({ ok: true, value: true });
    await vi.waitFor(() => {
      expect(synthesized()).toHaveLength(2);
    });
    expect(await send("stopReading")).toEqual({ ok: true, value: true });
    expect(download?.signal.aborted).toBe(false);

    release();
    expect(await reply).toEqual({ ok: true, value: true });
    expect(fakeBrowser.downloads.download).toHaveBeenCalledWith(
      expect.objectContaining({ filename: "tts-download.mp3" }),
    );
    expect(surfaceError).not.toHaveBeenCalled();
  });

  it("shares one synthesis between concurrent requests for the same file, then synthesizes again once it has settled", async () => {
    const { promise: held, resolve: release } = Promise.withResolvers<void>();
    fakeProvider.synthesize.mockImplementationOnce(async () => {
      await held;
      return { bytes: new Uint8Array([1]), mimeType: "audio/mpeg", extension: "mp3" };
    });

    // The popup's timeout retries while the first request still runs: the retry re-attaches.
    const first = send("download", "Same file");
    const retry = send("download", "Same file");
    await vi.waitFor(() => {
      expect(synthesized()).toHaveLength(1);
    });
    release();
    expect(await Promise.all([first, retry])).toEqual([
      { ok: true, value: true },
      { ok: true, value: true },
    ]);
    expect(fakeBrowser.downloads.download).toHaveBeenCalledTimes(1);

    // Nothing is cached: once the file is saved, the same request produces it again.
    expect(await send("download", "Same file")).toEqual({ ok: true, value: true });
    expect(synthesized()).toHaveLength(2);
    expect(fakeBrowser.downloads.download).toHaveBeenCalledTimes(2);
  });

  it.each([
    {
      failure: "the provider rejects",
      arrange: () => {
        fakeProvider.synthesize.mockImplementationOnce(async () => {
          throw new Error("Provider says: quota exceeded");
        });
      },
      surfaced: { message: "Provider says: quota exceeded" },
      context: { operation: "download", providerId: "polly" },
      providerCalls: 1,
    },
    {
      failure: "no voice is selected",
      arrange: () => seedSettings(SettingsSchema.parse({ ...SETTINGS, selection: null })),
      surfaced: { name: "NoVoiceSelectedError" },
      context: { operation: "download" },
      providerCalls: 0,
    },
  ])("answers false, surfaces the error and downloads nothing when $failure", async (scenario) => {
    await scenario.arrange();

    expect(await send("download", "Download me")).toEqual({ ok: true, value: false });

    expect(synthesized()).toHaveLength(scenario.providerCalls);
    expect(surfaceError).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining(scenario.surfaced),
      scenario.context,
    );
    expect(fakeBrowser.downloads.download).not.toHaveBeenCalled();
  });
});
