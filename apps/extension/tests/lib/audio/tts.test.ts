import { describe, expect, it, vi } from "vitest";
import { bytesToDataUri, concatBytes, mapWithConcurrency } from "@/lib/audio/tts";
import { ProviderHttpError } from "@/lib/messaging/provider-http";
import { SlotAbortError } from "@/lib/messaging/slot";

describe("concatBytes", () => {
  it("concatenates chunks in order", () => {
    const result = concatBytes([new Uint8Array([1, 2]), new Uint8Array([]), new Uint8Array([3])]);
    expect([...result]).toEqual([1, 2, 3]);
  });
});

describe("bytesToDataUri", () => {
  // uint8array-extras spread 65,535 bytes into one String.fromCodePoint call, which overflowed the
  // stack of 64-bit Chrome's extension service worker on every read past 64 KB of audio.
  it.each([
    ["two bytes", 2],
    ["more bytes than the call that overflowed the service worker", 200_003],
    ["a long article's audio", 5 * 1024 * 1024 + 1],
  ])("encodes %s byte for byte", (_, length) => {
    const bytes = Uint8Array.from({ length }, (_, i) => (i * 7919) % 256);

    expect(bytesToDataUri(bytes, "mp3")).toBe(
      `data:audio/mp3;base64,${Buffer.from(bytes).toString("base64")}`,
    );
  });
});

describe("mapWithConcurrency", () => {
  it("starts the next item only as one finishes, and returns results in input order whatever the finishing order", async () => {
    const started: string[] = [];
    const finish = new Map<string, () => void>();
    const run = mapWithConcurrency(
      ["a", "b", "c", "d"],
      2,
      (item) =>
        new Promise<string>((resolve) => {
          started.push(item);
          finish.set(item, () => resolve(item.toUpperCase()));
        }),
    );

    await vi.waitFor(() => expect(started).toEqual(["a", "b"]));
    finish.get("b")?.();
    await vi.waitFor(() => expect(started).toEqual(["a", "b", "c"]));
    finish.get("c")?.();
    await vi.waitFor(() => expect(started).toEqual(["a", "b", "c", "d"]));
    finish.get("d")?.();
    finish.get("a")?.();

    await expect(run).resolves.toEqual(["A", "B", "C", "D"]);
  });

  it("starts no further item once the signal aborts and rejects with the abort reason", async () => {
    const controller = new AbortController();
    const reason = new SlotAbortError("superseded");
    const started: number[] = [];

    const run = mapWithConcurrency(
      [1, 2, 3, 4],
      1,
      async (n) => {
        started.push(n);
        if (n === 2) controller.abort(reason);
        return n;
      },
      controller.signal,
    );

    await expect(run).rejects.toBe(reason);
    expect(started).toEqual([1, 2]);
  });

  it("starts no further item once one fails, rejects with that failure, and leaves the caller's signal alone", async () => {
    const controller = new AbortController();
    const failure = new ProviderHttpError("openai", "synthesis", 401);
    const started: string[] = [];
    let finishSlow = (): void => {};
    const slow = new Promise<void>((resolve) => {
      finishSlow = resolve;
    });

    const run = mapWithConcurrency(
      ["fail", "slow", "x", "y"],
      2,
      async (item) => {
        started.push(item);
        if (item === "fail") throw failure;
        await slow;
        return item;
      },
      controller.signal,
    );

    await expect(run).rejects.toBe(failure);
    finishSlow();
    // The slow worker's loop has no handle and is microtask-only once its item settles: one
    // macrotask drains it, so a failure that left the shared signal unaborted would have started
    // "x" by now.
    await new Promise((r) => setTimeout(r, 0));
    expect(started).toEqual(["fail", "slow"]);
    expect(controller.signal.aborted).toBe(false);
  });

  it("starts nothing and rejects with the reason when the signal is already aborted", async () => {
    const controller = new AbortController();
    const reason = new SlotAbortError("released");
    controller.abort(reason);
    const fn = vi.fn(async (n: number) => n);

    await expect(mapWithConcurrency([1, 2], 2, fn, controller.signal)).rejects.toBe(reason);
    expect(fn).not.toHaveBeenCalled();
  });
});
