import { after, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { pool } from "@workspace/db";
import { bulkArticles } from "./article-bulk";

after(async () => { await pool.end(); });

test("bulk upload checks first, creates only valid new articles and never changes existing ones", async () => {
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    const a = `T-${randomUUID()}`, row = (line: number, number: string, extra = {}) => ({ line, number, name: "Test", ean: "", veEan: "", veFactor: "", ...extra });
    const rows = [row(2, a, { veFactor: "2,5" }), row(3, a), row(4, ""), row(5, a + "x", { ean: "4,00462E+12" }), row(6, a + "y", { ean: a })];
    const count = async () => (await c.query("SELECT data FROM einlagerung_records WHERE kind='article' AND data->>'number' LIKE $1", [a + "%"])).rows;
    const check = await bulkArticles(c, rows, false);
    assert.deepEqual(check.rows.map((r) => r.status), ["new", "error", "error", "error", "error"]);
    assert.equal((await count()).length, 0);
    await bulkArticles(c, rows, true, "Test");
    const saved = await count();
    assert.equal(saved.length, 1);
    assert.equal(saved[0].data.veFactor, 2.5);
    assert.equal((await bulkArticles(c, [row(2, a, { name: "Neu" })], true)).rows[0].status, "exists");
    assert.equal((await count())[0].data.name, "Test");
  } finally { await c.query("ROLLBACK"); c.release(); }
});
