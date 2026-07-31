import assert from "node:assert/strict";
import { test } from "node:test";
import { shouldSubmitComposer } from "../src/lib/chatComposer";

test("submits the desktop composer only with Ctrl+Enter", () => {
  assert.equal(
    shouldSubmitComposer({ key: "Enter", ctrlKey: true, isComposing: false, desktop: true }),
    true,
  );
  assert.equal(
    shouldSubmitComposer({ key: "Enter", ctrlKey: false, isComposing: false, desktop: true }),
    false,
  );
  assert.equal(
    shouldSubmitComposer({ key: "a", ctrlKey: true, isComposing: false, desktop: true }),
    false,
  );
});

test("never submits from the keyboard in the mobile layout", () => {
  assert.equal(
    shouldSubmitComposer({ key: "Enter", ctrlKey: true, isComposing: false, desktop: false }),
    false,
  );
});

test("does not submit while an input method is composing text", () => {
  assert.equal(
    shouldSubmitComposer({ key: "Enter", ctrlKey: true, isComposing: true, desktop: true }),
    false,
  );
});
