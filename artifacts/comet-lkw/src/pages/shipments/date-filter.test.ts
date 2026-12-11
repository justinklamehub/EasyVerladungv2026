import assert from "node:assert/strict";
import test from "node:test";
import { changeShipmentDate, isCarryoverShipment, shouldIncludeOpenCarryover } from "./date-filter";

test("choosing a date filters exactly that day", () => {
  assert.deepEqual(changeShipmentDate("2026-11-20", { from: "2026-11-14", to: "2026-11-14" }),
    { from: "2026-11-20", to: "2026-11-20" });
  assert.deepEqual(changeShipmentDate("2026-11-10", { from: "", to: "" }),
    { from: "2026-11-10", to: "2026-11-10" });
});

test("a range remains usable and cannot end before the new start", () => {
  assert.deepEqual(changeShipmentDate("2026-11-12", { from: "2026-11-10", to: "2026-11-20" }),
    { from: "2026-11-12", to: "2026-11-20" });
  assert.deepEqual(changeShipmentDate("2026-11-25", { from: "2026-11-10", to: "2026-11-20" }),
    { from: "2026-11-25", to: "2026-11-25" });
});

test("clearing a single day clears both bounds", () => {
  assert.deepEqual(changeShipmentDate("", { from: "2026-11-14", to: "2026-11-14" }),
    { from: "", to: "" });
});

test("open carryover is enabled only when the selected range includes today", () => {
  const today = "2026-12-11";
  assert.equal(shouldIncludeOpenCarryover({ from: today, to: today }, today), true);
  assert.equal(shouldIncludeOpenCarryover({ from: "2026-12-07", to: "2026-12-13" }, today), true);
  assert.equal(shouldIncludeOpenCarryover({ from: "2026-12-11", to: "" }, today), true);
  assert.equal(shouldIncludeOpenCarryover({ from: "2026-12-10", to: "2026-12-10" }, today), false);
  assert.equal(shouldIncludeOpenCarryover({ from: "2026-12-12", to: "2026-12-12" }, today), false);
  assert.equal(shouldIncludeOpenCarryover({ from: "", to: "" }, today), false);
});

test("carryover detection marks open previous-day rows and excludes closed or current-day rows", () => {
  assert.equal(isCarryoverShipment({ etaDate: "2026-12-10", status: "Angemeldet" }, "2026-12-11"), true);
  assert.equal(isCarryoverShipment({ etaDate: "2026-12-09", ataDate: "2026-12-10", status: "Verladen" }, "2026-12-11"), true);
  assert.equal(isCarryoverShipment({ etaDate: "2026-12-11", status: "Angemeldet" }, "2026-12-11"), false);
  assert.equal(isCarryoverShipment({ etaDate: "2026-12-10", ataDate: "2026-12-11", status: "Angekommen" }, "2026-12-11"), false);
  assert.equal(isCarryoverShipment({ etaDate: "2026-12-10", status: "Abgefertigt" }, "2026-12-11"), false);
  assert.equal(isCarryoverShipment({ etaDate: "2026-12-10", status: "Storniert" }, "2026-12-11"), false);
});
