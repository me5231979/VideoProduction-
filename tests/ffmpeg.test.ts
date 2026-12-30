import assert from "node:assert/strict";
import path from "node:path";
import { describe, it } from "node:test";
import {
  assertMediaTools,
  ffmpegPath,
  ffprobePath,
  makeTitleCard,
  probeDuration,
} from "../src/compose/ffmpeg.js";
import { withTempDir } from "./helpers.js";

describe("bundled media tools", () => {
  it("resolves ffmpeg and ffprobe from npm packages, not PATH", () => {
    assert.match(ffmpegPath, /ffmpeg/);
    assert.match(ffprobePath, /ffprobe/);
    assert.equal(ffmpegPath.includes("node_modules"), true);
    assert.equal(ffprobePath.includes("node_modules"), true);
  });

  it("runs both binaries before any paid work", async () => {
    await assertMediaTools();
  });

  it("probes duration with the bundled ffprobe", async () => {
    await withTempDir("ffmpeg-", async (dir) => {
      const out = path.join(dir, "card.mp4");
      await makeTitleCard("Hello", "World", 1, out, { width: 640, height: 360 });
      const duration = await probeDuration(out);
      assert.ok(duration >= 0.9 && duration <= 1.2, `unexpected duration ${duration}`);
    });
  });
});
