import { parseCsv } from "../../stempeluhr/csv";

export const ARTICLE_TEMPLATE = "\uFEFFArtikelnummer;Bezeichnung;EAN;VE-EAN;VE-Inhalt\r\n";

export function parseArticleCsv(text: string) {
  const rows = parseCsv(text);
  if (!rows.length) throw new Error("Die Datei enthält keine Artikelzeilen.");
  if (rows.length > 5000) throw new Error("Höchstens 5000 Artikel je Datei.");
  if (!("artikelnummer" in rows[0])) throw new Error("Spalte „Artikelnummer“ fehlt. Bitte die Vorlage verwenden.");
  const unknown = Object.keys(rows[0]).filter((k) => !["artikelnummer", "bezeichnung", "ean", "ve-ean", "ve-inhalt"].includes(k));
  if (unknown.length) throw new Error(`Unbekannte Spalte: ${unknown.join(", ")}. Bitte die Vorlage verwenden.`);
  return rows.map((r, i) => ({ line: i + 2, number: r.artikelnummer, name: r.bezeichnung ?? "", ean: r.ean ?? "", veEan: r["ve-ean"] ?? "", veFactor: r["ve-inhalt"] ?? "" }));
}
