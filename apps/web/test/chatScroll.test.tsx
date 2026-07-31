import assert from "node:assert/strict";
import { test } from "node:test";
import { scrollChatToBottom } from "../src/lib/chatScroll";

test("scrolls only the supplied chat pane to its bottom", () => {
  const pane = { scrollTop: 12, scrollHeight: 640 };

  scrollChatToBottom(pane);

  assert.equal(pane.scrollTop, 640);
});
