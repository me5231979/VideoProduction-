import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildSrt, type SceneTiming } from "../src/compose/captions.js";
import type { Script } from "../src/types.js";

const script: Script = {
  title: "CRM",
  audience: "AEs",
  learningObjectives: ["Log in"],
  scenes: [
    {
      id: "open",
      kind: "title_card",
      narration: "Welcome to the CRM. Let's get started.",
    },
    {
      id: "dash",
      kind: "title_card",
      narration: "This is the dashboard.",
    },
  ],
};

describe("buildSrt", () => {
  it("splits narration across each scene window", () => {
    const timings: SceneTiming[] = [
      { sceneId: "open", startSec: 0, endSec: 4 },
      { sceneId: "dash", startSec: 4, endSec: 7 },
    ];
    const srt = buildSrt(script, timings);
    assert.match(srt, /^1\n00:00:00,000 --> 00:00:02,000\nWelcome to the CRM\.\n/);
    assert.match(srt, /2\n00:00:02,000 --> 00:00:04,000\nLet's get started\.\n/);
    assert.match(srt, /3\n00:00:04,000 --> 00:00:07,000\nThis is the dashboard\.\n/);
  });

  it("formats timestamps past one hour", () => {
    const timings: SceneTiming[] = [
      { sceneId: "open", startSec: 3661.5, endSec: 3663 },
      { sceneId: "dash", startSec: 3663, endSec: 3664 },
    ];
    const srt = buildSrt(script, timings);
    assert.match(srt, /01:01:01,500 --> 01:01:02,250/);
  });
});
