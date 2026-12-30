import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { isSynthesiaConfigured } from "../src/config.js";
import { assertScriptReadyToRender } from "../src/preflight.js";
import { renderAvatarSegment } from "../src/providers/synthesia.js";
import { scriptwriterSystemPrompt, stripCodeFence } from "../src/scriptwriter.js";
import { truncateErrorText } from "../src/providers/http.js";
import type { Script } from "../src/types.js";

const titleOnly: Script = {
  title: "CRM",
  audience: "AEs",
  learningObjectives: ["Log in"],
  scenes: [{ id: "open", kind: "title_card", narration: "Hello." }],
};

describe("Synthesia gate", () => {
  it("is off unless explicitly configured", () => {
    assert.equal(isSynthesiaConfigured(), false);
  });

  it("refuses avatar scenes when Synthesia is off", () => {
    const script: Script = {
      ...titleOnly,
      scenes: [{ id: "talk", kind: "avatar", narration: "Hello." }],
    };
    assert.throws(() => assertScriptReadyToRender(script), /Synthesia is not enabled/);
  });

  it("does not call the Synthesia API when disabled", async () => {
    await assert.rejects(
      () => renderAvatarSegment("Hello", "Title", "/tmp/should-not-write.mp4"),
      /Synthesia is disabled/,
    );
  });

  it("omits avatar scenes from the scriptwriter prompt when disabled", () => {
    const prompt = scriptwriterSystemPrompt(false);
    assert.match(prompt, /Do not use avatar scenes/);
    assert.doesNotMatch(prompt, /"avatar"/);
  });
});

describe("render preflight", () => {
  it("allows a title-card-only script", () => {
    assert.doesNotThrow(() => assertScriptReadyToRender(titleOnly));
  });

  it("fails before rendering when a screen-capture scene has no asset", () => {
    const script: Script = {
      ...titleOnly,
      scenes: [{ id: "ui", kind: "screen_capture", narration: "Click Save." }],
    };
    assert.throws(() => assertScriptReadyToRender(script), /need assetPath/);
  });
});

describe("helpers", () => {
  it("strips a markdown fence from model output", () => {
    assert.equal(stripCodeFence("```json\n{\"ok\":true}\n```"), "{\"ok\":true}");
  });

  it("truncates provider error bodies", () => {
    const long = "x".repeat(600);
    const truncated = truncateErrorText(long);
    assert.equal(truncated.endsWith("…"), true);
    assert.equal(truncated.length, 501);
  });
});
