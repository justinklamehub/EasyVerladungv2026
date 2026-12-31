import { checkData, event, records, WarehouseError, type Client, type WarehouseRecord } from "./model";

export type ArticleBulkRow = { line: number; number: string; name: string; ean: string; veEan: string; veFactor: string };
export type ArticleBulkResult = { line: number; number: string; status: "new" | "exists" | "error"; message: string };

/** Checks (and with commit creates) new articles only. Caller owns the transaction with the warehouse lock. */
export async function bulkArticles(client: Client, rows: ArticleBulkRow[], commit: boolean, username?: string) {
  const all: WarehouseRecord[] = await records(client);
  const numbers = new Set(all.filter((r) => r.kind === "article").map((r) => String(r.data.number)));
  const results: ArticleBulkResult[] = [];
  let created = 0;
  for (const row of rows) {
    const number = row.number.trim();
    const result = (status: ArticleBulkResult["status"], message: string) => results.push({ line: row.line, number, status, message });
    if (number && numbers.has(number)) { result("exists", "Artikelnummer vorhanden, wird nicht geändert."); continue; }
    try {
      // Excel turns long codes into 4,00462E+12, which destroys digits.
      if ([number, row.ean, row.veEan].some((v) => /^\d+([.,]\d+)?E\+\d+$/i.test(v.trim())))
        throw new WarehouseError("Code wurde von Excel gekürzt (z. B. 4,0E+12). Spalte als Text formatieren.");
      if (!number) throw new WarehouseError("Artikelnummer fehlt.");
      const factor = row.veFactor.trim();
      if (factor && !/^\d+([.,]\d{1,3})?$/.test(factor)) throw new WarehouseError("VE-Inhalt ist keine gültige Zahl.");
      const data = checkData("article", { number, name: row.name.trim(), ean: row.ean, veEan: row.veEan,
        veFactor: factor ? Number(factor.replace(",", ".")) : 1, active: true }, all);
      if (commit) await client.query("INSERT INTO einlagerung_records (kind,data) VALUES ('article',$1)", [JSON.stringify(data)]);
      // Later rows of the same file are checked against this one too.
      all.push({ id: -results.length - 1, kind: "article", data, updatedAt: "" });
      created++;
      result("new", "");
    } catch (error) {
      if (!(error instanceof WarehouseError)) throw error;
      result("error", error.message);
    }
  }
  if (commit && created) await event(client, username, "Angelegt", `${created} Artikel per CSV-Upload`);
  return { rows: results };
}
