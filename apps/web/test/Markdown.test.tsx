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
