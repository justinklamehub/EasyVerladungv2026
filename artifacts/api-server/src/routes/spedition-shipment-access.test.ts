import assert from "node:assert/strict";
import { test } from "node:test";
import { once } from "node:events";
import express from "express";
import { PgDialect } from "drizzle-orm/pg-core";
import { db, pool, shipmentsTable, speditionenTable, speditionPermissionsTable, lkwArtenTable } from "@workspace/db";
import { invalidatePermissionsCache } from "../lib/permissions";
import { isLkwArtAllowed } from "../lib/spedition-lkw-arten";
import shipmentsRouter from "./shipments";
import speditionenRouter from "./speditionen";
import lkwArtenRouter from "./lkw-arten";

test("truck type restrictions distinguish all, none, and intersection", () => {
  assert.equal(isLkwArtAllowed(1, [null, null]), true);
  assert.equal(isLkwArtAllowed(1, [[]]), false);
  assert.equal(isLkwArtAllowed(1, [[1, 2], [2]]), false);
  assert.equal(isLkwArtAllowed(2, [[1, 2], [2]]), true);
});

// Every database entry point is mocked. These requests never touch business data.
test("carrier selection and truck type restrictions are enforced over HTTP", async (t) => {
  const carriers = [
    { id: 1, name: "Own", allowed: [1, 2] as number[] | null, dailyShipmentLimit: null as number | null },
    { id: 2, name: "Edit", allowed: [2] as number[] | null, dailyShipmentLimit: null as number | null },
    { id: 3, name: "Read", allowed: null, dailyShipmentLimit: null },
    { id: 4, name: "Pending", allowed: null, dailyShipmentLimit: null },
    { id: 5, name: "Reverse", allowed: null, dailyShipmentLimit: null },
  ];
  let grants = [
    { grantingSpeditionId: 2, receivingSpeditionId: 1, permissionLevel: "edit" },
    { grantingSpeditionId: 3, receivingSpeditionId: 1, permissionLevel: "view" },
    { grantingSpeditionId: 4, receivingSpeditionId: 1, permissionLevel: "pending" },
    { grantingSpeditionId: 1, receivingSpeditionId: 5, permissionLevel: "edit" },
  ];
  const types = [
    { id: 1, name: "Abholung", aktiv: true, sortOrder: 0 },
    { id: 2, name: "Anlieferung", aktiv: true, sortOrder: 1 },
    { id: 3, name: "Gesperrt", aktiv: true, sortOrder: 2 },
    { id: 4, name: "Inaktiv", aktiv: false, sortOrder: 3 },
  ];
  let inserted: Record<string, any>[] = [];
  let updated: Record<string, any>[] = [];
  let concurrentConflict = false;
  let updateWhereSql = "";
  const existing: Record<string, any> = { id: 71, speditionId: 2, lkwArt: "Historisch", status: "Angemeldet", wareStatus: "nicht bereit", etaDate: "2026-11-09", etaTime: "08:00", kennzeichen: "ALT", subSpedition: "Alt" };
  let listRows = [existing];
  const dialect = new PgDialect();
  t.mock.method(db, "execute", async () => ({ rows: [
    { role: "speditions_bearbeiter", permission: "shipment.create", allowed: true },
    { role: "speditions_bearbeiter", permission: "shipment.edit", allowed: true },
    { role: "speditions_bearbeiter", permission: "shipment.reschedule", allowed: true },
    { role: "comet_admin", permission: "shipment.create", allowed: true },
    { role: "comet_admin", permission: "shipment.edit", allowed: true },
  ] }));
  t.mock.method(db, "select", (fields?: any) => ({
    from: (table: unknown) => {
      const rowsFor = (params?: any[]) => {
        if (table === speditionenTable) return carriers.filter((c) => !params || params.includes(c.id));
        if (table === speditionPermissionsTable) return grants.filter((g) => !params || params.includes(g.receivingSpeditionId));
        if (table === lkwArtenTable) return types;
        if (table === shipmentsTable) return fields?.count ? [{ count: 0 }] : listRows;
        return [];
      };
      const result = Promise.resolve(rowsFor());
      return Object.assign(result, {
        where: (where: any) => {
          const rows = rowsFor(dialect.sqlToQuery(where).params);
          return Object.assign(Promise.resolve(rows), {
            limit: async () => rows.slice(0, 1),
            orderBy: async () => rows,
          });
        },
        orderBy: async () => rowsFor(),
      });
    },
  }) as any);
  t.mock.method(db, "insert", (table: unknown) => ({
    values: (input: any) => ({ returning: async () => {
      if (table !== shipmentsTable) return [];
      const rows = (Array.isArray(input) ? input : [input]).map((row: any, i: number) => ({ id: 100 + i, ...row }));
      inserted.push(...rows);
      return rows;
    } }),
  }) as any);
  t.mock.method(db, "update", (table: unknown) => ({
    set: (input: any) => ({ where: (where: any) => ({ returning: async () => {
      updateWhereSql = dialect.sqlToQuery(where).sql;
      if (concurrentConflict) return [];
      if (table === speditionenTable) {
        if (input.allowedLkwArtIds !== undefined) carriers[0].allowed = input.allowedLkwArtIds;
        return [{ ...carriers[0], allowedLkwArtIds: carriers[0].allowed }];
      }
      updated.push(input);
      return [{ ...existing, ...input }];
    } }) }),
  }) as any);
  t.mock.method(pool, "query", async (query: string) => ({
    rows: query.startsWith("SELECT * FROM speditionen") ? carriers.map((c) => ({ ...c, allowed_lkw_art_ids: c.allowed })) : [],
    rowCount: 0,
  }) as any);
  invalidatePermissionsCache();
  t.after(() => invalidatePermissionsCache());
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.session = { userId: 900, role: req.get("x-role") ?? "speditions_bearbeiter", speditionId: req.get("x-no-carrier") ? null : 1 } as any;
    req.log = { error() {} } as any;
    next();
  });
  app.use("/api", shipmentsRouter, speditionenRouter, lkwArtenRouter);
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => { server.closeAllConnections(); server.close(); });
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const request = (path: string, body?: any, role?: string, method = body ? "POST" : "GET", noCarrier = false) =>
    fetch(`http://127.0.0.1:${address.port}/api${path}`, {
      method, headers: { "Content-Type": "application/json", ...(role ? { "x-role": role } : {}), ...(noCarrier ? { "x-no-carrier": "1" } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });

  await t.test("shipment search includes short IDs and retains carrier visibility limits", async () => {
    for (const term of ["71", "7", " 71 ", "alt"]) {
      const response = await request(`/shipments?search=${encodeURIComponent(term)}`);
      assert.equal(response.status, 200);
      assert.deepEqual((await response.json() as any[]).map(row => row.id), [71]);
    }
    assert.deepEqual(await (await request("/shipments?search=99999")).json(), []);
    listRows = [{ ...existing, speditionId: 999 }];
    assert.deepEqual(await (await request("/shipments?search=71")).json(), []);
    listRows = [existing];
  });

  await t.test("list places midnight ETA last even when ATA would otherwise put it first", async () => {
    listRows = [
      { ...existing, id: 72, etaTime: "00:00", ataDate: "2026-11-08", ataTime: "07:00" },
      { ...existing, id: 73, etaTime: "09:00" },
      { ...existing, id: 74, etaTime: "00:00:00" },
      existing,
    ];
    const response = await request("/shipments");
    assert.equal(response.status, 200);
    assert.deepEqual((await response.json() as any[]).map(row => row.id), [71, 73, 72, 74]);
    listRows = [existing];
  });

  await t.test("includeCarryover returns open previous-day shipments alongside the selected day", async () => {
    listRows = [
      { ...existing, id: 81, etaDate: "2026-11-07", status: "Angemeldet" },
      { ...existing, id: 82, etaDate: "2026-11-08", ataDate: "2026-11-08", status: "in Verladung" },
      { ...existing, id: 83, etaDate: "2026-11-08", status: "Verladen" },
      { ...existing, id: 84, etaDate: "2026-11-08", status: "Abgefertigt" },
      { ...existing, id: 85, etaDate: "2026-11-08", status: "Storniert" },
      { ...existing, id: 86, etaDate: "2026-11-09", status: "Angemeldet" },
      { ...existing, id: 87, etaDate: "2026-11-09", status: "Abgefertigt" },
      { ...existing, id: 88, etaDate: "2026-11-10", status: "Angemeldet" },
      { ...existing, id: 89, etaDate: "2026-11-07", status: "Angemeldet", speditionId: 999 },
    ];
    const withCarryover = await request("/shipments?dateFrom=2026-11-09&dateTo=2026-11-09&includeCarryover=true");
    assert.equal(withCarryover.status, 200);
    assert.deepEqual(
      new Set((await withCarryover.json() as any[]).map(row => row.id)),
      new Set([81, 82, 83, 86, 87]),
    );
    const strict = await request("/shipments?dateFrom=2026-11-09&dateTo=2026-11-09");
    assert.equal(strict.status, 200);
    assert.deepEqual(
      new Set((await strict.json() as any[]).map(row => row.id)),
      new Set([86, 87]),
    );
    listRows = [existing];
  });

  await t.test("list marks only own and received edit grants as creatable", async () => {
    const response = await request("/speditionen");
    assert.equal(response.status, 200);
    const rows = await response.json() as any[];
    assert.deepEqual(rows.filter((row) => row.canCreateShipment).map((row) => row.id), [1, 2]);
    assert.deepEqual(rows[1].allowedLkwArtIds, [2]);
  });
  await t.test("own and granted creation preserve chosen carrier", async () => {
    for (const speditionId of [undefined, 1, 2]) {
      const response = await request("/shipments", { speditionId, lkwArt: "Anlieferung" });
      assert.equal(response.status, 201);
      assert.equal((await response.json() as any).speditionId, speditionId ?? 1);
    }
  });
  await t.test("view, pending, reverse, unknown and revoked grants cannot create", async () => {
    const count = inserted.length;
    for (const speditionId of [3, 4, 5, 999]) {
      assert.equal((await request("/shipments", { speditionId, lkwArt: "Anlieferung" })).status, 403);
    }
    const previous = grants;
    grants = grants.filter((g) => g.grantingSpeditionId !== 2);
    assert.equal((await request("/shipments", { speditionId: 2, lkwArt: "Anlieferung" })).status, 403);
    grants = previous;
    assert.equal(inserted.length, count);
  });
  await t.test("type list and writes enforce actor and target restrictions", async () => {
    assert.deepEqual((await (await request("/lkw-arten")).json() as any[]).map((row) => row.id), [1, 2]);
    const count = inserted.length;
    for (const lkwArt of ["Abholung", "Gesperrt", "Inaktiv", "Unknown", ""]) {
      assert.equal((await request("/shipments", { speditionId: 2, lkwArt })).status, 403);
    }
    assert.equal(inserted.length, count);
    const original = carriers[0].allowed;
    carriers[0].allowed = [];
    assert.deepEqual(await (await request("/lkw-arten")).json(), []);
    assert.equal((await request("/shipments", { speditionId: 2, lkwArt: "Anlieferung" })).status, 403);
    carriers[0].allowed = null;
    assert.equal((await request("/shipments", { lkwArt: "Gesperrt" })).status, 201);
    assert.equal((await request("/shipments", { lkwArt: "Inaktiv" })).status, 403);
    carriers[0].allowed = original;
  });
  await t.test("bulk validates all carriers and types before any insert", async () => {
    const count = inserted.length;
    for (const bad of [{ speditionId: 3, lkwArt: "Anlieferung" }, { speditionId: 2, lkwArt: "Abholung" }]) {
      assert.equal((await request("/shipments/bulk", { shipments: [{ lkwArt: "Abholung" }, bad] })).status, 403);
    }
    assert.equal(inserted.length, count);
    assert.equal((await request("/shipments/bulk", { shipments: [{ lkwArt: "Abholung" }, { speditionId: 2, lkwArt: "Anlieferung" }] })).status, 201);
    assert.deepEqual(inserted.slice(-2).map((row) => row.speditionId), [1, 2]);
  });
  await t.test("daily limits are checked separately for each bulk target", async () => {
    carriers[1].dailyShipmentLimit = 1;
    const count = inserted.length;
    assert.equal((await request("/shipments/bulk", { shipments: [
      { lkwArt: "Abholung" },
      { speditionId: 2, lkwArt: "Anlieferung" },
      { speditionId: 2, lkwArt: "Anlieferung" },
    ] })).status, 429);
    assert.equal(inserted.length, count);
    carriers[1].dailyShipmentLimit = null;
  });
  await t.test("carrier can edit all carrier fields before COMET activity", async () => {
    Object.assign(existing, { cometBearbeitet: false, gesperrtFuerSpedition: false, wareStatus: "nicht bereit", ataDate: null, ataTime: null, tor: null, status: "Angemeldet" });
    const body = { etaDate: "2026-12-01", etaTime: "12:30", kennzeichen: "NEU", subSpedition: "Sub",
      bezeichnung: "Beschreibung", relation: "Neue Relation", bemerkungen: "Notiz", telefon: "123", lkwArt: "Anlieferung", wareStatus: "vorbereitet" };
    const response = await request("/shipments/71", body, undefined, "PATCH");
    assert.equal(response.status, 200);
    const result = await response.json() as any;
    for (const [field, value] of Object.entries(body)) assert.equal(result[field], value, field);
    assert.equal(result.cometBearbeitet, false);
    assert.match(updateWhereSql, /"comet_bearbeitet" IS NOT DISTINCT FROM/);
    assert.equal((await request("/shipments/71", { lkwArt: "Abholung" }, undefined, "PATCH")).status, 403);
    for (const body of [{ status: "Verladen" }, { tor: "Tor 1" }, { ataDate: "2026-12-01" }, { speditionId: 1 }, { cometBearbeitet: false }]) {
      assert.equal((await request("/shipments/71", body, undefined, "PATCH")).status, 403);
    }
  });
  await t.test("carriers can cancel own and edit-granted trucks only before any COMET activity", async () => {
    const clean = { cometBearbeitet: false, gesperrtFuerSpedition: false, wareStatus: "nicht bereit", ataDate: null, ataTime: null, tor: null, status: "Angemeldet", speditionId: 2 };
    for (const target of [1, 2]) {
      for (const status of ["Angemeldet", "Erwartet"]) {
        Object.assign(existing, clean, { speditionId: target, status });
        const response = await request("/shipments/71", { status: "Storniert" }, undefined, "PATCH");
        assert.equal(response.status, 200);
        const result = await response.json() as any;
        assert.equal(result.status, "Storniert");
        assert.equal(result.cometBearbeitet, false);
        assert.ok(result.statusChangedAt);
        assert.deepEqual(Object.keys(updated.at(-1)!).sort(), ["status", "statusChangedAt", "updatedAt", "updatedBy"].sort());
        assert.match(updateWhereSql, /"comet_bearbeitet" IS NOT DISTINCT FROM/);
        assert.match(updateWhereSql, /"ware_status" IS NOT DISTINCT FROM/);
        assert.match(updateWhereSql, /"spedition_id" =/);
      }
    }
    for (const activity of [
      { cometBearbeitet: true }, { gesperrtFuerSpedition: true }, { wareStatus: "ausgedruckt" },
      { ataDate: "2026-11-09" }, { ataTime: "09:00" }, { tor: "Tor 1" },
      ...["Angekommen", "in Verladung", "Verladen", "Abgefertigt", "Storniert"].map(status => ({ status })),
    ]) {
      Object.assign(existing, clean, activity);
      const count = updated.length;
      assert.equal((await request("/shipments/71", { status: "Storniert" }, undefined, "PATCH")).status, 403);
      assert.equal(updated.length, count);
    }
    for (const target of [3, 4, 5, 999]) {
      Object.assign(existing, clean, { speditionId: target });
      assert.equal((await request("/shipments/71", { status: "Storniert" }, undefined, "PATCH")).status, 403);
    }
    Object.assign(existing, clean);
    assert.equal((await request("/shipments/71", { status: "Storniert" }, "speditions_viewer", "PATCH")).status, 403);
    assert.equal((await request("/shipments/71", { status: "Storniert" }, undefined, "PATCH", true)).status, 403);
    const oldGrants = grants;
    grants = [];
    assert.equal((await request("/shipments/71", { status: "Storniert" }, undefined, "PATCH")).status, 403);
    grants = oldGrants;
    concurrentConflict = true;
    const count = updated.length;
    assert.equal((await request("/shipments/71", { status: "Storniert" }, undefined, "PATCH")).status, 409);
    assert.equal(updated.length, count);
    concurrentConflict = false;
  });
  await t.test("carrier ETA date stays locked after COMET activity; ETA time requires a released truck", async () => {
    for (const state of [
      { cometBearbeitet: true, gesperrtFuerSpedition: false, wareStatus: "nicht bereit", ataDate: null },
      { gesperrtFuerSpedition: true, wareStatus: "nicht bereit", ataDate: null },
      { gesperrtFuerSpedition: false, wareStatus: "ausgedruckt", ataDate: null },
      { gesperrtFuerSpedition: false, wareStatus: "nicht bereit", ataDate: "2026-11-09" },
      { gesperrtFuerSpedition: true, wareStatus: "ausgedruckt", ataDate: "2026-11-09" },
      { status: "in Verladung" },
      { tor: "Tor 1" },
    ]) {
      Object.assign(existing, { cometBearbeitet: false, gesperrtFuerSpedition: false, wareStatus: "nicht bereit", ataDate: null, ataTime: null, tor: null, status: "Angemeldet" });
      Object.assign(existing, state);
      const body = { kennzeichen: "NEU-123", subSpedition: "Neu", bezeichnung: "Neue Beschreibung" };
      const response = await request("/shipments/71", body, undefined, "PATCH");
      assert.equal(response.status, 200);
      const result = await response.json() as any;
      assert.equal(result.etaDate, existing.etaDate);
      assert.equal(result.etaTime, existing.etaTime);
      for (const [field, value] of Object.entries(body)) assert.equal(result[field], value);
      assert.equal(result.gesperrtFuerSpedition, existing.gesperrtFuerSpedition);
      assert.equal(result.wareStatus, existing.wareStatus);
      assert.equal(result.ataDate, existing.ataDate);
      assert.equal(result.lkwArt, "Historisch");
      assert.deepEqual(Object.keys(updated.at(-1)!).sort(),
        ["kennzeichen", "subSpedition", "bezeichnung", "updatedAt", "updatedBy"].sort());
      const count = updated.length;
      for (const [field, value] of Object.entries({ etaDate: "2027-01-01", relation: "Nein", lkwArt: "Anlieferung", bemerkungen: "Nein", telefon: "123", wareStatus: "vorbereitet" })) {
        assert.equal((await request("/shipments/71", { kennzeichen: "NICHT SPEICHERN", [field]: value }, undefined, "PATCH")).status, 403, field);
      }
      assert.equal((await request("/shipments/71/reschedule", { newDate: "2027-01-01" }, undefined, "PATCH")).status, 403);
      assert.equal(updated.length, count);
      for (const etaTime of ["15:45", null]) {
        const response = await request("/shipments/71", { etaTime }, undefined, "PATCH");
        assert.equal(response.status, existing.gesperrtFuerSpedition ? 403 : 200);
        if (!existing.gesperrtFuerSpedition) {
          assert.equal((await response.json() as any).etaTime, etaTime);
          assert.match(updateWhereSql, /"gesperrt_fuer_spedition" IS NOT DISTINCT FROM/, "concurrent locking is guarded");
        }
      }
    }
  });
  await t.test("locking, releasing and relocking control time changes for own and edit-granted carriers", async () => {
    for (const speditionId of [1, 2]) {
      for (const locked of [true, false, true]) {
        Object.assign(existing, { speditionId, cometBearbeitet: true, gesperrtFuerSpedition: locked });
        const count = updated.length;
        const response = await request("/shipments/71", { etaTime: "12:34", kennzeichen: "Nur zusammen speichern" }, undefined, "PATCH");
        assert.equal(response.status, locked ? 403 : 200);
        assert.equal(updated.length, count + (locked ? 0 : 1));
      }
    }
    existing.gesperrtFuerSpedition = false;
    assert.equal((await request("/shipments/71", { etaTime: "25:00" }, undefined, "PATCH")).status, 400);
    for (const speditionId of [3, 4, 5, 999]) {
      existing.speditionId = speditionId;
      assert.equal((await request("/shipments/71", { etaTime: "12:34" }, undefined, "PATCH")).status, 403);
    }
    existing.speditionId = 2;
  });
  await t.test("forbidden fields reject the entire request without partial saves", async () => {
    const count = updated.length;
    for (const [field, value] of Object.entries({
      etaDate: "2027-01-01", lkwArt: "Anlieferung", status: "Verladen", wareStatus: "vorbereitet",
      ataDate: null, ataTime: "17:00", relation: "Neu", bemerkungen: "Neu", telefon: "123",
      tor: "Tor 1", speditionId: 1, gesperrtFuerSpedition: false,
    })) {
      assert.equal((await request("/shipments/71", { kennzeichen: "NICHT SPEICHERN", [field]: value }, undefined, "PATCH")).status, 403, field);
    }
    assert.equal(updated.length, count);
  });
  await t.test("own and edit-granted carriers work; read-only, revoked and missing edit rights still deny changes", async () => {
    for (const target of [1, 2]) {
      existing.speditionId = target;
      assert.equal((await request("/shipments/71", { kennzeichen: "OK" }, undefined, "PATCH")).status, 200);
    }
    const count = updated.length;
    for (const target of [3, 4, 5, 999]) {
      existing.speditionId = target;
      assert.equal((await request("/shipments/71", { kennzeichen: "Nein" }, undefined, "PATCH")).status, 403);
    }
    existing.speditionId = 2;
    assert.equal((await request("/shipments/71", { kennzeichen: "Nein" }, "speditions_viewer", "PATCH")).status, 403);
    assert.equal((await request("/shipments/71", { kennzeichen: "Nein" }, undefined, "PATCH", true)).status, 403);
    const original = grants;
    grants = grants.filter(g => g.grantingSpeditionId !== 2);
    assert.equal((await request("/shipments/71", { kennzeichen: "Nein" }, undefined, "PATCH")).status, 403);
    grants = original;
    assert.equal(updated.length, count);
  });
  await t.test("transport fields support clearing and reject malformed values", async () => {
    Object.assign(existing, { cometBearbeitet: false, gesperrtFuerSpedition: false, wareStatus: "nicht bereit", ataDate: null, ataTime: null, tor: null, status: "Angemeldet" });
    assert.equal((await request("/shipments/71", { kennzeichen: null, etaTime: null, subSpedition: null, bezeichnung: null }, undefined, "PATCH")).status, 200);
    assert.equal(updated.at(-1)!.subSpedition, null);
    assert.equal(updated.at(-1)!.bezeichnung, null);
    const count = updated.length;
    for (const body of [{ etaTime: "25:00" }, { etaTime: "12:99" }, { kennzeichen: {} }, { subSpedition: 1 }, { bezeichnung: {} }]) {
      assert.equal((await request("/shipments/71", body, undefined, "PATCH")).status, 400);
    }
    assert.equal(updated.length, count);
  });
  await t.test("internal editors retain full field access", async () => {
    existing.cometBearbeitet = true;
    existing.gesperrtFuerSpedition = true;
    const response = await request("/shipments/71", { etaDate: "2027-01-01", etaTime: "15:45", lkwArt: "Anlieferung", bemerkungen: "COMET" }, "comet_admin", "PATCH");
    assert.equal(response.status, 200);
    const result = await response.json() as any;
    assert.equal(result.etaDate, "2027-01-01");
    assert.equal(result.etaTime, "15:45");
    assert.equal(result.cometBearbeitet, true);
  });
  await t.test("carrier cannot change the date through the weekly reschedule action either", async () => {
    const count = updated.length;
    assert.equal((await request("/shipments/71/reschedule", { newDate: "2027-01-01" }, undefined, "PATCH")).status, 403);
    assert.equal(updated.length, count);
  });
  await t.test("weekly reschedule allows untouched shipments only with carrier edit access", async () => {
    Object.assign(existing, { cometBearbeitet: false, gesperrtFuerSpedition: false, wareStatus: "nicht bereit", ataDate: null, ataTime: null, tor: null, status: "Angemeldet", speditionId: 2 });
    const response = await request("/shipments/71/reschedule", { newDate: "2027-01-01" }, undefined, "PATCH");
    assert.equal(response.status, 200);
    assert.equal((await response.json() as any).etaDate, "2027-01-01");
    for (const target of [3, 4, 5, 999]) {
      existing.speditionId = target;
      assert.equal((await request("/shipments/71/reschedule", { newDate: "2027-01-01" }, undefined, "PATCH")).status, 403);
    }
    existing.speditionId = 2;
    assert.equal((await request("/shipments/71/reschedule", { newDate: "2027-01-01" }, undefined, "PATCH", true)).status, 403);
    Object.assign(existing, { cometBearbeitet: true });
  });
  await t.test("concurrent COMET activity rejects broad carrier edits and reschedules", async () => {
    Object.assign(existing, { cometBearbeitet: false, gesperrtFuerSpedition: false, wareStatus: "nicht bereit", ataDate: null, ataTime: null, tor: null, status: "Angemeldet", speditionId: 2 });
    concurrentConflict = true;
    try {
      for (const [path, body] of [
        ["/shipments/71", { etaDate: "2027-01-01", kennzeichen: "Keine Teiländerung" }],
        ["/shipments/71", { etaTime: "15:45", kennzeichen: "Keine Teiländerung" }],
        ["/shipments/71/reschedule", { newDate: "2027-01-01" }],
      ] as const) {
        const count = updated.length;
        assert.equal((await request(path, body, undefined, "PATCH")).status, 409);
        assert.match(updateWhereSql, /"comet_bearbeitet" IS NOT DISTINCT FROM/);
        assert.match(updateWhereSql, /"ware_status" IS NOT DISTINCT FROM/);
        assert.equal(updated.length, count);
      }
    } finally {
      concurrentConflict = false;
    }
  });
  await t.test("role permissions and missing carrier fail closed; COMET remains unrestricted", async () => {
    assert.equal((await request("/shipments", { lkwArt: "Abholung" }, "speditions_viewer")).status, 403);
    assert.equal((await request("/shipments", { lkwArt: "Abholung" }, undefined, "POST", true)).status, 403);
    assert.equal((await request("/shipments", { speditionId: 3, lkwArt: "Gesperrt" }, "comet_admin")).status, 201);
    assert.equal((await request("/speditionen/1", { allowedLkwArtIds: null }, undefined, "PATCH")).status, 403);
    assert.equal((await request("/speditionen/1", { allowedLkwArtIds: ["1"] }, "comet_admin", "PATCH")).status, 400);
  });
  await t.test("admin can persist all, none, and selected types; omissions preserve restrictions", async () => {
    for (const allowedLkwArtIds of [null, [], [2]]) {
      assert.equal((await request("/speditionen/1", { allowedLkwArtIds }, "comet_admin", "PATCH")).status, 200);
      const rows = await (await request("/speditionen")).json() as any[];
      assert.deepEqual(rows[0].allowedLkwArtIds, allowedLkwArtIds);
    }
    assert.equal((await request("/speditionen/1", { bemerkungen: "unchanged rule" }, "comet_admin", "PATCH")).status, 200);
    assert.deepEqual(carriers[0].allowed, [2]);
    for (const allowedLkwArtIds of [[-1], [1.5], "all", {}]) {
      assert.equal((await request("/speditionen/1", { allowedLkwArtIds }, "comet_admin", "PATCH")).status, 400);
    }
  });
});
