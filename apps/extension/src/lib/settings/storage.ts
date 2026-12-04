import { EXTENSION_LOCALE_IDS } from "@cloud-speech/constants";
import { dequal } from "dequal/lite";
import { z } from "zod";
import { storage } from "#imports";
import { logWarning } from "@/lib/errors/log";
import { ErrorPayloadSchema } from "@/lib/messaging/protocol";
import { isRecord } from "@/lib/messaging/record";
import type { Claim } from "@/lib/messaging/slot";
import { SettingsNewerError, upgradeSettingsBlob } from "@/migrations";
import { SETTINGS_VERSION } from "@/migrations/ladder";
import { peekSchemaVersion } from "@/migrations/version";
import { getProvider } from "@/providers";
import {
  hasAllCredentialFields,
  type NormalizedVoiceSchema,
  PROVIDER_IDS,
  type ProviderId,
} from "@/providers/types";

const VoiceRefSchema = z.object({
  providerId: z.enum(PROVIDER_IDS),
  voiceId: z.string().min(1),
});

export type VoiceRef = z.infer<typeof VoiceRefSchema>;

/** The unit an issue is recorded for: a dual-engine voice can work on neural and fail on standard. */
export const VoiceModelRefSchema = VoiceRefSchema.extend({
  model: z.string().min(1),
});

export type VoiceModelRef = z.infer<typeof VoiceModelRefSchema>;

/** Voice, engine, and style as one value, so a voice change can never leave another voice's model or style behind. */
const SelectionSchema = VoiceModelRefSchema.extend({
  // A corrupt style must not cost the voice, so it falls back on its own.
  style: z.string().optional().catch(undefined),
});

export type Selection = z.infer<typeof SelectionSchema>;

/** Not strict, unlike SettingsSchema: salvage works per entry, so an unknown key from a later build would cost the whole entry. */
export const ProviderPrefsSchema = z.object({
  // No fallback: missing credentials are no entry, so one can never replace a real entry on a merge.
  credentials: z.record(z.string(), z.string()),
  /** The stored credentials passed Save & test. Only true with complete
   *  credentials; PerProviderSchema clears it otherwise. */
  verified: z.boolean().default(false).catch(false),
  enabled: z.boolean().default(false).catch(false),
  readAloudEncoding: z.string().optional().catch(undefined),
  downloadEncoding: z.string().optional().catch(undefined),
  lastModel: z.string().optional().catch(undefined),
});

export type ProviderPrefs = z.infer<typeof ProviderPrefsSchema>;

type PerProvider = Partial<Record<ProviderId, ProviderPrefs>>;

/** In the order components/app/Sidebar.tsx cycles them. */
export const THEMES = ["system", "light", "dark"] as const;

/** Also reads the pre-paint localStorage mirror in lib/settings/theme.ts, so an unknown value there falls back. */
export const ThemeSchema = z.enum(THEMES);

export type Theme = z.infer<typeof ThemeSchema>;

/** A transform, not a refinement: a verified flag over incomplete credentials is cleared, never a reason to drop the entry. */
const PerProviderSchema = z
  .partialRecord(z.enum(PROVIDER_IDS), ProviderPrefsSchema)
  .transform((record): PerProvider => {
    const normalized: PerProvider = {};
    for (const id of PROVIDER_IDS) {
      const prefs = record[id];
      if (!prefs) continue;
      normalized[id] =
        prefs.verified &&
        !hasAllCredentialFields(getProvider(id).credentialSchema, prefs.credentials)
          ? { ...prefs, verified: false }
          : prefs;
    }
    return normalized;
  });

/** Strict on purpose: a newer build's field fails the whole parse, and salvage then keeps the known fields. */
export const SettingsSchema = z.strictObject({
  schemaVersion: z.literal(SETTINGS_VERSION).default(SETTINGS_VERSION),
  perProvider: PerProviderSchema.default({}),
  selection: SelectionSchema.nullable().default(null),
  /** The user's picks (selectVoice, and the pick handed over from a
   *  single-provider install). The automatic fallback never writes it, so
   *  lib/settings/reconcile.ts reads it as proof the user chose a voice. */
  voicesByLanguage: z.record(z.string(), VoiceRefSchema).default({}),
  /** Composite `providerId:voiceId` keys. */
  favorites: z.array(z.string()).default([]),
  speed: z.number().default(1),
  pitch: z.number().default(0),
  volumeGainDb: z.number().default(0),
  language: z.string().default("en-US"),
  theme: ThemeSchema.default("system"),
  /** The UI's display language, not the voice locale (`language`); "auto"
   *  follows the browser. */
  uiLanguage: z.enum(["auto", ...EXTENSION_LOCALE_IDS]).default("auto"),
});

export type Settings = z.infer<typeof SettingsSchema>;

export type SettingsInput = z.input<typeof SettingsSchema>;

export type UiLanguage = Settings["uiLanguage"];

/** A fresh install's settings, and what an empty storage area decodes to. */
export const DEFAULT_SETTINGS: Settings = SettingsSchema.parse({});

// Always local: the toggle that picks the settings area must not itself sync.
const syncFlagItem = storage.defineItem<boolean>("local:syncEnabled", { fallback: true });

/** Read and watch only: the flag moves through setSyncEnabled alone, under the lock. */
export const syncEnabledItem: Pick<typeof syncFlagItem, "getValue" | "watch"> = syncFlagItem;

// Any schema version may be stored (an older build, a newer device); decodeStored() alone turns it into Settings.
const settingsSyncItem = storage.defineItem<unknown>("sync:settings", { fallback: null });

// The settings area while sync is off; the same decoder reads it.
const settingsLocalItem = storage.defineItem<unknown>("local:settings", { fallback: null });

/** The merged voice catalogue of every configured provider; a reload refetches it (lib/settings/voices.ts). */
export const voicesSessionItem = storage.defineItem<z.infer<typeof NormalizedVoiceSchema>[]>(
  "session:voices",
  { fallback: [] },
);

/** The failure as the background described it for its notice; the picker shows it as is, never re-described. */
const VoiceIssueSchema = ErrorPayloadSchema;

export type VoiceIssue = z.infer<typeof VoiceIssueSchema>;

/** provider -> voice -> model -> the described failure. A leaf is cleared by
 *  a successful fresh synthesis (a read or preview, never a cache hit) or
 *  scan of that voice on that engine, so a fixed account heals itself. */
export type VoiceIssues = Partial<Record<ProviderId, Record<string, Record<string, VoiceIssue>>>>;

// Local, not session, which every extension reload wipes; any build may have written it, so decodeVoiceIssues() is the only reader.
export const voiceIssuesItem = storage.defineItem<unknown>("local:voiceIssues", {
  fallback: null,
});

/** Voice and model ids are provider-supplied strings, so a name like
 *  "constructor" must read as absent, not as Object's method. */
function own<T>(record: Record<string, T> | undefined, key: string): T | undefined {
  return record !== undefined && Object.hasOwn(record, key) ? record[key] : undefined;
}

/** A leaf that is not a described failure reads as no issue: the cache is
 *  rebuilt by use, so the mark returns with the next failed preview or scan.
 *  Built from entries, never by indexed assignment: a voice named
 *  "__proto__" must become an own property. */
export function decodeVoiceIssues(raw: unknown): VoiceIssues {
  if (!isRecord(raw)) return {};
  const providers = PROVIDER_IDS.flatMap((providerId) => {
    const byVoice = own(raw, providerId);
    if (!isRecord(byVoice)) return [];
    const voices = Object.entries(byVoice).flatMap(([voiceId, byModel]) => {
      if (!isRecord(byModel)) return [];
      const models = Object.entries(byModel).flatMap(([model, leaf]) => {
        const parsed = VoiceIssueSchema.safeParse(leaf);
        return parsed.success ? [[model, parsed.data] as const] : [];
      });
      return models.length === 0 ? [] : [[voiceId, Object.fromEntries(models)] as const];
    });
    return voices.length === 0 ? [] : [[providerId, Object.fromEntries(voices)] as const];
  });
  return Object.fromEntries(providers);
}

export function readVoiceIssues(): Promise<VoiceIssues> {
  return voiceIssuesItem.getValue().then(decodeVoiceIssues);
}

export function watchVoiceIssues(callback: (issues: VoiceIssues) => void): () => void {
  return voiceIssuesItem.watch((raw) => callback(decodeVoiceIssues(raw)));
}

export function voiceIssue(issues: VoiceIssues, ref: VoiceModelRef): VoiceIssue | undefined {
  return own(own(issues[ref.providerId], ref.voiceId), ref.model);
}

/** Returns the SAME object when nothing changes, so callers can skip the
 *  write. The same description recorded again, as the scan re-flags a family,
 *  is no change. */
export function withVoiceIssue(
  issues: VoiceIssues,
  ref: VoiceModelRef,
  issue: VoiceIssue | null,
): VoiceIssues {
  const byVoice = issues[ref.providerId] ?? {};
  const byModel = own(byVoice, ref.voiceId) ?? {};
  const current = own(byModel, ref.model);
  const unchanged = dequal(current ?? null, issue);
  if (unchanged) return issues;
  const { [ref.model]: _removed, ...otherModels } = byModel;
  const nextModels = issue === null ? otherModels : { ...otherModels, [ref.model]: issue };
  const { [ref.voiceId]: _removedVoice, ...otherVoices } = byVoice;
  const nextVoices =
    Object.keys(nextModels).length === 0
      ? otherVoices
      : { ...otherVoices, [ref.voiceId]: nextModels };
  const { [ref.providerId]: _removedProvider, ...otherProviders } = issues;
  return Object.keys(nextVoices).length === 0
    ? otherProviders
    : { ...otherProviders, [ref.providerId]: nextVoices };
}

// Same cross-context lock as settings: popup previews, background playback,
// and scans all read-modify-write this cache.
export function mergeVoiceIssues(
  batch: readonly (VoiceModelRef & { issue: VoiceIssue | null })[],
): Promise<void> {
  return enqueueWrite(async () => {
    const issues = await readVoiceIssues();
    const next = batch.reduce((acc, entry) => withVoiceIssue(acc, entry, entry.issue), issues);
    if (next !== issues) await voiceIssuesItem.setValue(next);
  });
}

export function recordVoiceIssue(ref: VoiceModelRef, issue: VoiceIssue): Promise<void> {
  return mergeVoiceIssues([{ ...ref, issue }]);
}

export function clearVoiceIssue(ref: VoiceModelRef): Promise<void> {
  return mergeVoiceIssues([{ ...ref, issue: null }]);
}

async function activeItem() {
  const syncEnabled = await syncEnabledItem.getValue();
  return syncEnabled ? settingsSyncItem : settingsLocalItem;
}

/** A record field rebuilt from the entries that parse on their own: one
 *  malformed provider entry must not erase the others. Undefined for a value
 *  that is no record, or when no entry survives. */
function salvageEntries(fieldSchema: z.ZodType, value: unknown): unknown {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;

  const entries: Record<string, unknown> = {};
  for (const [entryKey, entryValue] of Object.entries(value)) {
    const single = fieldSchema.safeParse({ [entryKey]: entryValue });
    if (single.success) Object.assign(entries, single.data);
  }
  if (Object.keys(entries).length === 0) return undefined;

  const rescued = fieldSchema.safeParse(entries);
  return rescued.success ? rescued.data : undefined;
}

/** `schemaVersion` belongs to the upgrade chain and is never part of a patch.
 *  A key the schema does not know (a hand-edit's typo) is reported after the
 *  known ones: `raw` has been through the upgrade chain, so a key an upgrade
 *  step consumed is already gone. */
export function salvageSettingsPatch(raw: unknown): {
  patch: Partial<Settings>;
  dropped: string[];
} {
  if (!raw || typeof raw !== "object") return { patch: {}, dropped: [] };

  const patch: Record<string, unknown> = {};
  const dropped: string[] = [];
  for (const [key, fieldSchema] of Object.entries(SettingsSchema.shape)) {
    if (key === "schemaVersion") continue;
    const value = (raw as Record<string, unknown>)[key];
    if (value === undefined) continue;

    const field = fieldSchema.safeParse(value);
    if (field.success) {
      patch[key] = field.data;
      continue;
    }

    const rescued = salvageEntries(fieldSchema, value);
    if (rescued !== undefined) patch[key] = rescued;
    // Rescued or not, something present was lost, so the key is reported.
    dropped.push(key);
  }

  // Own-property membership: `in` would also accept "constructor" or "__proto__".
  const unknown = Object.keys(raw).filter((key) => !Object.hasOwn(SettingsSchema.shape, key));

  return { patch: patch as Partial<Settings>, dropped: [...dropped, ...unknown] };
}

function salvageKnownFields(raw: unknown): { settings: Settings; dropped: string[] } {
  const { patch, dropped } = salvageSettingsPatch(raw);
  return { settings: SettingsSchema.parse({ ...DEFAULT_SETTINGS, ...patch }), dropped };
}

/** Field-by-field salvage rather than a whole-object parse: one bad field
 *  would otherwise discard everything, and the next write would erase valid
 *  credentials for good. Throws SettingsNewerError for a blob a newer build
 *  wrote; decodeStored() is the reader that stays readable then. */
function salvageUpgraded(raw: unknown): { settings: Settings; dropped: string[] } {
  const upgraded = upgradeSettingsBlob(raw);
  const parsed = SettingsSchema.safeParse(upgraded);
  return parsed.success ? { settings: parsed.data, dropped: [] } : salvageKnownFields(upgraded);
}

/** The read reports the loss. The upgrade write-back salvages the same blob
 *  again under the lock through salvageUpgraded() and stays silent, so one
 *  stored blob warns once. The upgraded blob is always an object stamped with
 *  the current version, so a failed parse always has a dropped key behind it. */
function salvageReported(raw: unknown): { settings: Settings; dropped: string[] } {
  const salvaged = salvageUpgraded(raw);
  if (salvaged.dropped.length > 0) {
    logWarning(
      "Settings failed validation; salvaged valid fields",
      `dropped ${salvaged.dropped.join(", ")}`,
    );
  }
  return salvaged;
}

export function salvageSettings(raw: unknown): Settings {
  return salvageReported(raw).settings;
}

export interface SettingsRecord {
  /** Decoded through the known fields, whatever version wrote the blob. */
  settings: Settings;

  /** Above SETTINGS_VERSION: a newer build wrote the blob, and this build must not write it back. */
  storedVersion: number;

  /** Top-level keys whose stored value was lost in whole or in part: unknown to this build, or failing the schema (`perProvider` names a provider entry salvaged away). */
  dropped: string[];
}

/** The one decoder. A newer build's blob stays readable through its known
 *  fields, so credentials and playback keep working. */
function decodeStored(raw: unknown): SettingsRecord {
  if (raw === null) {
    return { settings: DEFAULT_SETTINGS, storedVersion: SETTINGS_VERSION, dropped: [] };
  }
  const storedVersion = peekSchemaVersion(raw);
  if (storedVersion > SETTINGS_VERSION) return { ...salvageKnownFields(raw), storedVersion };
  return { ...salvageReported(raw), storedVersion };
}

export async function readSettingsRecord(): Promise<SettingsRecord> {
  const item = await activeItem();
  const record = decodeStored(await item.getValue());
  if (record.storedVersion < SETTINGS_VERSION) persistUpgradeOnce();
  return record;
}

export async function getSettings(): Promise<Settings> {
  return (await readSettingsRecord()).settings;
}

// One in-flight write-back at a time: every read of an old blob would
// otherwise queue its own. Re-reads under the lock, since a write may have
// landed (or a newer blob synced in) since the read that scheduled this.
let upgradeWriteBack: Promise<void> | null = null;
function persistUpgradeOnce(): void {
  if (upgradeWriteBack !== null) return;
  upgradeWriteBack = enqueueWrite(async () => {
    const item = await activeItem();
    const raw = await item.getValue();
    if (raw === null || peekSchemaVersion(raw) >= SETTINGS_VERSION) return;
    await item.setValue(salvageUpgraded(raw).settings);
  })
    .catch((error) => logWarning("Writing back upgraded settings failed", error))
    .finally(() => {
      upgradeWriteBack = null;
    });
}

// Web Locks, not an in-memory chain: the popup and the service worker are
// separate JS contexts sharing one extension origin. Grants are FIFO, so one
// lock also serializes within a context; one name per independent store keeps
// unrelated writers apart.
//   Web Locks since Chrome 69 / Firefox 96  -> below the manifest floors in wxt.config.ts
export function withLock<T>(name: string, operation: () => Promise<T>): Promise<T> {
  return navigator.locks.request(name, operation) as Promise<T>;
}

export function enqueueWrite<T>(operation: () => Promise<T>): Promise<T> {
  return withLock("cloud-speech-settings-write", operation);
}

/** Callers hold the write lock. The two refusals every writer makes, as late
 *  as it can before its write: SettingsNewerError, so no writer here can
 *  downgrade another device's settings, and the claim's reason once a later
 *  claim on the same subject superseded it, so it never lands after its
 *  successor. */
async function readForWrite(claim: Claim) {
  const item = await activeItem();
  const record = decodeStored(await item.getValue());
  if (record.storedVersion > SETTINGS_VERSION) throw new SettingsNewerError(record.storedVersion);
  claim.signal.throwIfAborted();
  return { item, current: record.settings };
}

/** The settings write. Every writer below takes the caller's `claim` on its
 *  subject (a Slot in the popup, the validation slot in the background); there
 *  is no claim-free form, and NEVER_SUPERSEDED (lib/messaging/slot.ts) is the
 *  claim for a write nothing can supersede. The updater sees the fresh
 *  settings under the lock, so a patch that depends on prior state
 *  (credential maps, favorites toggles, anything computed before an `await`)
 *  is computed from what is stored, not from a snapshot. */
export function updateSettingsWith(
  claim: Claim,
  updater: (current: Settings) => Partial<Settings>,
): Promise<Settings> {
  return enqueueWrite(async () => {
    const { item, current } = await readForWrite(claim);
    const next = SettingsSchema.parse({ ...current, ...updater(current) });
    await item.setValue(next);
    return next;
  });
}

/** One slot: the settings from before the last import. */
interface SettingsBackup {
  /** ISO 8601 */
  savedAt: string;

  /** The settings the import replaced; a restore puts them back in place of the current ones. */
  settings: Settings;
}

/** LOCAL on purpose: the snapshot is this device's undo, not shared state. */
const backupSlotItem = storage.defineItem<SettingsBackup | null>("local:importBackup", {
  fallback: null,
});

/** Read and watch only: the slot moves through the three backup writers below, under the lock. */
export const importBackupItem: Pick<typeof backupSlotItem, "getValue" | "watch"> = backupSlotItem;

/** Snapshot and replacement happen under one lock, so no other write can
 *  land between them. */
export function setSettingsWithBackup(
  claim: Claim,
  compute: (current: Settings) => Settings,
  now: Date,
): Promise<Settings> {
  return enqueueWrite(async () => {
    const { item, current } = await readForWrite(claim);
    // A failed import (sync quota) must not cost the user their restore
    // point: parse before touching the slot, and put the previous snapshot
    // back on failure.
    const next = SettingsSchema.parse(compute(current));
    const previous = await importBackupItem.getValue();
    // The snapshot is the first write; a claim superseded during the read above must not reach it.
    claim.signal.throwIfAborted();
    await backupSlotItem.setValue({ savedAt: now.toISOString(), settings: current });
    try {
      await item.setValue(next);
    } catch (error) {
      try {
        await backupSlotItem.setValue(previous);
      } catch {
        // Best effort: the original write error is the one worth surfacing.
      }
      throw error;
    }
    return next;
  });
}

/** A snapshot that salvages to nothing is cleared without restoring: pure
 *  defaults over real settings would be worse than refusing. One from a newer
 *  build rejects with SettingsNewerError and keeps the slot. */
export function restoreSettingsBackup(claim: Claim): Promise<Settings | null> {
  return enqueueWrite(async () => {
    const backup = await importBackupItem.getValue();
    if (backup === null) return null;
    const { patch } = salvageSettingsPatch(upgradeSettingsBlob(backup.settings));
    if (Object.keys(patch).length === 0) {
      // Clearing a corrupt snapshot is a mutation before any settings read, so the claim is checked here too.
      claim.signal.throwIfAborted();
      await backupSlotItem.removeValue();
      return null;
    }
    const restored = SettingsSchema.parse({ ...DEFAULT_SETTINGS, ...patch });
    const { item } = await readForWrite(claim);
    await item.setValue(restored);
    await backupSlotItem.removeValue();
    return restored;
  });
}

/** The slot holds plaintext credentials, so wiping keys off this machine must
 *  be able to include it. */
export function discardSettingsBackup(claim: Claim): Promise<void> {
  return enqueueWrite(async () => {
    claim.signal.throwIfAborted();
    await backupSlotItem.removeValue();
  });
}

/** Delivers the stored record on subscribe, then after every change. Adopting
 *  the synced copy over an empty local area touches only the flag, so the flag
 *  is watched too. The read on subscribe is a read like any other, so a change
 *  that lands while it is in flight wins over it the same way. */
export interface SettingsRecordWatcher {
  /** Only the newest read's outcome arrives: one a later change overtook, or in flight at unsubscribe, delivers nothing, not even its failure. */
  onRecord: (record: SettingsRecord) => void;

  /** A read that fails here has no caller to reject to; this is the one place it is reported from. */
  onReadFailure?: (error: unknown) => void;
}

export function watchSettingsRecord({
  onRecord,
  onReadFailure = (error) => logWarning("Reading settings for a watcher failed", error),
}: SettingsRecordWatcher): () => void {
  let reads = 0;
  const read = () => {
    const current = ++reads;
    readSettingsRecord().then(
      (record) => {
        if (current === reads) onRecord(record);
      },
      (error) => {
        if (current === reads) onReadFailure(error);
      },
    );
  };
  const unwatch = watchSettingsChanges(read);
  read();
  return () => {
    reads++;
    unwatch();
  };
}

export function watchSettings(callback: (settings: Settings) => void): () => void {
  return watchSettingsRecord({ onRecord: (record) => callback(record.settings) });
}

/** Fires when a change lands, before anything is read, for a consumer that
 *  orders events itself and reads on its own schedule. */
export function watchSettingsChanges(callback: () => void): () => void {
  const unwatchSync = settingsSyncItem.watch(callback);
  const unwatchLocal = settingsLocalItem.watch(callback);
  const unwatchFlag = syncEnabledItem.watch(callback);
  return () => {
    unwatchSync();
    unwatchLocal();
    unwatchFlag();
  };
}

/** Callers hold the write lock. The flag flips before this device's copy goes,
 *  so a reader under the lock finds the settings in one area or the other,
 *  never in neither. */
async function adoptSyncedCopy(claim: Claim): Promise<void> {
  claim.signal.throwIfAborted();
  await syncFlagItem.setValue(true);
  await settingsLocalItem.removeValue();
}

/** Callers hold the write lock. Copy into the target area, flip the flag, then
 *  clear the source, so no step leaves the settings in neither area; the claim
 *  is checked before the copy and before the flip, the step that commits the
 *  move.
 *
 *  superseded before the copy  -> stops; the source alone holds the settings and its flag still decides what is read
 *  superseded before the flip  -> stops; both areas hold the settings and the flag on the source decides what is read
 *  superseded after the flip   -> completes, source removal included, so a successor reading the flag under this lock sees the move whole
 */
async function moveSettings(claim: Claim, enabled: boolean): Promise<void> {
  const from = enabled ? settingsLocalItem : settingsSyncItem;
  const to = enabled ? settingsSyncItem : settingsLocalItem;
  const value = await from.getValue();

  if (value !== null) {
    claim.signal.throwIfAborted();
    await to.setValue(value);
  }

  claim.signal.throwIfAborted();
  await syncFlagItem.setValue(enabled);

  if (value !== null) await from.removeValue();
}

/** Moving a blob is lossless at any version, so the only version guard is on
 *  the one path that overwrites.
 *
 *  enabling over a synced copy a newer build wrote  -> SettingsNewerError
 *  `adoptRemote` (enabling only)                    -> keeps the existing synced copy instead of overwriting it with this device's settings
 *  `claim` superseded by a later claim on the switch -> refuses with its reason before the copy or the flip, as updateSettingsWith does; a move whose flag has flipped completes
 */
export function setSyncEnabled(
  claim: Claim,
  enabled: boolean,
  opts?: { adoptRemote?: boolean },
): Promise<void> {
  return enqueueWrite(async () => {
    const current = await syncEnabledItem.getValue();
    if (current === enabled) return;

    if (enabled) {
      // The synced copy can vanish between the popup's conflict prompt and
      // this call (another device turned sync off); adopting nothing would
      // delete the only remaining settings, so fall through to the copy.
      const remote = await settingsSyncItem.getValue();
      if (remote !== null && opts?.adoptRemote) {
        await adoptSyncedCopy(claim);
        return;
      }

      const remoteVersion = peekSchemaVersion(remote);
      if (remote !== null && remoteVersion > SETTINGS_VERSION) {
        throw new SettingsNewerError(remoteVersion);
      }
    }

    await moveSettings(claim, enabled);
  });
}

/** For a click on the popup's sync switch: the flag, the synced copy, and
 *  the stored local copy, read under the write lock so a move still landing
 *  is seen finished or stopped, never halfway. `local` is what an enable
 *  uploads, so the conflict check compares the synced copy against it and
 *  not against the popup's displayed record, which lags a write from another
 *  context until the watcher delivers it. A newer stored version always
 *  counts as a conflict: its salvaged fields cannot show what the blob
 *  carries. */
export function peekSyncedSettings(): Promise<{
  syncEnabled: boolean;
  remote: SettingsRecord | null;
  local: Settings;
}> {
  return enqueueWrite(async () => {
    const syncEnabled = await syncEnabledItem.getValue();
    const raw = await settingsSyncItem.getValue();
    const local = decodeStored(await settingsLocalItem.getValue()).settings;
    return { syncEnabled, remote: raw === null ? null : decodeStored(raw), local };
  });
}

/** Chrome's per-item quota for `storage.sync`. */
export const SYNC_QUOTA_BYTES_PER_ITEM = 8192;

/** Chrome counts key length plus the serialized value in UTF-8 bytes (CJK
 *  settings are about 3x their UTF-16 length). Only for the warning before
 *  enabling sync; the write itself is the authority. */
export function estimateSyncSizeBytes(settings: Settings): number {
  return "settings".length + new TextEncoder().encode(JSON.stringify(settings)).length + 64;
}
