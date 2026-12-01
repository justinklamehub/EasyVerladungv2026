const LKW_ART_OPTIONS = ["Container", "Anlieferung", "Abholung", "Retoure", "Sattelzug", "Wechselbrücke", "Sonstige", "Korrektur"];
const STATUS_OPTIONS = ["Angemeldet", "Angekommen", "in Verladung", "Verladen"];
const TOR_OPTIONS = [...Array.from({ length: 18 }, (_, i) => `Tor ${i + 1}`), "Tor A", "Tor B", "Tor C"];

export interface ParsedRow {
  kennzeichen: string;
  bezeichnung: string;
  lkwArt: string;
  etaDate: string;
  etaTime: string;
  tor: string;
  status: string;
  subSpedition: string;
  relation: string;
  telefon: string;
  bemerkungen: string;
  _speditionName?: string;
}

function normalizeLkwArt(raw: string): string {
  return LKW_ART_OPTIONS.find(opt => opt.toLowerCase() === raw.toLowerCase().trim()) ?? raw.trim();
}

function normalizeStatus(raw: string): string {
  return STATUS_OPTIONS.find(opt => opt.toLowerCase() === raw.toLowerCase().trim()) ?? "";
}

function normalizeTor(raw: string): string {
  const lower = raw.toLowerCase().trim().replace(/\s+/g, " ");
  const match = TOR_OPTIONS.find(opt => opt.toLowerCase() === lower);
  if (match) return match;
  const m = raw.match(/\d+/);
  return m ? `Tor ${m[0]}` : raw.trim();
}

function parseDate(raw: string): string {
  const trimmed = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
  const m = trimmed.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/);
  return m ? `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}` : "";
}

export function parseCsv(text: string, isCometUser: boolean): ParsedRow[] {
  const lines = text.split(/\r?\n/).filter(l => l.trim());
  if (lines.length < 2) return [];
  const sep = lines[0].includes(";") ? ";" : ",";
  const headers = lines[0].split(sep).map(h => h.trim().replace(/^\uFEFF/, "").toLowerCase());
  const idx = (keywords: string[]): number => {
    for (const kw of keywords) {
      const i = headers.findIndex(h => h.includes(kw));
      if (i >= 0) return i;
    }
    return -1;
  };
  const colKennzeichen = idx(["kennzeichen", "license", "kfz"]);
  const colBezeichnung = idx(["bezeichnung", "title", "name", "description"]);
  const colLkwArt = idx(["lkw-art", "lkwart", "art", "type", "fahrzeug"]);
  const colEtaDate = idx(["datum", "date", "eta dat"]);
  const colEtaTime = idx(["zeit", "time", "eta z"]);
  const colTor = isCometUser ? idx(["tor", "gate", "dock"]) : -1;
  const colStatus = idx(["status"]);
  const colSpedition = isCometUser ? idx(["spedition"]) : -1;
  const colSubSpedition = isCometUser ? idx(["sub-spedition", "subspedition", "sub_spedition"]) : -1;
  const colRelation = idx(["relation", "route", "strecke"]);
  const colTelefon = idx(["telefon", "phone", "tel"]);
  const colBemerkungen = idx(["bemerkung", "remark", "notiz", "note", "comment"]);
  const rows: ParsedRow[] = [];
  for (let i = 1; i < lines.length; i++) {
    const cells = lines[i].split(sep);
    // Kennzeichen is optional, just as in manual bulk entry.
    // Keep incomplete rows visible for validation; skip only entirely empty rows.
    if (cells.every(cell => !cell.trim())) continue;
    const get = (col: number) => col >= 0 ? (cells[col] ?? "").trim() : "";
    const speditionName = isCometUser ? get(colSpedition) : "";
    rows.push({
      kennzeichen: get(colKennzeichen),
      bezeichnung: get(colBezeichnung),
      lkwArt: normalizeLkwArt(get(colLkwArt)),
      etaDate: parseDate(get(colEtaDate)),
      etaTime: get(colEtaTime),
      tor: isCometUser ? normalizeTor(get(colTor)) : "",
      status: normalizeStatus(get(colStatus)) || "Angemeldet",
      subSpedition: isCometUser ? get(colSubSpedition) : "",
      relation: get(colRelation),
      telefon: get(colTelefon),
      bemerkungen: get(colBemerkungen),
      ...(speditionName ? { _speditionName: speditionName } : {}),
    });
  }
  return rows;
}
