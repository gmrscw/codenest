import assert from "node:assert/strict";
import { test } from "node:test";
import * as Y from "yjs";
import { readFiles, seedUpdate, writeFiles } from "../src/files.js";

const cases: [now: string, saved: string][] = [
  ["plain one", "plain two"],
  ["", "new"],
  ["gone", ""],
  ["x = '😀'", "x = '😁'"], // same first half
  ["😀", "🨀"], // same second half
  ["a😀b", "a😀😀b"],
  ["😀😁", "😁😀"],
];

for (const [now, saved] of cases) {
  test(`restoring ${JSON.stringify(saved)} over ${JSON.stringify(now)}`, () => {
    const doc = new Y.Doc();
    Y.applyUpdate(doc, seedUpdate({ "main.py": now, "extra.py": "x" }));
    writeFiles(doc, { "main.py": saved });
    assert.deepEqual({ ...readFiles(doc) }, { "main.py": saved });
  });
}
