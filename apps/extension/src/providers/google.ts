import { PROVIDER_COLORS } from "@cloud-speech/constants";
import { base64ToUint8Array } from "uint8array-extras";
import { z } from "zod";
import { concatBytes, mapWithConcurrency } from "@/lib/audio/tts";
import {
  NO_AUDIO_DETAIL,
  ProviderHttpError,
  providerHttpError,
} from "@/lib/messaging/provider-http";
import { chunkText, isSSML, stripSsmlTags, utf8ByteLength } from "@/lib/text/text";
import {
  type ChunkBudget,
  DEFAULT_RANGES,
  effectiveFormat,
  FORMAT_MP3,
  FORMAT_OGG_OPUS,
  type NormalizedVoiceDraft,
  NormalizedVoiceSchema,
  normalizeGender,
  positiveInteger,
  type SynthResult,
  type TtsProvider,
} from "./types";

// The v1 REST surface; the API key rides in the X-Goog-Api-Key header on every call.
const API_BASE = "https://texttospeech.googleapis.com/v1";

// The four fields NormalizedVoiceDraft needs; the rest of each voice resource is dropped unread.
const VoicesResponseSchema = z.object({
  voices: z.array(
    z.object({
      name: z.string(),
      languageCodes: z.array(z.string()),
      ssmlGender: z.string().optional(),
      naturalSampleRateHertz: z.number().optional(),
    }),
  ),
});

// `audioContent` is optional so a 2xx without it is reported as no audio, not as a malformed response.
const SynthesizeResponseSchema = z.object({
  audioContent: z.string().optional(),
});

/** Gemini-TTS voices are bare names ("Achernar"); classic ones embed a locale. */
function isGeminiVoice(name: string): boolean {
  return !/^[a-z]{2,3}-/i.test(name);
}

/** Chirp 3 HD ("en-US-Chirp3-HD-Achernar") is its own family apart from Chirp HD ("en-US-Chirp-HD-D"):
 *  it needs the Vertex AI API enabled, so an availability scan samples it separately. */
export function modelFromVoiceName(name: string): string {
  if (isGeminiVoice(name)) return "gemini";
  const lower = name.toLowerCase();
  if (/chirp[\s-]?3/.test(lower)) return "chirp3";
  if (lower.includes("chirp")) return "chirp";
  if (lower.includes("neural2")) return "neural2";
  if (lower.includes("wavenet")) return "wavenet";
  return "standard";
}

// Families that 400 on a pitch parameter instead of ignoring it, even at the neutral value.
const NO_PITCH_VOICE = /chirp|journey|studio|news|casual|polyglot/i;

// Families that 400 on an ssml input instead of ignoring the markup.
const NO_SSML_VOICE = /chirp|journey/i;

// The same rule by model family, for capability questions asked without a voice.
const NO_PITCH_MODELS = new Set(["chirp", "chirp3", "gemini"]);

// By model the two refusals coincide, so one set answers both questions.
const NO_SSML_MODELS = NO_PITCH_MODELS;

// Google's Gemini limit is 4000 BYTES, so the margin is measured in UTF-8 bytes, not UTF-16 code units.
const GEMINI_BUDGET: ChunkBudget = { limit: positiveInteger(3800), sizeOf: utf8ByteLength };

// The classic limit is 5000 bytes, under the same margin.
const CLASSIC_BUDGET: ChunkBudget = { limit: positiveInteger(4800), sizeOf: utf8ByteLength };

/** Google Cloud TTS by API key; the one provider whose chunk budgets count UTF-8 bytes, not characters. */
export const google: TtsProvider = {
  id: "google",
  labelKey: "providers.google.name",
  color: PROVIDER_COLORS.google,

  credentialSchema: [
    {
      key: "apiKey",
      labelKey: "providers.google.apiKey",
      placeholder: "AIza...",
      type: "password",
      hintPattern: /^AIza/,
      hintKey: "settings.hint_key_shape",
    },
  ],

  models: [
    { value: "standard", labelKey: "models.standard" },
    { value: "wavenet", labelKey: "models.wavenet" },
    { value: "neural2", labelKey: "models.neural2" },
    { value: "chirp", labelKey: "models.chirp" },
    { value: "chirp3", labelKey: "models.chirp3" },
    { value: "gemini", labelKey: "models.gemini" },
  ],

  audioFormats: [FORMAT_MP3, FORMAT_OGG_OPUS],

  limits: {
    // The voice names the family, as synthesize decides it: a Gemini voice is a Gemini request
    // whatever model the selection records.
    chunkBudget: (voice) => (isGeminiVoice(voice.id) ? GEMINI_BUDGET : CLASSIC_BUDGET),
    concurrency: 4,
  },

  async fetchVoices(credentials, signal) {
    const response = await fetch(`${API_BASE}/voices`, {
      // Header auth keeps the key out of URLs (logs, referrers, history).
      headers: { "X-Goog-Api-Key": credentials.apiKey ?? "" },
      signal,
    });
    if (!response.ok) throw await providerHttpError("google", "voices", response);

    const parsed = VoicesResponseSchema.parse(await response.json());
    return parsed.voices.map((voice) =>
      NormalizedVoiceSchema.parse({
        id: voice.name,
        providerId: "google",
        displayName: voice.name,
        languageCodes: voice.languageCodes,
        gender: normalizeGender(voice.ssmlGender),
        models: [modelFromVoiceName(voice.name)],
        sampleRate: voice.naturalSampleRateHertz,
      } satisfies NormalizedVoiceDraft),
    );
  },

  async synthesize(args): Promise<SynthResult> {
    // Classic voices embed their locale ("en-US-Neural2-A"); Gemini voices are bare star names
    // ("Achernar"), so never guess a locale from those.
    const gemini = isGeminiVoice(args.voiceId);
    const nameDerived = args.voiceId.split("-").slice(0, 2).join("-");
    const languageCode =
      args.language ?? (/^[a-z]{2,3}-[A-Za-z0-9]+$/.test(nameDerived) ? nameDerived : "en-US");
    const budget = this.limits.chunkBudget({ id: args.voiceId }, args.model);
    const chunks = chunkText(args.text, budget.limit, budget.sizeOf);
    const format = effectiveFormat(this.audioFormats, args.encoding, chunks.length);

    // Only prosody values that differ from neutral are sent: restrictive families (Chirp, Journey,
    // Studio) 400 on the mere presence of an unsupported parameter.
    const audioConfig: Record<string, unknown> = {
      audioEncoding: format.id === FORMAT_OGG_OPUS.id ? "OGG_OPUS" : "MP3",
    };
    if (!gemini) {
      if (args.speed !== 1) audioConfig.speakingRate = args.speed;
      if (args.pitch !== 0 && !NO_PITCH_VOICE.test(args.voiceId)) audioConfig.pitch = args.pitch;
      if (args.volumeGainDb !== 0) audioConfig.volumeGainDb = args.volumeGainDb;
    }

    // Gemini-TTS voices require the synthesis model alongside the voice name.
    const voice = gemini
      ? { languageCode, name: args.voiceId, model_name: "gemini-2.5-flash-tts" }
      : { languageCode, name: args.voiceId };

    const synthesizeChunk = async (chunk: string): Promise<Uint8Array> => {
      const ssml = isSSML(chunk);
      const asSsml = ssml && !NO_SSML_VOICE.test(args.voiceId) && !gemini;
      // SSML reaching a plain-text-only voice must be stripped, or the markup gets spoken aloud.
      const text = ssml && !asSsml ? stripSsmlTags(chunk) : chunk;
      const response = await fetch(`${API_BASE}/text:synthesize`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Goog-Api-Key": args.credentials.apiKey ?? "",
        },
        signal: args.signal,
        body: JSON.stringify({ input: asSsml ? { ssml: text } : { text }, voice, audioConfig }),
      });
      if (!response.ok) {
        throw await providerHttpError("google", { operation: "synthesis", text }, response);
      }
      const parsed = SynthesizeResponseSchema.parse(await response.json());
      const bytes = base64ToUint8Array(parsed.audioContent ?? "");
      // Zero bytes would play as silence; name the empty answer instead.
      if (bytes.byteLength === 0) {
        throw new ProviderHttpError("google", "synthesis", response.status, NO_AUDIO_DETAIL, text);
      }
      return bytes;
    };
    const byteChunks = await mapWithConcurrency(
      chunks,
      this.limits.concurrency,
      synthesizeChunk,
      args.signal,
      this,
    );

    return {
      bytes: concatBytes(byteChunks),
      mimeType: format.mimeType,
      extension: format.extension,
    };
  },

  supportsSpeed(voice, model) {
    // speakingRate is only sent on the non-Gemini path (see synthesize).
    if (voice && isGeminiVoice(voice.id)) return false;
    return model !== "gemini";
  },
  supportsPitch(voice, model) {
    if (voice && (NO_PITCH_VOICE.test(voice.id) || isGeminiVoice(voice.id))) return false;
    return !NO_PITCH_MODELS.has(model);
  },
  supportsVolume(voice, model) {
    if (voice && isGeminiVoice(voice.id)) return false;
    return model !== "gemini";
  },
  supportsStyle() {
    return false;
  },
  supportsSSML(voice, model) {
    if (voice && (NO_SSML_VOICE.test(voice.id) || isGeminiVoice(voice.id))) return false;
    return !NO_SSML_MODELS.has(model);
  },
  ranges() {
    return {
      ...DEFAULT_RANGES,
      speed: { min: 0.25, max: 4, default: 1, step: 0.05 },
    };
  },

  describeError(error) {
    if (!(error instanceof ProviderHttpError)) return undefined;
    // SERVICE_DISABLED: a Gemini voice on a project without the Vertex AI ("Agent Platform") API,
    // or a fresh key before the TTS API is on. The body names the API and links its console page.
    const disabled = API_DISABLED.exec(error.detail);
    if (disabled?.[1]) {
      return {
        kind: "api_disabled",
        feature: disabled[1],
        actionUrl: CONSOLE_URL.exec(error.detail)?.[0],
      };
    }
    // BILLING_DISABLED: the same account-side switch, with its own page.
    if (/requires billing to be enabled/i.test(error.detail)) {
      return {
        kind: "api_disabled",
        messageKey: "errors.billing_disabled_message",
        actionUrl: CONSOLE_URL.exec(error.detail)?.[0],
      };
    }
    // A malformed or expired key is a 400, not a 401.
    if (/API key (?:not valid|expired)/i.test(error.detail)) return { kind: "key_rejected" };
    return undefined;
  },
};

// Google's SERVICE_DISABLED detail; the capture is the API's name as the body spells it.
const API_DISABLED =
  /([A-Z][A-Za-z0-9 -]*?) has not been used in project \S+ before or it is disabled/;

// The console link in the detail, cut before the sentence punctuation that follows it.
const CONSOLE_URL =
  /https:\/\/console\.(?:developers|cloud)\.google\.com\/[^\s)]+?(?=[.,;)]*(?:\s|$))/;
