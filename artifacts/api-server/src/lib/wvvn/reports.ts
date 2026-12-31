import { pool, type PoolClient } from "@workspace/db";
import { createEmailTransport } from "../email";
import { logger } from "../logger";
import { audit, buildCsv, settings, transaction, WvvnError } from "./model";

export function recipients(input: string) {
  const list = [...new Set(input.split(/[;,\n]/).map((s) => s.trim()).filter(Boolean))];
  if (list.some((s) => !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(s))) throw new WvvnError("Bitte gültige E-Mail-Adressen mit Komma oder Semikolon trennen.");
  return list;
}
export function remarkText(rows: { id: number; remark: string }[]) {
  return rows.length ? `\nBemerkungen:\n${rows.map((r) => `Liste #${r.id}: ${r.remark}`).join("\n")}\n` : "";
}
export function berlinNow(now = new Date()) {
  const date = now.toLocaleDateString("sv-SE", { timeZone: "Europe/Berlin" });
  const time = now.toLocaleTimeString("de-DE", { timeZone: "Europe/Berlin", hour: "2-digit", minute: "2-digit", hour12: false });
  return { date, time };
}
export function reportWindow(now = new Date(), manual = false) {
  const today = berlinNow(now).date;
  const previous = new Date(`${today}T12:00:00Z`);
  previous.setUTCDate(previous.getUTCDate() - 1);
  return { date: manual ? today : previous.toISOString().slice(0, 10), cutoffDate: manual ? null : today };
}
/** Caller owns the transaction. This only creates the immutable snapshot; never sends mail. */
export async function prepareReport(c: PoolClient, mode: string, now: Date, manual = false, actor = "Automatik") {
  const { date, cutoffDate } = reportWindow(now, manual);
  const pending = await c.query("SELECT * FROM wvvn_reports WHERE mode=$1 AND status IN ('pending','failed') ORDER BY id LIMIT 1", [mode]);
  if (pending.rowCount) return pending.rows[0];
  if (!manual && (await c.query("SELECT 1 FROM wvvn_reports WHERE mode=$1 AND automatic_day=$2", [mode, date])).rowCount) return null;
   const closed = await c.query(`SELECT id FROM wvvn_sessions WHERE status='done' AND deleted_at IS NULL AND legacy_id IS NULL AND report_id IS NULL AND mode=$1
    AND ($2::text IS NULL OR finished_at < ($2::date::timestamp AT TIME ZONE 'Europe/Berlin')) ORDER BY id`, [mode, cutoffDate]);
  if (!closed.rowCount) return null;
  const ids = closed.rows.map((row) => row.id);
  const rows = await c.query(`SELECT i.*,s.netto,s.kware,s.remark,s.defect FROM wvvn_items i JOIN wvvn_sessions s ON s.id=i.session_id
    WHERE s.id=ANY($1::integer[]) AND i.deleted_at IS NULL ORDER BY i.id`, [ids]);
  const runningNo = Number((await c.query("SELECT COALESCE(MAX(running_no),0)+1 AS n FROM wvvn_reports WHERE mode=$1", [mode])).rows[0].n);
  const r = await c.query(`INSERT INTO wvvn_reports(mode,report_date,running_no,status,csv,automatic_day)
    VALUES($1,$2,$3,'pending',$4,$5) RETURNING *`, [mode, date, runningNo, buildCsv(rows.rows), manual ? null : date]);
  await c.query("UPDATE wvvn_sessions SET report_id=$1 WHERE id=ANY($2::integer[])", [r.rows[0].id, ids]);
  await audit(c, actor, "Tagesbericht erstellt", `${mode} Nr. ${runningNo}, ${ids.length} abgeschlossene Listen. ${manual ? "Manueller Versand bis jetzt." : `Tagesabschluss ${date} (Berlin), einschließlich älterer noch nicht gemeldeter Abschlüsse.`}`);
  return r.rows[0];
}
const modeName = (mode: string) => mode === "WERKSVERKAUF" ? "Werksverkauf" : "Vernichtung";
type Settings = Awaited<ReturnType<typeof settings>>;
const recipientsFor = (s: Settings, mode: string) => recipients(mode === "WERKSVERKAUF" ? s.salesRecipients : s.destructionRecipients);
async function mailSettings(c: PoolClient): Promise<Record<string, string>> {
  return Object.fromEntries((await c.query("SELECT key,value FROM settings WHERE key LIKE 'smtp_%' OR key='email_from'")).rows.map((row) => [row.key, row.value ?? ""]));
}
/** Sends one report snapshot. Returns an error text instead of throwing for mail failures. */
export async function deliverReport(c: PoolClient, r: any, to: string[], actor: string, createTransport = createEmailTransport): Promise<string | null> {
  const appSettings = await mailSettings(c);
  const from = appSettings.email_from || process.env.SMTP_FROM;
  // A failed repeat must not make an already delivered report eligible for automatic retries.
  const wasSent = r.status === "sent";
  const fail = async (status: string, message: string) => {
    await c.query("UPDATE wvvn_reports SET status=$2,error=$3 WHERE id=$1",
      [r.id, wasSent ? "sent" : status, wasSent ? `Erneuter Versand: ${message}` : message]);
    return message;
  };
  if (!from) return fail("failed", "Kein Absender in den zentralen E-Mail-Einstellungen hinterlegt.");
  if (!wasSent) await c.query("UPDATE wvvn_reports SET status='sending',error='' WHERE id=$1", [r.id]);
  const remarks = (await c.query("SELECT id,remark FROM wvvn_sessions WHERE report_id=$1 AND remark<>'' ORDER BY id", [r.id])).rows;
  let transport: ReturnType<typeof createEmailTransport> | undefined;
  try {
    transport = createTransport(appSettings);
    const info = await transport.sendMail({
      from, to, subject: `${r.mode} (${r.report_date}) Nr. ${r.running_no}`,
      text: `Anbei der Bericht ${r.mode} für ${r.report_date}, Nr. ${r.running_no}.\nEr enthält die noch nicht gemeldeten abgeschlossenen Listen des Berichtstages sowie gegebenenfalls ältere offene Meldungen. Der automatische Tagesabschluss erfolgt um 00:00 Uhr (Europe/Berlin). Bereits versandte Berichte bleiben bei späteren Listenkorrekturen unverändert.\n` + remarkText(remarks),
      attachments: [{ filename: `${r.mode}_${r.report_date}_Nr${r.running_no}.csv`, content: Buffer.from(r.csv, "utf8"), contentType: "text/csv; charset=utf-8" }],
    });
    if ((info as any).rejected?.length) throw Object.assign(new Error("Mindestens ein Empfänger wurde abgelehnt."), { uncertain: true });
    await c.query("UPDATE wvvn_reports SET status='sent',sent_at=now(),error='' WHERE id=$1", [r.id]);
    await audit(c, actor, wasSent ? "Bericht erneut versendet" : "Tagesbericht versendet", `${r.mode} Nr. ${r.running_no} an ${to.join(", ")}`);
    return null;
  } catch (error: any) {
    const safelyRejected = !error.uncertain && (Number(error.responseCode) >= 400 || ["ECONNECTION", "EDNS", "EAUTH"].includes(error.code));
    logger.error({ reportId: r.id, errorCode: error.code, responseCode: error.responseCode }, "WVVN report delivery failed");
    const cause = [error.code, error.responseCode].filter(Boolean).join(" ") || "unbekannt";
    return fail(safelyRejected ? "failed" : "uncertain", safelyRejected
      ? `Mailserver nicht erreichbar oder Versand abgelehnt (Fehler ${cause}). Zentrale E-Mail-Einstellungen prüfen.`
      : `Zustellung unklar (Fehler ${cause}). Keine automatische Wiederholung; Mailserver und Empfänger prüfen.`);
  } finally { transport?.close(); }
}
// A separate session advisory lock spans enqueue+SMTP. Report snapshots and assignments
// are committed before SMTP, so uncertain delivery is never automatically duplicated.
async function withSendLock(fn: (lock: PoolClient) => Promise<{ message: string }>) {
  const lock = await pool.connect();
  let acquired = false;
  try {
    acquired = (await lock.query("SELECT pg_try_advisory_lock(743169) AS locked")).rows[0].locked;
    if (!acquired) return { message: "Ein Berichtsversand läuft bereits." };
    return await fn(lock);
  } finally {
    if (acquired) await lock.query("SELECT pg_advisory_unlock(743169)");
    lock.release();
  }
}
export async function sendReports(manual = false, actor = "Automatik") {
  return withSendLock(async (lock) => {
    const s = await settings(lock);
    if (!manual && !s.mailEnabled) return { message: "Automatischer Versand ist deaktiviert." };
    // At/after local midnight, report the day that has just finished.
    // Later ticks also catch a missed midnight run, but never include today's work.
    let sent = 0;
    const problems: string[] = [];
    for (const mode of ["WERKSVERKAUF", "VERNICHTUNG"]) {
      const to = recipientsFor(s, mode);
      if (!to.length) {
        if (manual) problems.push(`${modeName(mode)}: Kein Empfänger eingestellt.`);
        continue;
      }
      const r = await transaction((c) => prepareReport(c, mode, new Date(), manual, actor));
      if (!r) continue;
      const error = await deliverReport(lock, r, to, actor);
      if (error) problems.push(`${modeName(mode)} Nr. ${r.running_no}: ${error}`);
      else sent++;
    }
    const done = sent ? `${sent} Bericht(e) versendet.` : "";
    if (manual && problems.length) throw new WvvnError([done, ...problems].filter(Boolean).join(" "), 502);
    return { message: done || "Nichts versendet: Es gibt keine neuen abgeschlossenen Listen. Offene Listen zuerst abschließen; bereits gesendete Berichte unten über „Erneut senden“ verschicken." };
  });
}
export async function resendReport(id: number, actor: string) {
  return withSendLock(async (lock) => {
    const r = (await lock.query("SELECT * FROM wvvn_reports WHERE id=$1", [id])).rows[0];
    if (!r) throw new WvvnError("Bericht nicht gefunden.", 404);
    if (r.legacy_id != null || !r.csv) throw new WvvnError("Archivberichte können nicht erneut versendet werden.");
    const to = recipientsFor(await settings(lock), r.mode);
    if (!to.length) throw new WvvnError(`Kein Empfänger für ${modeName(r.mode)} eingestellt.`);
    const error = await deliverReport(lock, r, to, actor);
    if (error) throw new WvvnError(error, 502);
    return { message: `Bericht Nr. ${r.running_no} (${modeName(r.mode)}) an ${to.join(", ")} übergeben.` };
  });
}
