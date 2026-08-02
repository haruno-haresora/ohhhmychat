import assert from "node:assert/strict";
import { test } from "node:test";
import { buildFilePreview, canPreviewFile } from "../src/lib/filePreview";

test("recognizes the supported common data and Office preview formats", () => {
  for (const name of [
    "data.csv", "book.xls", "book.xlsx", "page.html", "tree.xml", "deck.ppt", "deck.pptx",
    "letter.doc", "letter.docx", "data.json", "config.yaml", "config.yml", "manual.pdf",
    "mix.mp3", "master.m4a", "stem.wav", "archive.flac", "reference.alac", "take.ogg", "voice.aac",
  ]) {
    assert.equal(canPreviewFile(name, "application/octet-stream"), true, name);
  }
});

test("previews JSON and RFC-style CSV without executing content", async () => {
  const json = await buildFilePreview(
    "data.json",
    "application/json",
    new TextEncoder().encode('{"ready":true}').buffer,
  );
  assert.deepEqual(json, { kind: "text", text: '{\n  "ready": true\n}', language: "json" });

  const csv = await buildFilePreview(
    "channels.csv",
    "text/csv",
    new TextEncoder().encode('channel,name\n1,"Lead, vocal"').buffer,
  );
  assert.equal(csv.kind, "table");
  if (csv.kind === "table") assert.deepEqual(csv.rows[1], ["1", "Lead, vocal"]);
});
