import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile, rename } from "node:fs/promises";
import path from "node:path";
import { config, isSynthesiaConfigured, requireKey } from "./config.js";
import { writeScript } from "./scriptwriter.js";
import { renderAvatarSegment } from "./providers/synthesia.js";
import { narrate } from "./providers/elevenlabs.js";
import {
  assertMediaTools,
  concatSegments,
  makeTitleCard,
  muxAudioOver,
  probeDuration,
} from "./compose/ffmpeg.js";
import { burnInCaptions, writeSrt } from "./compose/captions.js";
import { saveToDesktop } from "./storage/desktop.js";
import { assertSafeJobId, timestampJobId } from "./ids.js";
import { assertScriptReadyToRender } from "./preflight.js";
import { Outline, Script, type Script as ScriptT } from "./types.js";

export interface ProduceOptions {
  outline: Outline;
  jobId?: string;
  script?: ScriptT;
  scriptPath?: string;
  reuseExistingScript?: boolean;
  saveToDesktopOnFinish?: boolean;
  burnCaptions?: boolean;
}

export interface ProduceResult {
  jobId: string;
  /** True when it holds watermarked avatar scenes from Synthesia's test mode. */
  isTest: boolean;
  scriptPath: string;
  finalVideoPath: string;
  srtPath?: string;
  desktopPath?: string;
}

export async function produceVideo(opts: ProduceOptions): Promise<ProduceResult> {
  // Fail before Claude, Synthesia, or ElevenLabs if composition cannot finish.
  await assertMediaTools();

  const jobId = assertSafeJobId(opts.jobId ?? timestampJobId());
  const workDir = path.join(config.WORK_DIR, jobId);
  const segmentsDir = path.join(workDir, "segments");
  await mkdir(segmentsDir, { recursive: true });
  await mkdir(config.OUTPUT_DIR, { recursive: true });

  const scriptPath = path.join(workDir, "script.json");
  const script = await resolveScript({
    outline: opts.outline,
    provided: opts.script,
    providedPath: opts.scriptPath,
    existingPath: scriptPath,
    reuseExisting: opts.reuseExistingScript !== false,
    jobId,
  });
  await writeFile(scriptPath, JSON.stringify(script, null, 2));

  // Avatar / asset / key checks happen before any paid render.
  assertScriptReadyToRender(script);

  // Test mode only marks avatar scenes. A test gets its own file name, so it
  // never sits where the real video belongs.
  const isTest =
    isSynthesiaConfigured() &&
    config.SYNTHESIA_TEST_MODE &&
    script.scenes.some((s) => s.kind === "avatar");
  const fileName = isTest ? `${jobId}__TEST.mp4` : `${jobId}.mp4`;
  if (isTest) log(`[${jobId}] TEST run: avatar scenes will be watermarked`);

  log(`[${jobId}] rendering ${script.scenes.length} scene(s)`);
  const segmentPaths: string[] = [];
  for (const [index, scene] of script.scenes.entries()) {
    const stem = `${index.toString().padStart(3, "0")}_${scene.id}`;
    const segPath = path.join(segmentsDir, `${stem}.mp4`);
    log(`  scene ${stem} (${scene.kind})`);

    if (scene.kind === "avatar") {
      await renderAvatarSegment(scene.narration, `${script.title} — ${scene.id}`, segPath);
    } else if (scene.kind === "title_card") {
      const duration = scene.durationHintSec ?? 4;
      await makeTitleCard(script.title, scene.onScreenText ?? "", duration, segPath);
    } else if (scene.kind === "screen_capture" || scene.kind === "broll") {
      if (!scene.assetPath) {
        throw new Error(
          `Scene ${scene.id} (${scene.kind}) needs assetPath pointing to a local MP4. ` +
            `Record/source it and re-run, or pre-populate it on the script before pipeline run.`,
        );
      }
      const audioPath = path.join(segmentsDir, `${stem}.mp3`);
      await narrate({ text: scene.narration, destPath: audioPath });
      await muxAudioOver(scene.assetPath, audioPath, segPath);
    }

    const dur = await probeDuration(segPath);
    log(`    -> ${segPath} (${dur.toFixed(1)}s)`);
    segmentPaths.push(segPath);
  }

  log(`[${jobId}] composing final video`);
  const finalPath = path.join(config.OUTPUT_DIR, fileName);
  await concatSegments(segmentPaths, finalPath, path.join(workDir, "concat"));

  const result: ProduceResult = { jobId, isTest, scriptPath, finalVideoPath: finalPath };

  if (opts.burnCaptions !== false) {
    log(`[${jobId}] generating captions`);
    const srtDest = path.join(workDir, `${jobId}.srt`);
    const { path: srtPath } = await writeSrt(script, segmentPaths, srtDest);
    result.srtPath = srtPath;
    const captioned = path.join(workDir, `${jobId}.captioned.mp4`);
    await burnInCaptions(finalPath, srtPath, captioned);
    await rename(captioned, finalPath);
  }

  if (opts.saveToDesktopOnFinish !== false) {
    log(`[${jobId}] saving to desktop`);
    const saved = await saveToDesktop(finalPath, fileName);
    result.desktopPath = saved.destinationPath;
    log(`[${jobId}] -> ${saved.destinationPath}`);
  }

  log(`[${jobId}] done -> ${finalPath}`);
  return result;
}

async function resolveScript(opts: {
  outline: Outline;
  provided?: ScriptT;
  providedPath?: string;
  existingPath: string;
  reuseExisting: boolean;
  jobId: string;
}): Promise<ScriptT> {
  if (opts.provided) {
    log(`[${opts.jobId}] using provided script`);
    return Script.parse(opts.provided);
  }
  if (opts.providedPath) {
    log(`[${opts.jobId}] using script ${opts.providedPath}`);
    return Script.parse(JSON.parse(await readFile(opts.providedPath, "utf8")));
  }
  if (opts.reuseExisting && existsSync(opts.existingPath)) {
    log(`[${opts.jobId}] reusing existing script ${opts.existingPath}`);
    return Script.parse(JSON.parse(await readFile(opts.existingPath, "utf8")));
  }

  requireKey("ANTHROPIC_API_KEY");
  log(`[${opts.jobId}] writing script`);
  return writeScript(opts.outline);
}

export function summarizeScript(script: ScriptT): string {
  const lines = [
    `Title: ${script.title}`,
    `Audience: ${script.audience}`,
    `Objectives:`,
    ...script.learningObjectives.map((o) => `  - ${o}`),
    `Scenes (${script.scenes.length}):`,
    ...script.scenes.map(
      (s, i) =>
        `  ${i.toString().padStart(2, "0")} [${s.kind}] ${s.id}: ${s.narration.slice(0, 80)}${s.narration.length > 80 ? "…" : ""}`,
    ),
  ];
  return lines.join("\n");
}

function log(msg: string): void {
  process.stdout.write(`${msg}\n`);
}
