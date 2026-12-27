import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";

const require = createRequire(import.meta.url);
const { parseSourceVersion } = require("./sync-version.js");

test("prefers RELEASE_VERSION when it extends base VERSION", () => {
  const source = 'export const VERSION = "1.156.0";\nexport const RELEASE_VERSION = "1.156.0-ext.1";\n';
  assert.equal(parseSourceVersion(source), "1.156.0-ext.1");
});

test("falls back to VERSION when RELEASE_VERSION is absent", () => {
  assert.equal(parseSourceVersion('export const VERSION = "1.156.0";\n'), "1.156.0");
});

test("rejects a mismatched RELEASE_VERSION that drifts from VERSION", () => {
  const source = 'export const VERSION = "1.156.0";\nexport const RELEASE_VERSION = "1.157.0-ext.1";\n';
  assert.throws(() => parseSourceVersion(source), /must match or extend VERSION/);
});
