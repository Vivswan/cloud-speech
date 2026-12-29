import memoize from "memoize";
import generate from "mp3-dummy";

// The audio every fake reply carries: mp3-dummy encodes silence with lamejs (mono, 44.1 kHz, 128 kbps). The encoder
// takes about 13 ms per second of audio. Each duration is encoded once and answered from memory after, so the fake
// server's audioSeconds setter warms it and no reply pays for it. mp3-dummy drops the encoder's flush, so a file
// runs up to about 31 ms short.

/** Silence lasting `seconds` (up to about 31 ms short); the same bytes for the same length. */
export const silentMp3 = memoize(
  (seconds: number): Uint8Array => new Uint8Array(generate(seconds)),
);
