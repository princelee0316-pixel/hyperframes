#!/usr/bin/env node
/**
 * Turn a JSON script, or plain text, into a HyperFrames project and an MP4.
 *
 *   node scripts/build-script-video.mjs --render
 *   node scripts/build-script-video.mjs --script-text "첫 장면 | 둘째 장면" --voice none
 *
 * Narration uses edge-tts (no API key). Durations come from ffprobe so captions
 * stay on the spoken line. A short pause is added after each scene.
 */

import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  copyFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HYPERFRAMES_SPEC = process.env.HYPERFRAMES_PACKAGE || "hyperframes@0.10.10";
const PAUSE_SEC = 0.45;
const MIN_SCENE_SEC = 1.8;
const ENTER_DELAY = 0.08;
const ENTER_DUR = 0.46;
const EXIT_DUR = 0.32;
const EXIT_PAD = 0.04;

const VOICES = new Set([
  "ko-KR-SunHiNeural",
  "ko-KR-InJoonNeural",
  "en-US-AriaNeural",
  "en-US-GuyNeural",
  "none",
]);

const ASPECTS = {
  "9:16": { width: 1080, height: 1920 },
  "16:9": { width: 1920, height: 1080 },
};

const QUALITIES = new Set(["draft", "standard", "high", "looks", "delivery"]);

const THEMES = {
  midnight: {
    bg0: "#070b14",
    bg1: "#151b30",
    bg2: "#0a1020",
    glowA: "rgba(124, 92, 255, 0.62)",
    glowB: "rgba(62, 224, 197, 0.42)",
    ink: "#f7f8fb",
    muted: "#d7deee",
    accent: "#b9a8ff",
    grid: "rgba(255,255,255,0.08)",
    captionBg: "rgba(5, 8, 16, 0.84)",
  },
  aurora: {
    bg0: "#07141c",
    bg1: "#123044",
    bg2: "#062028",
    glowA: "rgba(46, 230, 196, 0.5)",
    glowB: "rgba(96, 150, 255, 0.48)",
    ink: "#f4fffb",
    muted: "#d4f3ea",
    accent: "#7dffe8",
    grid: "rgba(255,255,255,0.08)",
    captionBg: "rgba(4, 16, 20, 0.84)",
  },
  ember: {
    bg0: "#140b0c",
    bg1: "#2c1518",
    bg2: "#1a0e10",
    glowA: "rgba(255, 122, 69, 0.55)",
    glowB: "rgba(255, 196, 87, 0.38)",
    ink: "#fff8f4",
    muted: "#f6e0d6",
    accent: "#ffc56e",
    grid: "rgba(255,255,255,0.07)",
    captionBg: "rgba(18, 8, 8, 0.84)",
  },
};

const ASSET_SOURCES = {
  gsap: [
    "https://cdn.jsdelivr.net/npm/gsap@3.15.0/dist/gsap.min.js",
    "https://unpkg.com/gsap@3.15.0/dist/gsap.min.js",
  ],
  font400: [
    "https://cdn.jsdelivr.net/fontsource/fonts/noto-sans-kr@5.2.8/korean-400-normal.woff2",
    "https://unpkg.com/@fontsource/noto-sans-kr@5.2.8/files/noto-sans-kr-korean-400-normal.woff2",
  ],
  font700: [
    "https://cdn.jsdelivr.net/fontsource/fonts/noto-sans-kr@5.2.8/korean-700-normal.woff2",
    "https://unpkg.com/@fontsource/noto-sans-kr@5.2.8/files/noto-sans-kr-korean-700-normal.woff2",
  ],
};

function assertNode() {
  const [major = 0, minor = 0] = process.versions.node.split(".").map(Number);
  if (major < 22 || (major === 22 && minor < 19)) {
    console.error(
      `Node.js 22.19 or newer is required (current ${process.versions.node}). HyperFrames will not start on an older Node.`,
    );
    process.exit(1);
  }
}

function nonempty(value) {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function round3(value) {
  return Math.round(value * 1000) / 1000;
}

function fmt(value) {
  return round3(value).toFixed(3);
}

function escapeHtml(value) {
  return value.replace(/[&<>"']/g, (char) => {
    switch (char) {
      case "&":
        return "&amp;";
      case "<":
        return "&lt;";
      case ">":
        return "&gt;";
      case '"':
        return "&quot;";
      default:
        return "&#39;";
    }
  });
}

function parseArgs(argv) {
  const args = {
    script: process.env.HF_SCRIPT_FILE || "",
    scriptText: process.env.HF_SCRIPT_TEXT || "",
    title: process.env.HF_TITLE || "",
    aspect: process.env.HF_ASPECT_RATIO || "",
    voice: process.env.HF_VOICE || "",
    theme: process.env.HF_THEME || "",
    quality: process.env.HF_QUALITY || "draft",
    workers: process.env.HF_WORKERS || "1",
    outDir: "my-videos/.build/project",
    output: "my-videos/.build/script-video.mp4",
    render: false,
    skipLint: false,
    help: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    const read = () => {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith("--")) {
        throw new Error(`Missing value for ${token}`);
      }
      i += 1;
      return value;
    };
    switch (token) {
      case "--help":
      case "-h":
        args.help = true;
        break;
      case "--render":
        args.render = true;
        break;
      case "--skip-lint":
        args.skipLint = true;
        break;
      case "--script":
        args.script = read();
        break;
      case "--script-text":
        args.scriptText = read();
        break;
      case "--title":
        args.title = read();
        break;
      case "--aspect-ratio":
        args.aspect = read();
        break;
      case "--voice":
        args.voice = read();
        break;
      case "--theme":
        args.theme = read();
        break;
      case "--quality":
        args.quality = read();
        break;
      case "--workers":
        args.workers = read();
        break;
      case "--out-dir":
        args.outDir = read();
        break;
      case "--output":
        args.output = read();
        break;
      default:
        throw new Error(`Unknown argument: ${token}`);
    }
  }
  return args;
}

function printHelp() {
  console.log(`Build a narrated HyperFrames video from a script.

Usage:
  node scripts/build-script-video.mjs [--render] [options]

Options:
  --script <file>         JSON script (default my-videos/sample-script.json)
  --script-text <text>    Scenes separated by | or newlines. Overrides the file.
                          Use "heading :: narration" or "heading :: text :: narration".
  --title <text>          On-screen title
  --aspect-ratio <ratio>  9:16 (1080x1920) or 16:9 (1920x1080)
  --voice <voice>         ko-KR-SunHiNeural | ko-KR-InJoonNeural | en-US-AriaNeural | en-US-GuyNeural | none
  --theme <name>          midnight | aurora | ember
  --quality <name>        draft (faster) or looks (sharper text). Also standard, high, delivery.
  --workers <n>           Render workers (default 1)
  --out-dir <dir>         Generated HyperFrames project
  --output <file.mp4>     Rendered file, used with --render
  --skip-lint             Skip hyperframes lint
  --render                Render the MP4 after building the project

Environment overrides (used when the matching flag is omitted):
  HF_SCRIPT_FILE, HF_SCRIPT_TEXT, HF_TITLE, HF_ASPECT_RATIO, HF_VOICE, HF_THEME, HF_QUALITY, HF_WORKERS
`);
}

function parsePlainText(raw) {
  const trimmed = raw.trim();
  const chunks = trimmed.includes("|") ? trimmed.split("|") : trimmed.split(/\r?\n+/);
  const scenes = [];
  for (const chunk of chunks) {
    const piece = chunk.trim();
    if (!piece) continue;
    const parts = piece.split("::").map((part) => part.trim());
    if (parts.length >= 3) {
      scenes.push({
        heading: parts[0],
        text: parts[1],
        narration: parts.slice(2).join("::"),
      });
    } else if (parts.length === 2) {
      scenes.push({ heading: parts[0], text: "", narration: parts[1] });
    } else {
      scenes.push({ heading: "", text: "", narration: parts[0] });
    }
  }
  if (scenes.length === 0) {
    throw new Error("The script text has no scenes. Separate scenes with | or newlines.");
  }
  return scenes;
}

function cleanField(value) {
  return typeof value === "string" ? value.trim() : "";
}

function presentScene(scene, index) {
  const heading = cleanField(scene.heading);
  const text = cleanField(scene.text);
  const narration = cleanField(scene.narration) || text || heading;
  if (!narration) {
    throw new Error(`Scene ${index + 1} is empty. Add heading, text, or narration.`);
  }
  const hero = heading || text || narration;
  const support = text && text !== hero ? text : "";
  const showCaption = Boolean(narration) && narration !== hero && narration !== support;
  return { heading, text, narration, hero, support, showCaption, spoken: narration };
}

function loadScript(args) {
  const scriptText = nonempty(args.scriptText);
  const explicitFile = nonempty(args.script);
  const scriptPath = explicitFile || (scriptText ? "" : "my-videos/sample-script.json");
  let fileConfig = null;
  if (scriptPath) {
    const absolute = resolve(scriptPath);
    if (!existsSync(absolute)) {
      if (!scriptText) throw new Error(`Script file not found: ${scriptPath}`);
    } else {
      try {
        fileConfig = JSON.parse(readFileSync(absolute, "utf8"));
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        throw new Error(`Could not parse ${scriptPath}: ${message}`);
      }
    }
  }

  const rawScenes = scriptText
    ? parsePlainText(scriptText)
    : fileConfig && Array.isArray(fileConfig.scenes)
      ? fileConfig.scenes
      : null;
  if (!rawScenes || rawScenes.length === 0) {
    throw new Error(
      "No scenes found. Paste script text or provide a JSON file with a scenes array.",
    );
  }
  if (rawScenes.length > 40) {
    throw new Error("Use 40 scenes or fewer so the render can finish on a free GitHub runner.");
  }

  const scenes = rawScenes.map((scene, index) => {
    if (!scene || typeof scene !== "object")
      throw new Error(`Scene ${index + 1} must be an object.`);
    return presentScene(scene, index);
  });

  const aspect = nonempty(args.aspect) || nonempty(fileConfig?.aspectRatio) || "9:16";
  if (!ASPECTS[aspect]) throw new Error(`Unknown aspect ratio "${aspect}". Use 9:16 or 16:9.`);
  const voice = nonempty(args.voice) || nonempty(fileConfig?.voice) || "ko-KR-SunHiNeural";
  if (!VOICES.has(voice)) {
    throw new Error(`Unknown voice "${voice}". Use ${[...VOICES].join(", ")}.`);
  }
  const themeName = nonempty(args.theme) || nonempty(fileConfig?.theme) || "midnight";
  const theme = THEMES[themeName] ? themeName : "midnight";
  if (!THEMES[themeName]) {
    console.error(`Unknown theme "${themeName}". Using midnight.`);
  }
  if (!QUALITIES.has(args.quality)) {
    throw new Error(
      `Unknown quality "${args.quality}". Use draft, looks, standard, high, or delivery.`,
    );
  }
  const workers = Number(args.workers);
  if (!Number.isInteger(workers) || workers < 1 || workers > 8) {
    throw new Error("--workers must be an integer from 1 to 8.");
  }

  return {
    title: nonempty(args.title) || nonempty(fileConfig?.title) || "내 영상",
    aspect,
    voice,
    theme,
    quality: args.quality,
    workers,
    scenes,
    frame: ASPECTS[aspect],
  };
}

function estimateSpeechSeconds(text) {
  const chars = Array.from(text).length;
  const hangul = text.match(/[ㄱ-ㅎ가-힣]/g)?.length ?? 0;
  if (hangul >= chars * 0.3) return Math.max(2.4, hangul * 0.16 + 0.4);
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  return Math.max(2.4, words * 0.38 + 0.4);
}

function probeDuration(file) {
  const result = spawnSync(
    "ffprobe",
    [
      "-v",
      "error",
      "-show_entries",
      "format=duration",
      "-of",
      "default=noprint_wrappers=1:nokey=1",
      file,
    ],
    { encoding: "utf8" },
  );
  if (result.status !== 0) {
    throw new Error(`ffprobe failed for ${file}: ${result.stderr || "no duration"}`);
  }
  const duration = Number(result.stdout.trim());
  if (!Number.isFinite(duration) || duration <= 0.05) {
    throw new Error(`ffprobe returned no usable duration for ${file}: ${result.stdout.trim()}`);
  }
  return duration;
}

function resolveTtsInvocation() {
  if (process.env.EDGE_TTS_BIN) return { command: process.env.EDGE_TTS_BIN, prefix: [] };
  const found = spawnSync("sh", ["-c", "command -v edge-tts"], { encoding: "utf8" });
  const bin = found.stdout?.trim();
  if (found.status === 0 && bin) return { command: bin, prefix: [] };
  return { command: "python3", prefix: ["-m", "edge_tts"] };
}

function synthesizeSpeech(invocation, voice, text, destination) {
  const args = [
    ...invocation.prefix,
    "--voice",
    voice,
    "--text",
    text,
    "--write-media",
    destination,
  ];
  let lastError = "unknown error";
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    if (existsSync(destination)) rmSync(destination);
    const result = spawnSync(invocation.command, args, { encoding: "utf8", timeout: 90_000 });
    if (result.status === 0 && existsSync(destination) && statSync(destination).size > 500) return;
    const detail =
      `${result.stderr || ""}${result.stdout || ""}${result.error?.message || ""}`.trim();
    lastError = detail || `exit ${result.status}`;
    if (/No module named edge_tts|edge-tts: not found|command not found/i.test(lastError)) {
      throw new Error(
        "edge-tts is not installed. Run: python3 -m venv .venv && .venv/bin/pip install edge-tts",
      );
    }
  }
  throw new Error(`edge-tts failed for voice ${voice}: ${lastError}`);
}

function timeScenes(spec, projectDir, cacheDir) {
  const invocation = spec.voice === "none" ? null : resolveTtsInvocation();
  const audioDir = join(projectDir, "assets", "audio");
  mkdirSync(audioDir, { recursive: true });
  let cursor = 0;
  const timed = spec.scenes.map((scene, index) => {
    const number = String(index + 1).padStart(2, "0");
    let audioSeconds;
    let audioFile = null;
    if (spec.voice === "none") {
      audioSeconds = estimateSpeechSeconds(scene.spoken);
    } else {
      const cacheName = createHash("sha256")
        .update(spec.voice)
        .update("\0")
        .update(scene.spoken)
        .digest("hex")
        .slice(0, 20);
      const cached = join(cacheDir, "audio", `${cacheName}.mp3`);
      mkdirSync(dirname(cached), { recursive: true });
      if (!existsSync(cached) || statSync(cached).size < 500) {
        console.log(`음성 생성 ${index + 1}/${spec.scenes.length} (${spec.voice})`);
        synthesizeSpeech(invocation, spec.voice, scene.spoken, cached);
      } else {
        console.log(`음성 재사용 ${index + 1}/${spec.scenes.length}`);
      }
      audioSeconds = probeDuration(cached);
      audioFile = `assets/audio/scene-${number}.mp3`;
      copyFileSync(cached, join(projectDir, audioFile));
    }
    const speech = round3(audioSeconds);
    const visual = round3(Math.max(speech + PAUSE_SEC, MIN_SCENE_SEC));
    const start = round3(cursor);
    cursor = round3(start + visual);
    const enterAt = round3(start + ENTER_DELAY);
    const exitAt = round3(start + visual - EXIT_DUR - EXIT_PAD);
    if (exitAt <= enterAt + ENTER_DUR) {
      throw new Error(`Scene ${index + 1} is too short for an entrance and an exit.`);
    }
    return { ...scene, number, speech, visual, start, enterAt, exitAt, audioFile };
  });
  return { scenes: timed, total: cursor };
}

async function downloadFirst(urls, destination, magic) {
  if (existsSync(destination) && statSync(destination).size > 1000) {
    const existing = readFileSync(destination);
    if (!magic || existing.subarray(0, magic.length).toString() === magic) return;
  }
  let last = "no response";
  for (const url of urls) {
    try {
      const response = await fetch(url);
      if (!response.ok) {
        last = `${response.status} ${url}`;
        continue;
      }
      const buffer = Buffer.from(await response.arrayBuffer());
      if (buffer.length < 1000) {
        last = `file too small from ${url}`;
        continue;
      }
      if (magic && buffer.subarray(0, magic.length).toString() !== magic) {
        last = `unexpected file from ${url}`;
        continue;
      }
      mkdirSync(dirname(destination), { recursive: true });
      writeFileSync(destination, buffer);
      return;
    } catch (error) {
      last = error instanceof Error ? error.message : String(error);
    }
  }
  throw new Error(`Could not download ${destination}: ${last}`);
}

async function ensureVendoredAssets(cacheDir) {
  const gsap = join(cacheDir, "vendor", "gsap.min.js");
  const font400 = join(cacheDir, "fonts", "noto-sans-kr-400.woff2");
  const font700 = join(cacheDir, "fonts", "noto-sans-kr-700.woff2");
  console.log("글꼴과 GSAP 준비");
  await downloadFirst(ASSET_SOURCES.gsap, gsap, null);
  const gsapText = readFileSync(gsap, "utf8");
  if (!gsapText.includes("gsap")) throw new Error("Downloaded GSAP file does not look like GSAP.");
  await downloadFirst(ASSET_SOURCES.font400, font400, "wOF2");
  await downloadFirst(ASSET_SOURCES.font700, font700, "wOF2");
  return { gsap, font400, font700 };
}

function fontSize(base, text, steps) {
  const length = Array.from(text).length;
  for (const [limit, scale] of steps) {
    if (length > limit) return Math.round(base * scale);
  }
  return base;
}

function buildHtml(spec, timeline) {
  const { width, height } = spec.frame;
  const theme = THEMES[spec.theme];
  const portrait = height > width;
  const heroBase = portrait ? 64 : 80;
  const supportBase = portrait ? 32 : 40;
  const captionBase = portrait ? 32 : 34;
  const titleSize = Math.max(
    28,
    fontSize(portrait ? 30 : 32, spec.title, [
      [42, 0.78],
      [24, 0.9],
    ]),
  );
  const stackWidth = portrait ? "640px" : "68%";
  const lang = spec.voice.startsWith("en-") ? "en" : "ko";
  const rootClass = portrait ? "portrait" : "landscape";

  const scenesHtml = timeline.scenes
    .map((scene) => {
      const heroPx = fontSize(heroBase, scene.hero, [
        [48, 0.6],
        [32, 0.72],
        [18, 0.86],
      ]);
      const support = scene.support
        ? `<p class="support" style="font-size: ${fontSize(supportBase, scene.support, [
            [60, 0.78],
            [36, 0.88],
          ])}px">${escapeHtml(scene.support)}</p>`
        : "";
      const caption = scene.showCaption
        ? `<div class="caption"><p class="caption-text" style="font-size: ${fontSize(
            captionBase,
            scene.spoken,
            [
              [90, 0.72],
              [60, 0.84],
            ],
          )}px">${escapeHtml(scene.spoken)}</p></div>`
        : "";
      return `      <section id="scene-${scene.number}" class="clip scene" data-start="${fmt(scene.start)}" data-duration="${fmt(scene.visual)}" data-track-index="1" data-track-kind="graphics">
        <div class="stack">
          <p class="kicker" style="font-size: ${titleSize}px">${escapeHtml(spec.title)}</p>
          <p class="eyebrow">${scene.number}</p>
          <p class="hero" style="font-size: ${heroPx}px">${escapeHtml(scene.hero)}</p>
          ${support}
        </div>
        ${caption}
      </section>`;
    })
    .join("\n");

  const audioHtml =
    spec.voice === "none"
      ? ""
      : timeline.scenes
          .map(
            (scene) =>
              `      <audio id="vo-${scene.number}" src="${scene.audioFile}" data-start="${fmt(scene.start)}" data-duration="${fmt(scene.speech)}" data-track-index="8" data-volume="1" data-fade-in="0.02" data-fade-out="0.04"></audio>`,
          )
          .join("\n");

  const tweenLines = [
    `      tl.fromTo("#grid", { backgroundPosition: "0px 0px" }, { backgroundPosition: "160px 220px", duration: ${fmt(timeline.total)}, ease: "none", immediateRender: false }, 0);`,
    `      tl.fromTo("#progress-fill", { scaleX: 0, transformOrigin: "left center" }, { scaleX: 1, transformOrigin: "left center", duration: ${fmt(timeline.total)}, ease: "none", immediateRender: false }, 0);`,
  ];
  timeline.scenes.forEach((scene, index) => {
    const id = `#scene-${scene.number}`;
    const opening = index === 0;
    tweenLines.push(
      `      tl.fromTo("${id} .stack", { y: ${opening ? 18 : 36}, opacity: ${opening ? 1 : 0} }, { y: 0, opacity: 1, duration: ${fmt(ENTER_DUR)}, ease: "power3.out", immediateRender: false }, ${fmt(opening ? scene.start : scene.enterAt)});`,
      `      tl.fromTo("${id} .stack", { y: 0, opacity: 1 }, { y: -28, opacity: 0, duration: ${fmt(EXIT_DUR)}, ease: "power2.in", immediateRender: false }, ${fmt(scene.exitAt)});`,
    );
    if (scene.showCaption) {
      const captionIn = round3((opening ? scene.start : scene.enterAt) + 0.12);
      tweenLines.push(
        `      tl.fromTo("${id} .caption", { y: 16, opacity: 0 }, { y: 0, opacity: 1, duration: 0.36, ease: "power2.out", immediateRender: false }, ${fmt(captionIn)});`,
      );
    }
  });

  return `<!doctype html>
<html lang="${lang}">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=${width}, height=${height}" />
    <script src="assets/vendor/gsap.min.js"></script>
    <style>
      @font-face {
        font-family: "Noto Sans KR";
        src: url("assets/fonts/noto-sans-kr-400.woff2") format("woff2");
        font-weight: 400;
        font-style: normal;
        font-display: block;
      }
      @font-face {
        font-family: "Noto Sans KR";
        src: url("assets/fonts/noto-sans-kr-700.woff2") format("woff2");
        font-weight: 700;
        font-style: normal;
        font-display: block;
      }
      * { box-sizing: border-box; }
      html, body {
        margin: 0;
        width: ${width}px;
        height: ${height}px;
        overflow: hidden;
        background: ${theme.bg0};
      }
      #root {
        position: relative;
        width: ${width}px;
        height: ${height}px;
        overflow: hidden;
        background: linear-gradient(165deg, ${theme.bg0} 0%, ${theme.bg1} 52%, ${theme.bg2} 100%);
        color: ${theme.ink};
        font-family: "Noto Sans KR", sans-serif;
        --ink: ${theme.ink};
        --muted: ${theme.muted};
        --accent: ${theme.accent};
        --grid: ${theme.grid};
        --glow-a: ${theme.glowA};
        --glow-b: ${theme.glowB};
        --caption-bg: ${theme.captionBg};
      }
      #glow-a, #glow-b {
        position: absolute;
        border-radius: 50%;
        z-index: 0;
        pointer-events: none;
      }
      #glow-a {
        width: 72%;
        height: 38%;
        left: 0;
        top: 0;
        background: radial-gradient(circle, var(--glow-a), transparent 68%);
      }
      #glow-b {
        width: 64%;
        height: 34%;
        right: 0;
        bottom: 0;
        background: radial-gradient(circle, var(--glow-b), transparent 70%);
      }
      #grid {
        position: absolute;
        inset: 0;
        z-index: 1;
        background-image:
          linear-gradient(var(--grid) 1px, transparent 1px),
          linear-gradient(90deg, var(--grid) 1px, transparent 1px);
        background-size: 72px 72px;
        pointer-events: none;
      }
      .scene {
        position: absolute;
        inset: 0;
        z-index: 2;
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
      }
      #root.portrait .scene {
        justify-content: flex-start;
        padding: 300px 48px 720px;
      }
      #root.landscape .scene {
        padding: 8% 12% 14%;
      }
      .stack {
        width: ${stackWidth};
        max-width: 100%;
        text-align: center;
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: ${portrait ? 16 : 14}px;
        opacity: 0;
      }
      #scene-01 .stack { opacity: 1; }
      .kicker, .eyebrow {
        margin: 0;
        font-weight: 700;
        line-height: 1.3;
      }
      .kicker { color: var(--ink); }
      .eyebrow {
        font-size: 28px;
        letter-spacing: 0.14em;
        color: var(--accent);
      }
      .hero, .support, .caption-text {
        margin: 0;
        max-width: 100%;
        word-break: keep-all;
        overflow-wrap: break-word;
      }
      .hero {
        font-weight: 700;
        line-height: 1.28;
        letter-spacing: -0.02em;
        color: var(--ink);
        text-wrap: balance;
      }
      .support {
        font-weight: 400;
        line-height: 1.45;
        color: var(--muted);
        max-width: 92%;
      }
      .caption {
        z-index: 3;
        display: flex;
        justify-content: center;
        opacity: 0;
        max-width: 100%;
      }
      #root.portrait .caption {
        position: relative;
        width: 640px;
        max-width: 100%;
        margin-top: 4px;
      }
      #root.landscape .caption {
        position: absolute;
        left: 16%;
        right: 16%;
        bottom: 12%;
      }
      .caption-text {
        font-weight: 700;
        line-height: 1.4;
        color: #ffffff;
        text-align: center;
        background: var(--caption-bg);
        border-radius: 18px;
        padding: 14px 26px;
        max-width: 100%;
      }
      #progress {
        position: absolute;
        left: 0;
        right: 0;
        bottom: 0;
        height: 8px;
        z-index: 6;
        background: rgba(255, 255, 255, 0.16);
      }
      #progress-fill {
        width: 100%;
        height: 100%;
        background: var(--accent);
        transform-origin: left center;
      }
    </style>
  </head>
  <body>
    <div id="root" class="${rootClass}" data-composition-id="main" data-start="0" data-duration="${fmt(timeline.total)}" data-width="${width}" data-height="${height}" data-fps="30">
      <div id="glow-a"></div>
      <div id="glow-b"></div>
      <div id="grid"></div>
${scenesHtml}
${audioHtml}
      <div id="progress" class="clip" data-start="0" data-duration="${fmt(timeline.total)}" data-track-index="3" data-track-kind="graphics">
        <div id="progress-fill"></div>
      </div>
    </div>
    <script>
      const tl = gsap.timeline({ paused: true });
${tweenLines.join("\n")}
      window.__timelines = window.__timelines || {};
      window.__timelines["main"] = tl;
      tl.seek(0);
    </script>
  </body>
</html>
`;
}

function runHyperframes(projectDir, commandArgs) {
  const result = spawnSync("npx", ["--yes", HYPERFRAMES_SPEC, ...commandArgs], {
    cwd: projectDir,
    stdio: "inherit",
    env: {
      ...process.env,
      CI: "true",
      HYPERFRAMES_AGENT: "1",
      HYPERFRAMES_NO_TELEMETRY: process.env.HYPERFRAMES_NO_TELEMETRY || "1",
    },
  });
  if (result.error) throw new Error(`Could not run npx hyperframes: ${result.error.message}`);
  if (result.status !== 0)
    throw new Error(`hyperframes ${commandArgs[0]} failed (exit ${result.status}).`);
}

function assertRendered(file, spec, total) {
  const result = spawnSync(
    "ffprobe",
    ["-v", "error", "-print_format", "json", "-show_format", "-show_streams", file],
    { encoding: "utf8" },
  );
  if (result.status !== 0) throw new Error(`ffprobe could not read ${file}: ${result.stderr}`);
  const probe = JSON.parse(result.stdout);
  const streams = Array.isArray(probe.streams) ? probe.streams : [];
  const video = streams.find((stream) => stream.codec_type === "video");
  const audio = streams.find((stream) => stream.codec_type === "audio");
  const size = Number(probe.format?.size ?? 0);
  const duration = Number(probe.format?.duration ?? 0);
  const problems = [];
  if (size < 10_000) problems.push(`file is only ${size} bytes`);
  if (!video || video.codec_name !== "h264")
    problems.push(`video codec is ${video?.codec_name ?? "missing"}, expected h264`);
  if (!video || video.width !== spec.frame.width || video.height !== spec.frame.height) {
    problems.push(
      `resolution is ${video?.width}x${video?.height}, expected ${spec.frame.width}x${spec.frame.height}`,
    );
  }
  if (spec.voice !== "none" && (!audio || audio.codec_name !== "aac")) {
    problems.push(`audio codec is ${audio?.codec_name ?? "missing"}, expected aac`);
  }
  if (!Number.isFinite(duration) || Math.abs(duration - total) > 0.75) {
    problems.push(`duration is ${duration}s, expected about ${total}s`);
  }
  const summary = {
    file,
    bytes: size,
    duration,
    expectedDuration: total,
    video: video ? { codec: video.codec_name, width: video.width, height: video.height } : null,
    audio: audio ? { codec: audio.codec_name } : null,
  };
  console.log(JSON.stringify(summary, null, 2));
  if (problems.length > 0) throw new Error(`Rendered MP4 failed checks: ${problems.join("; ")}`);
  return summary;
}

async function main() {
  assertNode();
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    printHelp();
    return;
  }
  const spec = loadScript(args);
  const projectDir = resolve(args.outDir);
  const cacheDir = resolve("my-videos/.cache");
  const output = resolve(args.output);
  rmSync(projectDir, { recursive: true, force: true });
  mkdirSync(join(projectDir, "assets", "audio"), { recursive: true });
  mkdirSync(join(projectDir, "assets", "fonts"), { recursive: true });
  mkdirSync(join(projectDir, "assets", "vendor"), { recursive: true });

  const assets = await ensureVendoredAssets(cacheDir);
  copyFileSync(assets.gsap, join(projectDir, "assets", "vendor", "gsap.min.js"));
  copyFileSync(assets.font400, join(projectDir, "assets", "fonts", "noto-sans-kr-400.woff2"));
  copyFileSync(assets.font700, join(projectDir, "assets", "fonts", "noto-sans-kr-700.woff2"));

  console.log(
    `장면 ${spec.scenes.length}개 · ${spec.aspect} · 음성 ${spec.voice} · 테마 ${spec.theme}`,
  );
  const timeline = timeScenes(spec, projectDir, cacheDir);
  writeFileSync(join(projectDir, "index.html"), buildHtml(spec, timeline));
  writeFileSync(
    join(projectDir, "timeline.json"),
    JSON.stringify(
      {
        title: spec.title,
        aspect: spec.aspect,
        voice: spec.voice,
        theme: spec.theme,
        width: spec.frame.width,
        height: spec.frame.height,
        duration: timeline.total,
        scenes: timeline.scenes.map((scene) => ({
          start: scene.start,
          visual: scene.visual,
          speech: scene.speech,
          spoken: scene.spoken,
          audio: scene.audioFile,
        })),
      },
      null,
      2,
    ),
  );
  console.log(`프로젝트 작성: ${projectDir} (${fmt(timeline.total)}초)`);

  if (!args.skipLint) {
    console.log("hyperframes lint");
    runHyperframes(projectDir, ["lint"]);
  }
  if (!args.render) {
    console.log(`렌더하려면: node scripts/build-script-video.mjs --render --output ${args.output}`);
    return;
  }
  if (existsSync(output)) rmSync(output);
  mkdirSync(dirname(output), { recursive: true });
  console.log(`렌더 시작 (${spec.quality}, workers ${spec.workers})`);
  runHyperframes(projectDir, [
    "render",
    "--quality",
    spec.quality,
    "--workers",
    String(spec.workers),
    "--fps",
    "30",
    "--no-browser-gpu",
    "--output",
    output,
  ]);
  assertRendered(output, spec, timeline.total);
  console.log(`완료: ${output}`);
}

const invokedPath = process.argv[1] ? resolve(process.argv[1]) : "";
if (invokedPath === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`\n실패: ${message}`);
    process.exit(1);
  });
}
