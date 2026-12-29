// mp3-dummy ships no types: one CommonJS function, `module.exports = (duration) => ArrayBuffer`.
declare module "mp3-dummy" {
  /** Silence lasting `seconds`, encoded by lamejs at 128 kbps mono, as the MP3 file's bytes. */
  function generate(seconds: number): ArrayBuffer;
  export = generate;
}
