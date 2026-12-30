import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { access, constants } from "node:fs/promises";
import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import ffmpeg from "fluent-ffmpeg";
import ffmpegInstaller from "@ffmpeg-installer/ffmpeg";
import ffprobeInstaller from "@ffprobe-installer/ffprobe";

const execFileAsync = promisify(execFile);

export const ffmpegPath = ffmpegInstaller.path;
export const ffprobePath = ffprobeInstaller.path;

ffmpeg.setFfmpegPath(ffmpegPath);
ffmpeg.setFfprobePath(ffprobePath);

let mediaToolsReady: Promise<void> | undefined;

/** Confirm the bundled ffmpeg and ffprobe binaries exist and run. */
export async function assertMediaTools(): Promise<void> {
  mediaToolsReady ??= (async () => {
    await assertBinary(ffmpegPath, "ffmpeg");
    await assertBinary(ffprobePath, "ffprobe");
  })();
  try {
    await mediaToolsReady;
  } catch (err) {
    mediaToolsReady = undefined;
    throw err;
  }
}

async function assertBinary(binPath: string, name: string): Promise<void> {
  try {
    await access(binPath, constants.X_OK);
  } catch {
    throw new Error(
      `${name} binary not found at ${binPath}. Reinstall npm dependencies ` +
        `(@ffmpeg-installer/ffmpeg and @ffprobe-installer/ffprobe). A system install is not required.`,
    );
  }
  try {
    await execFileAsync(binPath, ["-version"], { timeout: 10_000 });
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new Error(`${name} failed to run (${binPath}): ${detail}`);
  }
}

export async function probeDuration(filePath: string): Promise<number> {
  return new Promise((resolve, reject) => {
    ffmpeg.ffprobe(filePath, (err, data) => {
      if (err) return reject(err);
      const d = data?.format?.duration;
      if (typeof d !== "number") return reject(new Error("no duration"));
      resolve(d);
    });
  });
}

export async function muxAudioOver(
  videoPath: string,
  audioPath: string,
  outPath: string,
): Promise<string> {
  await mkdir(path.dirname(outPath), { recursive: true });
  return new Promise((resolve, reject) => {
    ffmpeg()
      .input(videoPath)
      .input(audioPath)
      .outputOptions([
        "-map 0:v:0",
        "-map 1:a:0",
        "-c:v copy",
        "-c:a aac",
        "-shortest",
      ])
      .save(outPath)
      .on("end", () => resolve(outPath))
      .on("error", reject);
  });
}

export async function makeTitleCard(
  title: string,
  subtitle: string,
  durationSec: number,
  outPath: string,
  { width = 1920, height = 1080 }: { width?: number; height?: number } = {},
): Promise<string> {
  const dir = path.resolve(path.dirname(outPath));
  const dest = path.resolve(outPath);
  await mkdir(dir, { recursive: true });

  // Apostrophes, colons, commas and percent signs all mean something in an
  // ffmpeg filter, so the words go in text files instead. ffmpeg runs in the
  // same folder, so the filter only ever sees these plain file names.
  const lines = [
    { text: title, fontcolor: "white", fontsize: 72, y: "(h-text_h)/2 - 60" },
    { text: subtitle, fontcolor: "0xCCCCCC", fontsize: 36, y: "(h-text_h)/2 + 40" },
  ]
    .filter((l) => l.text.trim().length > 0)
    .map((l) => ({ ...l, file: `card-${randomUUID()}.txt` }));
  await Promise.all(lines.map((l) => writeFile(path.join(dir, l.file), l.text)));

  const render = new Promise<string>((resolve, reject) => {
    const cmd = ffmpeg({ cwd: dir })
      .input(`color=c=black:s=${width}x${height}:d=${durationSec}`)
      .inputFormat("lavfi")
      .outputOptions(["-pix_fmt yuv420p", "-r 30"]);
    if (lines.length > 0) {
      cmd.videoFilters(
        lines.map((l) => ({
          filter: "drawtext",
          options: {
            textfile: l.file,
            expansion: "none",
            fontcolor: l.fontcolor,
            fontsize: l.fontsize,
            x: "(w-text_w)/2",
            y: l.y,
          },
        })),
      );
    }
    cmd
      .on("end", () => resolve(outPath))
      .on("error", reject)
      .save(dest);
  });

  try {
    return await render;
  } finally {
    await Promise.all(lines.map((l) => rm(path.join(dir, l.file), { force: true })));
  }
}

export async function concatSegments(
  videoPaths: string[],
  outPath: string,
  workDir: string,
): Promise<string> {
  if (videoPaths.length === 0) throw new Error("no segments to concat");
  await mkdir(workDir, { recursive: true });
  await mkdir(path.dirname(outPath), { recursive: true });

  // Re-encode to a common format first so concat demuxer doesn't choke on mismatched streams.
  const normalized: string[] = [];
  for (let i = 0; i < videoPaths.length; i++) {
    const src = videoPaths[i]!;
    const dest = path.join(workDir, `norm_${i.toString().padStart(3, "0")}.mp4`);
    await normalize(src, dest);
    normalized.push(dest);
  }

  const listPath = path.join(workDir, "concat.txt");
  await writeFile(
    listPath,
    // Full paths: ffmpeg reads relative ones from the list's own folder.
    normalized.map((p) => `file '${path.resolve(p).replace(/'/g, "'\\''")}'`).join("\n"),
  );

  return new Promise((resolve, reject) => {
    ffmpeg()
      .input(listPath)
      .inputOptions(["-f concat", "-safe 0"])
      .outputOptions(["-c copy"])
      .save(outPath)
      .on("end", () => resolve(outPath))
      .on("error", reject);
  });
}

async function normalize(src: string, dest: string): Promise<string> {
  return new Promise((resolve, reject) => {
    ffmpeg(src)
      .outputOptions([
        "-vf scale=1920:1080:force_original_aspect_ratio=decrease,pad=1920:1080:(ow-iw)/2:(oh-ih)/2,setsar=1",
        "-r 30",
        "-c:v libx264",
        "-preset veryfast",
        "-crf 20",
        "-pix_fmt yuv420p",
        "-c:a aac",
        "-b:a 192k",
        "-ar 48000",
        "-ac 2",
      ])
      .save(dest)
      .on("end", () => resolve(dest))
      .on("error", reject);
  });
}
