import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { canStreamCopy, convertAudio, persistAudioOutput, probeAudio } from "../src/audio-tools.js";

const ffmpegAvailable = spawnSync("ffmpeg", ["-version"], { windowsHide: true }).status === 0 &&
  spawnSync("ffprobe", ["-version"], { windowsHide: true }).status === 0;

test("audio codec copy is used only when no filter requires re-encoding", () => {
  assert.equal(canStreamCopy("flac", { container: "flac", codec: "flac", channelMode: "keep" }), true);
  assert.equal(canStreamCopy("flac", { container: "flac", codec: "flac", channelMode: "mono" }), false);
  assert.equal(canStreamCopy("aac", { container: "m4a", codec: "copy", channelMode: "keep", sampleRate: 48_000 }), false);
});

test("ffmpeg conversion probes, downmixes, resamples, tags, and persists output", { skip: !ffmpegAvailable }, async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "ohhhmychat-audio-test-"));
  const input = path.join(directory, "input.wav");
  try {
    const generated = spawnSync("ffmpeg", [
      "-hide_banner", "-loglevel", "error", "-y",
      "-f", "lavfi", "-i", "sine=frequency=440:duration=0.2",
      "-ac", "2", input
    ], { windowsHide: true });
    assert.equal(generated.status, 0, generated.stderr?.toString());
    const source = await probeAudio("ffprobe", input);
    assert.equal(source.streams[0]?.channels, 2);

    const outputs = await convertAudio("ffmpeg", input, directory, "a".repeat(64), source, {
      container: "flac",
      codec: "flac",
      sampleRate: 16_000,
      channelMode: "mono"
    });
    assert.equal(outputs.length, 1);
    const converted = await probeAudio("ffprobe", outputs[0]!.temporary);
    assert.equal(converted.streams[0]?.codec, "flac");
    assert.equal(converted.streams[0]?.channels, 1);
    assert.equal(converted.streams[0]?.sampleRate, 16_000);
    assert.match(converted.tags.comment ?? "", /source_sha256=/);

    const blobs = path.join(directory, "blobs");
    fs.mkdirSync(blobs);
    const stored = persistAudioOutput(outputs[0]!.temporary, blobs);
    assert.match(stored.sha256, /^[a-f0-9]{64}$/);
    assert.equal(fs.existsSync(path.join(blobs, stored.sha256)), true);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
