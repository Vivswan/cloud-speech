import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import { type Claim, NEVER_SUPERSEDED, Slot, SlotAbortError } from "@/lib/messaging/slot";
import { withProviderPrefs } from "@/lib/settings/provider-state";
import {
  clearVoiceIssue,
  DEFAULT_SETTINGS,
  decodeVoiceIssues,
  discardSettingsBackup,
  enqueueWrite,
  getSettings,
  importBackupItem,
  readSettingsRecord,
  readVoiceIssues,
  recordVoiceIssue,
  restoreSettingsBackup,
  type Settings,
  type SettingsRecord,
  SettingsSchema,
  salvageSettings,
  salvageSettingsPatch,
  setSettingsWithBackup,
  setSyncEnabled,
  syncEnabledItem,
  updateSettingsWith,
  type VoiceIssue,
  type VoiceIssues,
  voiceIssue,
  voiceIssuesItem,
  watchSettingsRecord,
  watchVoiceIssues,
  withVoiceIssue,
} from "@/lib/settings/storage";
import { runStartupMigrations, SettingsNewerError } from "@/migrations";
import { SETTINGS_VERSION } from "@/migrations/ladder";
import { type HeldRead, holdNextSyncRead } from "../../helpers/held-read";
import { seedSettings } from "../../helpers/seed-settings";

const NEWER_VERSION = SETTINGS_VERSION + 1;

// A settings write without a claim does not compile; the typecheck is the test. An optional claim
// reintroduced on any writer would compile every view call site back to claim-free, and this
// directive would turn unused and fail `tsc`. Never called.
// @ts-expect-error every writer takes the Claim first; there is no claim-free form
void (() => updateSettingsWith(() => ({ speed: 3 })));

describe("a fresh install", () => {
  beforeEach(() => fakeBrowser.reset());

  it("the startup steps and the first read write nothing: both areas stay empty and defaults are read", async () => {
    // Defaults persisted here would later win a sync merge over a real device's settings.
    const syncSet = vi.spyOn(fakeBrowser.storage.sync, "set");
    const localSet = vi.spyOn(fakeBrowser.storage.local, "set");

    await runStartupMigrations();
    expect(await getSettings()).toEqual(DEFAULT_SETTINGS);

    expect(syncSet).not.toHaveBeenCalled();
    expect(localSet).not.toHaveBeenCalled();
    expect(await fakeBrowser.storage.sync.get(null)).toEqual({});
    expect(await fakeBrowser.storage.local.get(null)).toEqual({});
  });
});

describe("salvageSettings", () => {
  it("keeps every valid field around corrupt and unknown ones, and its one warning names each", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const salvaged = salvageSettings({
        ...DEFAULT_SETTINGS,
        perProvider: { polly: { credentials: { accessKeyId: "KEEP" } } },
        speed: "corrupt-not-a-number",
        theme: "neon",
        speeed: 2,
      });
      expect(salvaged.perProvider.polly?.credentials.accessKeyId).toBe("KEEP");
      expect(salvaged.speed).toBe(DEFAULT_SETTINGS.speed);
      expect(salvaged.theme).toBe(DEFAULT_SETTINGS.theme);
      expect(warn).toHaveBeenCalledExactlyOnceWith(
        "Settings failed validation; salvaged valid fields: dropped speed, theme, speeed",
      );
    } finally {
      warn.mockRestore();
    }
  });

  it("clears a verified flag whose credentials are incomplete instead of storing the contradiction", () => {
    const salvaged = salvageSettings({
      ...DEFAULT_SETTINGS,
      perProvider: {
        polly: { credentials: { accessKeyId: "only-one-field" }, verified: true, enabled: true },
        openai: { credentials: { apiKey: "sk-x" }, verified: true, enabled: true },
      },
    });
    expect(salvaged.perProvider).toEqual({
      polly: { credentials: { accessKeyId: "only-one-field" }, verified: false, enabled: true },
      openai: { credentials: { apiKey: "sk-x" }, verified: true, enabled: true },
    });
  });

  it.each([
    ["a format choice", { downloadEncoding: 42 }, {}],
    ["the last engine", { lastModel: ["neural"] }, {}],
    ["a flag", { verified: "yes", enabled: 1 }, { verified: false, enabled: false }],
  ])("keeps a provider's keys when %s in its entry is corrupt", (_case, corrupt, expected) => {
    const keys = { accessKeyId: "AKIA", secretAccessKey: "s", region: "us-east-1" };
    const salvaged = salvageSettings({
      ...DEFAULT_SETTINGS,
      perProvider: { polly: { credentials: keys, verified: true, enabled: true, ...corrupt } },
    });
    expect(salvaged.perProvider.polly).toEqual({
      credentials: keys,
      verified: true,
      enabled: true,
      ...expected,
    });
  });

  it.each([
    ["corrupt", { credentials: { accessKeyId: 42 }, verified: true, enabled: true }],
    ["missing", { verified: true, enabled: true }],
  ])("drops a provider entry whose credentials are %s, keeping its siblings", (_case, entry) => {
    const salvaged = salvageSettings({
      ...DEFAULT_SETTINGS,
      perProvider: {
        polly: entry,
        openai: { credentials: { apiKey: "sk-x" }, verified: true, enabled: true },
      },
    });
    expect(salvaged.perProvider).toEqual({
      openai: { credentials: { apiKey: "sk-x" }, verified: true, enabled: true },
    });
  });
});

describe("a stored blob with a lost field", () => {
  beforeEach(() => {
    fakeBrowser.reset();
    vi.restoreAllMocks();
  });

  // The read reports the loss once. A v1 blob is also written back upgraded, and that second
  // salvage of the same blob must not report it again.
  it.each([1, SETTINGS_VERSION])("stamped v%i warns exactly once per read", async (stamp) => {
    await fakeBrowser.storage.sync.set({
      settings: { schemaVersion: stamp, speed: "corrupt", pitch: 5 },
    });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const record = await readSettingsRecord();
      expect(record.settings.pitch).toBe(5);
      expect(record.settings.speed).toBe(DEFAULT_SETTINGS.speed);
      await vi.waitFor(async () => {
        const stored = (await fakeBrowser.storage.sync.get("settings")).settings as Settings;
        expect(stored.schemaVersion).toBe(SETTINGS_VERSION);
      });
      // Drains the write queue: the write-back holds the lock until its salvage ran.
      await enqueueWrite(async () => {});
      expect(warn).toHaveBeenCalledExactlyOnceWith(
        "Settings failed validation; salvaged valid fields: dropped speed",
      );
    } finally {
      warn.mockRestore();
    }
  });
});

describe("salvageSettingsPatch", () => {
  it("patches only keys present in the raw object", () => {
    const { patch, dropped } = salvageSettingsPatch({ speed: 2 });
    expect(patch).toEqual({ speed: 2 });
    expect(dropped).toEqual([]);
  });

  it("reports present-but-unusable keys as dropped", () => {
    const { patch, dropped } = salvageSettingsPatch({ speed: "corrupt", pitch: 5 });
    expect(patch).toEqual({ pitch: 5 });
    expect(dropped).toEqual(["speed"]);
  });

  it("rescues valid provider entries around a corrupt one and flags the lossy key", () => {
    const { patch, dropped } = salvageSettingsPatch({
      perProvider: { polly: { credentials: { accessKeyId: "KEEP" } }, azure: 42 },
    });
    expect(patch.perProvider).toEqual({
      polly: { credentials: { accessKeyId: "KEEP" }, verified: false, enabled: false },
    });
    expect(dropped).toEqual(["perProvider"]);
  });

  it("drops a record key with nothing usable, without patching it", () => {
    const { patch, dropped } = salvageSettingsPatch({ perProvider: { polly: 42 } });
    expect("perProvider" in patch).toBe(false);
    expect(dropped).toEqual(["perProvider"]);
  });

  it("reports an unknown key after the corrupt ones, including one that shadows an Object.prototype name", () => {
    const { patch, dropped } = salvageSettingsPatch(
      JSON.parse('{"speed":"corrupt","pitch":5,"speeed":2,"constructor":3,"__proto__":{}}'),
    );
    expect(patch).toEqual({ pitch: 5 });
    expect(dropped).toEqual(["speed", "speeed", "constructor", "__proto__"]);
  });

  it("reports nothing dropped for fully valid input, minus the version stamp", () => {
    const { schemaVersion: _version, ...fields } = DEFAULT_SETTINGS;
    const { patch, dropped } = salvageSettingsPatch(DEFAULT_SETTINGS);
    expect(patch).toEqual(fields);
    expect(dropped).toEqual([]);
  });

  it("returns empty results for non-object input", () => {
    expect(salvageSettingsPatch(null)).toEqual({ patch: {}, dropped: [] });
    expect(salvageSettingsPatch("garbage")).toEqual({ patch: {}, dropped: [] });
  });
});

describe("import backup", () => {
  beforeEach(() => fakeBrowser.reset());

  const now = new Date("2026-08-05T12:00:00.000Z");

  it("snapshots the pre-write settings and writes the computed ones", async () => {
    const before = SettingsSchema.parse({ speed: 2 });
    await seedSettings(before);

    const next = await setSettingsWithBackup(
      NEVER_SUPERSEDED,
      (current) => SettingsSchema.parse({ ...current, pitch: 5 }),
      now,
    );
    expect(next.pitch).toBe(5);
    expect((await getSettings()).pitch).toBe(5);
    expect(await importBackupItem.getValue()).toEqual({
      savedAt: now.toISOString(),
      settings: before,
    });
  });

  it("works against the local area when sync is disabled", async () => {
    await setSyncEnabled(NEVER_SUPERSEDED, false);
    await seedSettings(SettingsSchema.parse({ speed: 2 }));

    await setSettingsWithBackup(NEVER_SUPERSEDED, () => SettingsSchema.parse({ speed: 3 }), now);
    expect((await getSettings()).speed).toBe(3);
    expect((await importBackupItem.getValue())?.settings.speed).toBe(2);
  });

  it("restores the snapshot into the active area and clears the slot", async () => {
    await seedSettings(SettingsSchema.parse({ speed: 2 }));
    await setSettingsWithBackup(NEVER_SUPERSEDED, () => DEFAULT_SETTINGS, now);

    const restored = await restoreSettingsBackup(NEVER_SUPERSEDED);
    expect(restored?.speed).toBe(2);
    expect((await getSettings()).speed).toBe(2);
    expect(await importBackupItem.getValue()).toBeNull();
  });

  it("discard clears the slot without touching the settings", async () => {
    await seedSettings(SettingsSchema.parse({ speed: 2 }));
    await setSettingsWithBackup(NEVER_SUPERSEDED, () => SettingsSchema.parse({ speed: 3 }), now);

    await discardSettingsBackup(NEVER_SUPERSEDED);
    expect(await importBackupItem.getValue()).toBeNull();
    expect((await getSettings()).speed).toBe(3);
  });

  it("returns null and writes nothing when the slot is empty", async () => {
    await seedSettings(SettingsSchema.parse({ speed: 2 }));
    expect(await restoreSettingsBackup(NEVER_SUPERSEDED)).toBeNull();
    expect((await getSettings()).speed).toBe(2);
  });

  it("keeps the previous snapshot when the computed settings do not validate", async () => {
    await seedSettings(SettingsSchema.parse({ speed: 2 }));
    await setSettingsWithBackup(NEVER_SUPERSEDED, () => SettingsSchema.parse({ speed: 3 }), now);
    const slotBefore = await importBackupItem.getValue();

    await expect(
      setSettingsWithBackup(
        NEVER_SUPERSEDED,
        () => ({ speed: "corrupt" }) as unknown as Settings,
        now,
      ),
    ).rejects.toThrow();
    expect(await importBackupItem.getValue()).toEqual(slotBefore);
    expect((await getSettings()).speed).toBe(3);
  });

  it("puts the previous snapshot back when the settings write itself rejects", async () => {
    await seedSettings(SettingsSchema.parse({ speed: 2 }));
    await setSettingsWithBackup(NEVER_SUPERSEDED, () => SettingsSchema.parse({ speed: 3 }), now);
    const slotBefore = await importBackupItem.getValue();

    // The settings object is in `sync` (default); the backup slot is in
    // `local`, so rejecting one sync write fails exactly the settings write
    // while the snapshot/rollback writes still succeed.
    const spy = vi
      .spyOn(fakeBrowser.storage.sync, "set")
      .mockRejectedValueOnce(new Error("QUOTA_BYTES_PER_ITEM quota exceeded"));
    try {
      await expect(
        setSettingsWithBackup(NEVER_SUPERSEDED, () => SettingsSchema.parse({ speed: 4 }), now),
      ).rejects.toThrow("QUOTA_BYTES_PER_ITEM");
    } finally {
      spy.mockRestore();
    }

    expect(await importBackupItem.getValue()).toEqual(slotBefore);
    expect((await getSettings()).speed).toBe(3);
  });

  it("refuses a snapshot from a newer build and keeps the slot", async () => {
    await seedSettings(SettingsSchema.parse({ speed: 2 }));
    const newer = { ...DEFAULT_SETTINGS, schemaVersion: NEWER_VERSION, speed: 3, laterField: "x" };
    await fakeBrowser.storage.local.set({
      importBackup: {
        savedAt: now.toISOString(),
        settings: newer as unknown as Settings,
      },
    });

    await expect(restoreSettingsBackup(NEVER_SUPERSEDED)).rejects.toBeInstanceOf(
      SettingsNewerError,
    );
    expect((await importBackupItem.getValue())?.settings).toEqual(newer);
    expect((await getSettings()).speed).toBe(2);
  });

  // A restore salvages the snapshot field by field; inside a provider entry
  // and a selection, only the advisory parts may be lost, never the keys or
  // the voice.
  it.each([
    [
      "an unknown key in a provider entry (a later build's field)",
      { perProvider: { polly: { credentials: { accessKeyId: "a" }, note: "copied" } } },
      {
        perProvider: {
          polly: { credentials: { accessKeyId: "a" }, verified: false, enabled: false },
        },
      },
    ],
    [
      "a corrupt style on the selection",
      { selection: { providerId: "polly", voiceId: "Joanna", model: "neural", style: 42 } },
      { selection: { providerId: "polly", voiceId: "Joanna", model: "neural" } },
    ],
  ])("restores a snapshot with %s, keeping what is valid", async (_case, snapshot, expected) => {
    await seedSettings(SettingsSchema.parse({ speed: 2 }));
    await fakeBrowser.storage.local.set({
      importBackup: {
        savedAt: now.toISOString(),
        settings: { ...DEFAULT_SETTINGS, ...snapshot } as unknown as Settings,
      },
    });

    const restored = await restoreSettingsBackup(NEVER_SUPERSEDED);
    expect(restored).toEqual({ ...DEFAULT_SETTINGS, ...expected });
    expect(await getSettings()).toEqual(restored);
    expect(await importBackupItem.getValue()).toBeNull();
  });

  it("clears a corrupt slot instead of restoring defaults over real settings", async () => {
    await seedSettings(SettingsSchema.parse({ speed: 2 }));
    await fakeBrowser.storage.local.set({
      importBackup: {
        savedAt: now.toISOString(),
        settings: "garbage" as unknown as Settings,
      },
    });

    expect(await restoreSettingsBackup(NEVER_SUPERSEDED)).toBeNull();
    expect(await importBackupItem.getValue()).toBeNull();
    expect((await getSettings()).speed).toBe(2);
  });
});

describe("write serialization", () => {
  beforeEach(() => fakeBrowser.reset());

  it("concurrent updates never clobber each other's fields", async () => {
    await seedSettings(DEFAULT_SETTINGS);
    await Promise.all([
      seedSettings({ speed: 2 }),
      seedSettings({ pitch: 5 }),
      updateSettingsWith(NEVER_SUPERSEDED, (c) =>
        withProviderPrefs(c, "polly", { credentials: { accessKeyId: "a" } }),
      ),
    ]);
    const settings = await getSettings();
    expect(settings.speed).toBe(2);
    expect(settings.pitch).toBe(5);
    expect(settings.perProvider.polly?.credentials.accessKeyId).toBe("a");
  });
});

/** A described failure with `message` as its one distinguishing field. */
function issue(message: string): VoiceIssue {
  return { title: "Could not read aloud", message, detail: `Error: ${message}` };
}

describe("withVoiceIssue", () => {
  const joannaNeural = { providerId: "polly", voiceId: "Joanna", model: "neural" } as const;
  const joannaStandard = { ...joannaNeural, model: "standard" } as const;

  it("adds, replaces and removes one leaf, pruning empty branches", () => {
    const one = withVoiceIssue({}, joannaNeural, issue("e1"));
    expect(one).toEqual({ polly: { Joanna: { neural: issue("e1") } } });
    const two = withVoiceIssue(one, joannaStandard, issue("e2"));
    expect(two).toEqual({ polly: { Joanna: { neural: issue("e1"), standard: issue("e2") } } });
    expect(withVoiceIssue(two, joannaNeural, issue("e3"))).toEqual({
      polly: { Joanna: { neural: issue("e3"), standard: issue("e2") } },
    });
    expect(withVoiceIssue(two, joannaNeural, null)).toEqual({
      polly: { Joanna: { standard: issue("e2") } },
    });
    expect(withVoiceIssue(one, joannaNeural, null)).toEqual({});
  });

  it("returns the same object when nothing changes, so no write is queued", () => {
    const one = withVoiceIssue({}, joannaNeural, issue("e1"));
    // The same description again (a scan re-flagging a family), field by field.
    expect(withVoiceIssue(one, joannaNeural, { ...issue("e1") })).toBe(one);
    expect(withVoiceIssue(one, joannaStandard, null)).toBe(one);
    expect(withVoiceIssue({}, joannaNeural, null)).toEqual({});
    // A detail or an action that differs is a change.
    expect(withVoiceIssue(one, joannaNeural, { ...issue("e1"), detail: "d" })).not.toBe(one);
    const linked = { ...issue("e1"), action: { label: "Fix", url: "https://a" } };
    const withLink = withVoiceIssue({}, joannaNeural, linked);
    expect(withVoiceIssue(withLink, joannaNeural, { ...linked })).toBe(withLink);
    expect(
      withVoiceIssue(withLink, joannaNeural, {
        ...linked,
        action: { label: "Fix", url: "https://b" },
      }),
    ).not.toBe(withLink);
  });

  it.each([["constructor"], ["toString"], ["__proto__"], ["hasOwnProperty"]])(
    "treats a voice or model named %s as an ordinary key, never as an inherited member",
    (name) => {
      const asModel = { providerId: "custom", voiceId: "alloy", model: name } as const;
      const asVoice = { providerId: "custom", voiceId: name, model: "tts-1" } as const;
      const other = withVoiceIssue(
        {},
        { providerId: "custom", voiceId: "alloy", model: "tts-1" },
        issue("e0"),
      );
      expect(voiceIssue(other, asModel)).toBeUndefined();
      expect(voiceIssue(other, asVoice)).toBeUndefined();
      expect(withVoiceIssue(other, asModel, null)).toBe(other);

      const marked = withVoiceIssue(
        withVoiceIssue(other, asModel, issue("e1")),
        asVoice,
        issue("e2"),
      );
      expect(voiceIssue(marked, asModel)).toEqual(issue("e1"));
      expect(voiceIssue(marked, asVoice)).toEqual(issue("e2"));
      expect(withVoiceIssue(withVoiceIssue(marked, asModel, null), asVoice, null)).toEqual(other);
    },
  );
});

describe("voice issue cache", () => {
  const joannaNeural = { providerId: "polly", voiceId: "Joanna", model: "neural" } as const;
  const described: VoiceIssue = {
    title: "Could not read aloud",
    message: "This voice needs the Agent Platform API switched on.",
    detail: "ProviderHttpError: Google Cloud TTS synthesis failed: HTTP 403 (disabled)",
    action: { label: "Fix it on the Google Cloud TTS website", url: "https://console.example" },
  };

  beforeEach(() => fakeBrowser.reset());

  it("round-trips a described failure and clears it, and watchers read the decoded cache", async () => {
    const seen: VoiceIssues[] = [];
    const unwatch = watchVoiceIssues((issues) => seen.push(issues));

    await recordVoiceIssue(joannaNeural, described);
    expect(await readVoiceIssues()).toEqual({ polly: { Joanna: { neural: described } } });
    expect(voiceIssue(await readVoiceIssues(), joannaNeural)).toEqual(described);

    await clearVoiceIssue(joannaNeural);
    expect(await readVoiceIssues()).toEqual({});
    expect(seen).toEqual([{ polly: { Joanna: { neural: described } } }, {}]);
    unwatch();
  });

  it("reads a leaf that is not a described failure as no issue and prunes what it leaves empty", async () => {
    await fakeBrowser.storage.local.set({
      voiceIssues: {
        polly: {
          // A build that kept the provider's error text as the leaf.
          Joanna: {
            neural: "ProviderHttpError: Amazon Polly synthesis failed: HTTP 403",
            standard: described,
          },
          Matthew: { neural: "Error: Provider says no" },
        },
        azure: "junk",
        google: {
          Kore: 5,
          Puck: { neural2: { title: "no message" } },
          // A build that described failures without a detail.
          Charon: { neural2: { title: "Could not read aloud", message: "no detail" } },
        },
      },
    });

    expect(await readVoiceIssues()).toEqual({ polly: { Joanna: { standard: described } } });
    expect(decodeVoiceIssues(null)).toEqual({});
    expect(decodeVoiceIssues(["not", "a", "record"])).toEqual({});
  });

  it("a write over such a cache stores only what reads back", async () => {
    await fakeBrowser.storage.local.set({
      voiceIssues: { polly: { Joanna: { neural: "Error: text leaf" } } },
    });
    const matthewNeural = { ...joannaNeural, voiceId: "Matthew" };

    await recordVoiceIssue(matthewNeural, described);

    expect(await voiceIssuesItem.getValue()).toEqual({ polly: { Matthew: { neural: described } } });
  });

  it("decodes a voice named __proto__ as an own property", () => {
    const raw: unknown = JSON.parse(
      `{"polly":{"__proto__":{"neural":${JSON.stringify(described)}}}}`,
    );
    const decoded = decodeVoiceIssues(raw);
    expect(Object.getPrototypeOf(decoded.polly)).toBe(Object.prototype);
    expect(voiceIssue(decoded, { ...joannaNeural, voiceId: "__proto__" })).toEqual(described);
  });
});

describe("a write under a claim superseded while it runs", () => {
  beforeEach(() => fakeBrowser.reset());
  afterEach(() => vi.restoreAllMocks());

  const now = new Date("2026-08-05T12:00:00.000Z");

  async function stored() {
    return {
      syncEnabled: await syncEnabledItem.getValue(),
      sync: (await fakeBrowser.storage.sync.get("settings")).settings,
      local: (await fakeBrowser.storage.local.get("settings")).settings,
      backup: await importBackupItem.getValue(),
    };
  }

  /** The writer's claim is superseded while it waits for the lock another write holds, so the refusal
   *  can only come from a check under the lock, not one at the call. */
  it.each([
    {
      write: "updateSettingsWith",
      seed: () => seedSettings({ speed: 2 }),
      run: (claim: Claim) => updateSettingsWith(claim, () => ({ speed: 3 })),
    },
    {
      write: "setSettingsWithBackup",
      seed: () => seedSettings({ speed: 2 }),
      run: (claim: Claim) =>
        setSettingsWithBackup(claim, () => SettingsSchema.parse({ speed: 3 }), now),
    },
    {
      write: "restoreSettingsBackup",
      seed: async () => {
        await seedSettings({ speed: 2 });
        await setSettingsWithBackup(
          NEVER_SUPERSEDED,
          () => SettingsSchema.parse({ speed: 3 }),
          now,
        );
      },
      run: (claim: Claim) => restoreSettingsBackup(claim),
    },
    {
      // The corrupt snapshot's clearing is a mutation before any settings read.
      write: "restoreSettingsBackup of a corrupt snapshot",
      seed: async () => {
        await seedSettings({ speed: 2 });
        await fakeBrowser.storage.local.set({
          importBackup: { savedAt: now.toISOString(), settings: "garbage" },
        });
      },
      run: (claim: Claim) => restoreSettingsBackup(claim),
    },
    {
      write: "discardSettingsBackup",
      seed: async () => {
        await seedSettings({ speed: 2 });
        await setSettingsWithBackup(
          NEVER_SUPERSEDED,
          () => SettingsSchema.parse({ speed: 3 }),
          now,
        );
      },
      run: (claim: Claim) => discardSettingsBackup(claim),
    },
    {
      write: "setSyncEnabled adopting the synced copy",
      seed: async () => {
        await setSyncEnabled(NEVER_SUPERSEDED, false);
        await seedSettings({ speed: 2 });
        await fakeBrowser.storage.sync.set({ settings: { ...DEFAULT_SETTINGS, speed: 4 } });
      },
      run: (claim: Claim) => setSyncEnabled(claim, true, { adoptRemote: true }),
    },
  ])(
    "$write superseded while queued behind the lock: it refuses with the claim's reason and storage is untouched",
    async ({ seed, run }) => {
      await seed();
      const before = await stored();
      const slot = new Slot();
      const held = Promise.withResolvers<void>();
      const holder = enqueueWrite(() => held.promise);

      const outcome = run(slot.claim());
      slot.claim();
      held.resolve();
      await holder;

      await expect(outcome).rejects.toBeInstanceOf(SlotAbortError);
      expect(await stored()).toEqual(before);
    },
  );

  /** These writers read the backup slot under the lock before their first write, so a check at
   *  lock entry alone would let a claim superseded during that read land. */
  it.each([
    {
      write: "setSettingsWithBackup",
      seed: () => seedSettings({ speed: 2 }),
      run: (claim: Claim) =>
        setSettingsWithBackup(claim, () => SettingsSchema.parse({ speed: 3 }), now),
    },
    {
      write: "restoreSettingsBackup of a corrupt snapshot",
      seed: async () => {
        await seedSettings({ speed: 2 });
        await fakeBrowser.storage.local.set({
          importBackup: { savedAt: now.toISOString(), settings: "garbage" },
        });
      },
      run: (claim: Claim) => restoreSettingsBackup(claim),
    },
  ])(
    "$write superseded during its backup read: it refuses with the claim's reason and storage is untouched",
    async ({ seed, run }) => {
      await seed();
      const before = await stored();
      const slot = new Slot();
      const read = Promise.withResolvers<void>();
      const original = importBackupItem.getValue.bind(importBackupItem);
      const getValue = vi.spyOn(importBackupItem, "getValue").mockImplementationOnce(async () => {
        await read.promise;
        return original();
      });

      const outcome = run(slot.claim());
      await vi.waitFor(() => expect(getValue).toHaveBeenCalledTimes(1));
      slot.claim();
      read.resolve();

      await expect(outcome).rejects.toBeInstanceOf(SlotAbortError);
      expect(await stored()).toEqual(before);
    },
  );

  it("a move superseded while its flag flips: the flip commits it, so the source is removed and the outcome is the move's own", async () => {
    await setSyncEnabled(NEVER_SUPERSEDED, false);
    const custom = SettingsSchema.parse({ speed: 2 });
    await seedSettings(custom);
    const slot = new Slot();
    const flip = Promise.withResolvers<void>();
    const original = fakeBrowser.storage.local.set.bind(fakeBrowser.storage.local);
    const set = vi.spyOn(fakeBrowser.storage.local, "set").mockImplementationOnce(async (items) => {
      await flip.promise;
      await original(items);
    });

    const outcome = setSyncEnabled(slot.claim(), true);
    await vi.waitFor(() => expect(set).toHaveBeenCalledTimes(1));
    slot.claim();
    flip.resolve();

    await expect(outcome).resolves.toBeUndefined();
    expect(await stored()).toEqual({
      syncEnabled: true,
      sync: custom,
      local: undefined,
      backup: null,
    });
  });

  it("a move superseded while its copy lands: the copy stays, the flag does not flip, and the source is kept", async () => {
    await setSyncEnabled(NEVER_SUPERSEDED, false);
    const custom = SettingsSchema.parse({ speed: 2 });
    await seedSettings(custom);
    const slot = new Slot();
    const copy = Promise.withResolvers<void>();
    const original = fakeBrowser.storage.sync.set.bind(fakeBrowser.storage.sync);
    const set = vi.spyOn(fakeBrowser.storage.sync, "set").mockImplementationOnce(async (items) => {
      await copy.promise;
      await original(items);
    });

    const outcome = setSyncEnabled(slot.claim(), true);
    await vi.waitFor(() => expect(set).toHaveBeenCalledTimes(1));
    slot.claim();
    copy.resolve();

    await expect(outcome).rejects.toBeInstanceOf(SlotAbortError);
    expect(await stored()).toEqual({
      syncEnabled: false,
      sync: custom,
      local: custom,
      backup: null,
    });
    expect((await getSettings()).speed).toBe(2);
  });
});

describe("sync toggle", () => {
  beforeEach(() => fakeBrowser.reset());

  it("refuses to overwrite a synced copy a newer build wrote, unless adopting it", async () => {
    await setSyncEnabled(NEVER_SUPERSEDED, false);
    await seedSettings(SettingsSchema.parse({ speed: 2 }));
    const newer = { ...DEFAULT_SETTINGS, schemaVersion: NEWER_VERSION, speed: 3, laterField: "x" };
    await fakeBrowser.storage.sync.set({ settings: newer });

    await expect(setSyncEnabled(NEVER_SUPERSEDED, true)).rejects.toBeInstanceOf(SettingsNewerError);
    expect(await syncEnabledItem.getValue()).toBe(false);
    expect((await fakeBrowser.storage.sync.get("settings")).settings).toEqual(newer);
    expect((await getSettings()).speed).toBe(2);

    // Adopting the synced copy is lossless: the newer blob stays byte-for-byte.
    await setSyncEnabled(NEVER_SUPERSEDED, true, { adoptRemote: true });
    expect(await syncEnabledItem.getValue()).toBe(true);
    expect((await fakeBrowser.storage.sync.get("settings")).settings).toEqual(newer);
    expect((await fakeBrowser.storage.local.get("settings")).settings).toBeUndefined();
    expect((await getSettings()).speed).toBe(3);
  });

  it("moves settings between areas without a destructive gap", async () => {
    const custom = SettingsSchema.parse({ speed: 2.5 });
    await seedSettings(custom); // lands in sync (default on)
    const seen: SettingsRecord[] = [];
    const unwatch = watchSettingsRecord({ onRecord: (record) => seen.push(record) });

    await setSyncEnabled(NEVER_SUPERSEDED, false);
    expect(await syncEnabledItem.getValue()).toBe(false);
    expect((await getSettings()).speed).toBe(2.5); // now read from local

    await setSyncEnabled(NEVER_SUPERSEDED, true);
    expect((await getSettings()).speed).toBe(2.5); // back in sync

    // Every step of a move is watched, so each emit reads a mid-move state:
    // none of them may show the defaults of an area the settings have not
    // reached yet or have already left.
    await flushWatchers();
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.map((record) => record.settings.speed)).toEqual(seen.map(() => 2.5));
    unwatch();
  });

  it("a sync-enable that adopts the synced copy over an empty local area emits the adopted record", async () => {
    // A device that turned sync off before writing any settings: the local
    // area is empty, so adopting changes neither settings item, only the flag.
    await fakeBrowser.storage.local.set({ syncEnabled: false });
    await fakeBrowser.storage.sync.set({ settings: SettingsSchema.parse({ speed: 3 }) });
    const seen: SettingsRecord[] = [];
    const unwatch = watchSettingsRecord({ onRecord: (record) => seen.push(record) });

    await setSyncEnabled(NEVER_SUPERSEDED, true, { adoptRemote: true });
    await flushWatchers();
    // The read on subscribe saw the empty local area; the adoption delivered the synced copy.
    expect(seen.map((record) => record.settings.speed)).toEqual([DEFAULT_SETTINGS.speed, 3]);

    unwatch();
    await setSyncEnabled(NEVER_SUPERSEDED, false);
    await flushWatchers();
    expect(seen).toHaveLength(2);
  });

  it("a watched flag flip whose record read rejects neither throws nor rejects, and the next good read still lands", async () => {
    await fakeBrowser.storage.local.set({ syncEnabled: false });
    await fakeBrowser.storage.sync.set({ settings: SettingsSchema.parse({ speed: 3 }) });
    const seen: SettingsRecord[] = [];
    const unwatch = watchSettingsRecord({ onRecord: (record) => seen.push(record) });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const escaped: unknown[] = [];
    const onRejection = (reason: unknown) => escaped.push(reason);

    // The flag flip goes through, and every read of the synced area after it fails.
    const original = fakeBrowser.storage.sync.get.bind(fakeBrowser.storage.sync);
    const failure = new Error("disk full");
    const get = vi.spyOn(fakeBrowser.storage.sync, "get").mockImplementation(async (...args) => {
      if (await syncEnabledItem.getValue()) throw failure;
      return original(...(args as Parameters<typeof original>));
    });
    process.on("unhandledRejection", onRejection);
    try {
      await setSyncEnabled(NEVER_SUPERSEDED, true, { adoptRemote: true });
      await flushWatchers();
      expect(escaped).toEqual([]);
      expect(seen.map((record) => record.settings.speed)).toEqual([DEFAULT_SETTINGS.speed]);
      expect(warn).toHaveBeenCalledExactlyOnceWith(
        "Reading settings for a watcher failed: Error: disk full",
      );

      get.mockImplementation(original);
      await fakeBrowser.storage.sync.set({ settings: SettingsSchema.parse({ speed: 4 }) });
      await flushWatchers();
      expect(seen.map((record) => record.settings.speed)).toEqual([DEFAULT_SETTINGS.speed, 4]);
      expect(escaped).toEqual([]);
    } finally {
      process.off("unhandledRejection", onRejection);
      unwatch();
      get.mockRestore();
      warn.mockRestore();
    }
  });

  const settlesLate = (held: HeldRead) => held.resolve();
  const rejectsLate = (held: HeldRead) => held.reject(new Error("disk full"));
  const readOnSubscribe = "the read on subscribe";
  const readBack = "a change's read-back";
  it.each([
    { read: readOnSubscribe, outcome: "settles late with its stale record", settle: settlesLate },
    { read: readOnSubscribe, outcome: "rejects late", settle: rejectsLate },
    { read: readBack, outcome: "settles late with its stale record", settle: settlesLate },
    { read: readBack, outcome: "rejects late", settle: rejectsLate },
  ])(
    "$read that a later change overtook $outcome: only the newest read's outcome is delivered, and no failure",
    async ({ read, settle }) => {
      await seedSettings(SettingsSchema.parse({ speed: 2 }));
      const seen: SettingsRecord[] = [];
      const failures: unknown[] = [];
      let held = read === readOnSubscribe ? holdNextSyncRead() : null;
      const unwatch = watchSettingsRecord({
        onRecord: (record) => seen.push(record),
        onReadFailure: (error) => failures.push(error),
      });
      try {
        await flushWatchers();
        if (held === null) {
          expect(seen.map((record) => record.settings.speed)).toEqual([2]);
          held = holdNextSyncRead();
          await fakeBrowser.storage.sync.set({ settings: SettingsSchema.parse({ speed: 3 }) });
          await flushWatchers();
        }
        const before = seen.map((record) => record.settings.speed);
        expect(held.started).toBe(true);
        await fakeBrowser.storage.sync.set({ settings: SettingsSchema.parse({ speed: 4 }) });
        await flushWatchers();
        expect(seen.map((record) => record.settings.speed)).toEqual([...before, 4]);

        settle(held);
        await flushWatchers();
        expect(seen.map((record) => record.settings.speed)).toEqual([...before, 4]);
        expect(failures).toEqual([]);
      } finally {
        unwatch();
        held?.restore();
      }
    },
  );

  it("unsubscribing while the read on subscribe is in flight: it delivers nothing when it settles", async () => {
    await seedSettings(SettingsSchema.parse({ speed: 2 }));
    const seen: SettingsRecord[] = [];
    const failures: unknown[] = [];
    const held = holdNextSyncRead();
    const unwatch = watchSettingsRecord({
      onRecord: (record) => seen.push(record),
      onReadFailure: (error) => failures.push(error),
    });
    try {
      await flushWatchers();
      expect(held.started).toBe(true);
      unwatch();
      held.resolve();
      await flushWatchers();
      expect(seen).toEqual([]);
      expect(failures).toEqual([]);
    } finally {
      held.restore();
    }
  });
});

/** A watch emit reads the record after the storage event, so the callback
 *  lands a few microtasks after the write resolves. */
function flushWatchers(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}
