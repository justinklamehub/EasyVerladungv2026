import assert from "node:assert/strict";
import { test } from "node:test";
import { ARTICLE_TEMPLATE, parseArticleCsv } from "./article-csv";

test("template columns are read as text, leading zeros stay", () => {
  assert.deepEqual(parseArticleCsv(ARTICLE_TEMPLATE + "0012;Rot;4004621095021;;\r\n"),
    [{ line: 2, number: "0012", name: "Rot", ean: "4004621095021", veEan: "", veFactor: "" }]);
});
test("missing number column, unknown column and empty file are rejected", () => {
  assert.throws(() => parseArticleCsv("Bezeichnung\nx"), /Artikelnummer/);
  assert.throws(() => parseArticleCsv("Artikelnummer;Preis\n1;2"), /Unbekannte Spalte/);
  assert.throws(() => parseArticleCsv(ARTICLE_TEMPLATE), /keine Artikelzeilen/);
});
