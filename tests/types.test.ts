import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Outline, Scene, Script } from "../src/types.js";
import { assertSafeJobId, timestampJobId } from "../src/ids.js";

describe("Scene", () => {
  it("accepts safe ids", () => {
    const scene = Scene.parse({
      id: "intro_card-1",
      kind: "title_card",
      narration: "Welcome.",
    });
    assert.equal(scene.id, "intro_card-1");
  });

  it("rejects ids that could escape a directory", () => {
    assert.throws(() =>
      Scene.parse({
        id: "../etc/passwd",
        kind: "title_card",
        narration: "Nope.",
      }),
    );
  });
});

describe("Script and Outline", () => {
  it("parses a minimal valid script", () => {
    const script = Script.parse({
      title: "CRM",
      audience: "AEs",
      learningObjectives: ["Log in"],
      scenes: [{ id: "open", kind: "title_card", narration: "Hello." }],
    });
    assert.equal(script.scenes.length, 1);
  });

  it("defaults outline duration", () => {
    const outline = Outline.parse({
      title: "CRM",
      audience: "AEs",
      learningObjectives: ["Log in"],
    });
    assert.equal(outline.durationMinutes, 3);
  });
});

describe("job ids", () => {
  it("accepts the same character class as scene ids", () => {
    assert.equal(assertSafeJobId("crm-onboarding__abc123"), "crm-onboarding__abc123");
    assert.match(timestampJobId(new Date("2026-12-30T02:45:00.000Z")), /^[a-z0-9_-]+$/i);
  });

  it("rejects path traversal", () => {
    assert.throws(() => assertSafeJobId("../../x"), /Invalid job id/);
    assert.throws(() => assertSafeJobId("job/id"), /Invalid job id/);
  });
});
