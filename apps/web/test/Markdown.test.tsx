import assert from "node:assert/strict";
import { test } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Markdown } from "../src/components/Markdown";

test("renders Obsidian callouts without exposing their marker", () => {
  const html = renderToStaticMarkup(
    <Markdown>{"> [!NOTE] Local only\n>\n> This stays on the LAN."}</Markdown>,
  );

  assert.match(html, /class="callout callout-note"/);
  assert.match(html, /Local only/);
  assert.match(html, /This stays on the LAN/);
  assert.doesNotMatch(html, /\[!NOTE\]/);
});

test("renders math while dropping unsafe raw HTML and URLs", () => {
  const html = renderToStaticMarkup(
    <Markdown>{"$x^2$ <script>alert('xss')</script> [bad](javascript:alert('xss'))"}</Markdown>,
  );

  assert.match(html, /katex/);
  assert.doesNotMatch(html, /<script/);
  assert.doesNotMatch(html, /javascript:/);
});

test("renders GFM tables, task lists, strikethrough and chat soft breaks", () => {
  const html = renderToStaticMarkup(
    <Markdown>{"| Channel | Ready |\n| --- | --- |\n| 1 | yes |\n\n- [x] patched\n- [ ] checked\n\n~~old~~\nnew line\nnext line"}</Markdown>,
  );

  assert.match(html, /<table>/);
  assert.match(html, /type="checkbox"/);
  assert.match(html, /checked=""/);
  assert.match(html, /<del>old<\/del>/);
  assert.match(html, /new line<br\/>\nnext line/);
});

test("supports collapsed and expanded Obsidian callout markers", () => {
  const html = renderToStaticMarkup(
    <Markdown>{"> [!WARNING]- Power\n> Verify distro before energizing."}</Markdown>,
  );
  assert.match(html, /callout-warning/);
  assert.doesNotMatch(html, /\[!WARNING\]-/);
});
