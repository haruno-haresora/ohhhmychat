import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export interface AudioStreamInfo {
  index: number;
  codec: string;
  codecLongName: string;
  sampleRate: number;
  channels: number;
  channelLayout: string;
  bitRate: number | null;
  sampleFormat: string;
  duration: number | null;
}

export interface AudioProbeInfo {
  filename: string;
  format: string;
  formatLongName: string;
  duration: number;
  size: number;
  bitRate: number | null;
  tags: Record<string, string>;
  streams: AudioStreamInfo[];
}

export interface AudioConvertOptions {
  container: "mp3" | "m4a" | "wav" | "flac" | "ogg" | "opus" | "mka";
  codec: "copy" | "mp3" | "aac" | "flac" | "alac" | "opus" | "vorbis" | "pcm_s16le";
  bitRateKbps?: number;
  sampleRate?: number;
  startSeconds?: number;
  endSeconds?: number;
  channelMode: "keep" | "mono" | "stereo" | "extract";
  selectedChannels?: number[];
}

const codecArguments: Record<Exclude<AudioConvertOptions["codec"], "copy">, string> = {
  mp3: "libmp3lame",
  aac: "aac",
  flac: "flac",
  alac: "alac",
  opus: "libopus",
  vorbis: "libvorbis",
  pcm_s16le: "pcm_s16le"
};

const compatibleCodecs: Record<AudioConvertOptions["container"], AudioConvertOptions["codec"][]> = {
  mp3: ["copy", "mp3"],
  m4a: ["copy", "aac", "alac"],
  wav: ["copy", "pcm_s16le"],
  flac: ["copy", "flac"],
  ogg: ["copy", "vorbis", "opus", "flac"],
  opus: ["copy", "opus"],
  mka: ["copy", "mp3", "aac", "flac", "alac", "opus", "vorbis", "pcm_s16le"]
};

const containerMime: Record<AudioConvertOptions["container"], string> = {
  mp3: "audio/mpeg",
  m4a: "audio/mp4",
  wav: "audio/wav",
  flac: "audio/flac",
  ogg: "audio/ogg",
  opus: "audio/ogg",
  mka: "audio/x-matroska"
};

const defaultCodec: Record<AudioConvertOptions["container"], Exclude<AudioConvertOptions["codec"], "copy">> = {
  mp3: "mp3",
  m4a: "aac",
  wav: "pcm_s16le",
  flac: "flac",
  ogg: "vorbis",
  opus: "opus",
  mka: "flac"
};

function numberValue(value: unknown) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function nullableNumber(value: unknown) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function runProcess(binary: string, args: string[], timeoutMs: number) {
  return new Promise<{ stdout: string; stderr: string }>((resolve, reject) => {
    const child = spawn(binary, args, { windowsHide: true, shell: false, stdio: ["ignore", "pipe", "pipe"] });
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    let settled = false;
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      if (!settled) {
        settled = true;
        reject(new Error("Audio processing timed out"));
      }
    }, timeoutMs);
    child.stdout.on("data", (chunk: Buffer) => stdout.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => {
      if (Buffer.concat(stderr).length < 256 * 1024) stderr.push(chunk);
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      if (!settled) {
        settled = true;
        reject(error);
      }
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (settled) return;
      settled = true;
      const output = { stdout: Buffer.concat(stdout).toString("utf8"), stderr: Buffer.concat(stderr).toString("utf8") };
      if (code === 0) resolve(output);
      else reject(new Error(output.stderr.trim().slice(-4_000) || `Audio process exited with code ${code}`));
    });
  });
}

export async function probeAudio(ffprobePath: string, filename: string): Promise<AudioProbeInfo> {
  const result = await runProcess(ffprobePath, [
    "-v", "error",
    "-show_entries", "format=format_name,format_long_name,duration,size,bit_rate:format_tags:stream=index,codec_type,codec_name,codec_long_name,sample_rate,channels,channel_layout,bit_rate,sample_fmt,duration",
    "-select_streams", "a",
    "-of", "json",
    filename
  ], 30_000);
  const value = JSON.parse(result.stdout) as {
    format?: Record<string, unknown>;
    streams?: Array<Record<string, unknown>>;
  };
  const format = value.format ?? {};
  const tags = format.tags && typeof format.tags === "object"
    ? Object.fromEntries(Object.entries(format.tags as Record<string, unknown>).map(([key, item]) => [key, String(item)]))
    : {};
  const streams = (value.streams ?? []).map((stream) => ({
    index: numberValue(stream.index),
    codec: String(stream.codec_name ?? "unknown"),
    codecLongName: String(stream.codec_long_name ?? stream.codec_name ?? "unknown"),
    sampleRate: numberValue(stream.sample_rate),
    channels: numberValue(stream.channels),
    channelLayout: String(stream.channel_layout ?? "unknown"),
    bitRate: nullableNumber(stream.bit_rate),
    sampleFormat: String(stream.sample_fmt ?? "unknown"),
    duration: nullableNumber(stream.duration)
  }));
  if (!streams.length) throw new Error("The attachment has no audio stream");
  return {
    filename: path.basename(filename),
    format: String(format.format_name ?? "unknown"),
    formatLongName: String(format.format_long_name ?? format.format_name ?? "unknown"),
    duration: numberValue(format.duration || streams[0]?.duration),
    size: numberValue(format.size || fs.statSync(filename).size),
    bitRate: nullableNumber(format.bit_rate),
    tags,
    streams
  };
}

export function canStreamCopy(sourceCodec: string, options: AudioConvertOptions) {
  if (options.sampleRate || options.channelMode !== "keep") return false;
  return options.codec === "copy" || options.codec === sourceCodec;
}

export function assertAudioOptions(options: AudioConvertOptions, source: AudioProbeInfo) {
  if (!compatibleCodecs[options.container].includes(options.codec)) {
    throw new Error(`Codec ${options.codec} is not supported by the ${options.container} container`);
  }
  if (options.endSeconds !== undefined && options.startSeconds !== undefined && options.endSeconds <= options.startSeconds) {
    throw new Error("The range end must be after the range start");
  }
  if (options.startSeconds !== undefined && options.startSeconds >= source.duration) {
    throw new Error("The range start is outside the audio duration");
  }
  if (options.channelMode === "extract") {
    const channels = source.streams[0]?.channels ?? 0;
    if (!options.selectedChannels?.length) throw new Error("Select at least one channel to extract");
    if (options.selectedChannels.some((channel) => channel < 0 || channel >= channels)) {
      throw new Error("A selected channel does not exist in the source audio");
    }
  }
}

export async function convertAudio(
  ffmpegPath: string,
  input: string,
  outputDir: string,
  sourceHash: string,
  source: AudioProbeInfo,
  options: AudioConvertOptions
) {
  assertAudioOptions(options, source);
  const streamCopy = canStreamCopy(source.streams[0]?.codec ?? "", options);
  const channels = options.channelMode === "extract" ? options.selectedChannels! : [undefined];
  const outputs: Array<{ temporary: string; suffix: string; mimeType: string; copiedCodec: boolean }> = [];
  for (const channel of channels) {
    const temporary = path.join(outputDir, `.audio-${randomUUID()}.${options.container}`);
    const args = ["-hide_banner", "-nostdin", "-y"];
    if (options.startSeconds !== undefined) args.push("-ss", String(options.startSeconds));
    args.push("-i", input);
    if (options.endSeconds !== undefined) {
      const duration = options.startSeconds === undefined ? options.endSeconds : options.endSeconds - options.startSeconds;
      args.push("-t", String(duration));
    }
    args.push("-map", "0:a:0", "-map_metadata", "0");
    if (channel !== undefined) args.push("-af", `pan=mono|c0=c${channel}`);
    else if (options.channelMode === "mono") args.push("-ac", "1");
    else if (options.channelMode === "stereo") args.push("-ac", "2");
    if (options.sampleRate) args.push("-ar", String(options.sampleRate));
    const encodingCodec = options.codec === "copy" ? defaultCodec[options.container] : options.codec;
    args.push("-c:a", streamCopy ? "copy" : codecArguments[encodingCodec]);
    if (!streamCopy && options.bitRateKbps && ["mp3", "aac", "opus", "vorbis"].includes(encodingCodec)) {
      args.push("-b:a", `${options.bitRateKbps}k`);
    }
    const detail = [
      `source_sha256=${sourceHash}`,
      `codec=${streamCopy ? "copy" : encodingCodec}`,
      `sample_rate=${options.sampleRate ?? "source"}`,
      `range=${options.startSeconds ?? 0}-${options.endSeconds ?? "end"}`,
      `channel=${channel === undefined ? options.channelMode : channel + 1}`
    ].join("; ");
    args.push("-metadata", "encoded_by=OhhhMyChat FFmpeg toolbox", "-metadata", `comment=${detail}`, temporary);
    try {
      await runProcess(ffmpegPath, args, 20 * 60_000);
      outputs.push({
        temporary,
        suffix: channel === undefined ? options.channelMode : `channel-${channel + 1}`,
        mimeType: containerMime[options.container],
        copiedCodec: streamCopy
      });
    } catch (error) {
      if (fs.existsSync(temporary)) fs.unlinkSync(temporary);
      for (const output of outputs) if (fs.existsSync(output.temporary)) fs.unlinkSync(output.temporary);
      throw error;
    }
  }
  return outputs;
}

export function persistAudioOutput(
  temporary: string,
  blobsDir: string,
) {
  const digest = createHash("sha256");
  const descriptor = fs.openSync(temporary, "r");
  const chunk = Buffer.allocUnsafe(1024 * 1024);
  let size = 0;
  try {
    for (;;) {
      const count = fs.readSync(descriptor, chunk, 0, chunk.length, null);
      if (!count) break;
      digest.update(chunk.subarray(0, count));
      size += count;
    }
  } finally {
    fs.closeSync(descriptor);
  }
  const sha256 = digest.digest("hex");
  const destination = path.join(blobsDir, sha256);
  if (fs.existsSync(destination)) fs.unlinkSync(temporary);
  else fs.renameSync(temporary, destination);
  return { sha256, size, destination };
}
