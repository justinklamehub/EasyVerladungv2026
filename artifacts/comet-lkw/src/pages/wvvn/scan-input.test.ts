import assert from "node:assert/strict";
import { test } from "node:test";
import { emptyBurst, isScannerBurst, trackInput } from "./scan-input";

const feed = (steps: [string, number][]) => steps.reduce((b, [value, now]) => trackInput(b, value, now), emptyBurst());
const chars = (code: string, gap: number): [string, number][] => [...code].map((_, i) => [code.slice(0, i + 1), 1000 + i * gap]);

test("whole barcode inserted at once or very quickly is a scan", () => {
  assert.equal(isScannerBurst(feed([["4006381333931", 1000]])), true);
  assert.equal(isScannerBurst(feed(chars("4006381333931", 10))), true);
});
test("typing, short input and edited input are not scans", () => {
  assert.equal(isScannerBurst(feed(chars("4006381333931", 120))), false);
  assert.equal(isScannerBurst(feed([["12345", 1000]])), false);
  assert.equal(isScannerBurst(feed([["1234567", 1000], ["123456", 1010]])), false);
});
test("clearing the field starts a new scan", () => {
  assert.equal(isScannerBurst(feed([["1", 0], ["12", 500], ["", 900], ["4006381333931", 2000]])), true);
});
