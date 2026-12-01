import assert from "node:assert/strict";
import { test } from "node:test";
import { parseCsv } from "./bulk-csv";

const header = "Kennzeichen;Bezeichnung;LKW-Art;ETA Datum (JJJJ-MM-TT);ETA Zeit (HH:MM);Relation;Telefon;Bemerkungen";

test("bulk CSV retains all 48 shipments without license plates", () => {
  const csv = [header, ...Array.from({ length: 48 }, (_, i) =>
    `;${270001 + i};Abholung;14.12.2026;${String(i % 24).padStart(2, "0")}:00;Testrelation;;`)].join("\r\n");
  for (const internal of [false, true]) {
    const rows = parseCsv(csv, internal);
    assert.equal(rows.length, 48);
    assert.ok(rows.every(row => row.kennzeichen === "" && row.etaDate === "2026-12-14"));
    assert.equal(rows[0].etaTime, "00:00");
    assert.equal(rows[47].bezeichnung, "270048");
  }
});

test("only completely empty rows are skipped; incomplete rows remain editable", () => {
  const rows = parseCsv(`${header}\n;;;;;;;\n   \n;Nur Bezeichnung;;;;;;\nTEST-1;;Abholung;2026-12-01;08:00;Route;;`, false);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].bezeichnung, "Nur Bezeichnung");
  assert.equal(rows[1].kennzeichen, "TEST-1");
  assert.equal(rows[1].etaDate, "2026-12-01");
});

test("BOM, comma-separated CSV and missing optional license plate column work", () => {
  const rows = parseCsv("\uFEFFBezeichnung,LKW-Art,ETA Datum,ETA Zeit,Relation\nTest,abholung,1.12.2026,00:00,Route\n", false);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].kennzeichen, "");
  assert.equal(rows[0].lkwArt, "Abholung");
  assert.equal(rows[0].etaDate, "2026-12-01");
});

test("carrier import cannot set internal gate or spedition fields", () => {
  const csv = "Kennzeichen;Bezeichnung;Spedition;Sub-Spedition;Tor;Status\n;Test;Firma;Sub;3;Verladen";
  const carrier = parseCsv(csv, false)[0];
  assert.equal(carrier.tor, "");
  assert.equal(carrier.subSpedition, "");
  assert.equal(carrier._speditionName, undefined);
  const internal = parseCsv(csv, true)[0];
  assert.equal(internal.tor, "Tor 3");
  assert.equal(internal._speditionName, "Firma");
});
