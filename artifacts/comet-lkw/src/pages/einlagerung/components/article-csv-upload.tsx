import { useState } from "react";
import { useBulkCreateEinlagerungArticles } from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Upload } from "lucide-react";
import { useRefreshEinlagerung } from "../use-einlagerung";
import { errMsg } from "../lib";
import { ARTICLE_TEMPLATE, parseArticleCsv } from "./article-csv";

function downloadTemplate() {
  const url = URL.createObjectURL(new Blob([ARTICLE_TEMPLATE], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url; a.download = "artikel-vorlage.csv"; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function ArticleCsvUpload() {
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<ReturnType<typeof parseArticleCsv> | null>(null);
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);
  const bulk = useBulkCreateEinlagerungArticles();
  const refresh = useRefreshEinlagerung();
  const reset = () => { setRows(null); setError(""); setDone(false); bulk.reset(); };

  const send = async (data: ReturnType<typeof parseArticleCsv>, commit: boolean) => {
    setError("");
    try { await bulk.mutateAsync({ data: { rows: data, commit } }); if (commit) { setDone(true); refresh(); } }
    catch (e) { setError(errMsg(e)); }
  };
  const onFile = async (file: File | undefined) => {
    reset();
    if (!file) return;
    try {
      const buf = await file.arrayBuffer();
      let text: string;
      // Excel saves "CSV" as Windows-1252 unless UTF-8 is chosen.
      try { text = new TextDecoder("utf-8", { fatal: true }).decode(buf); } catch { text = new TextDecoder("windows-1252").decode(buf); }
      const parsed = parseArticleCsv(text);
      setRows(parsed);
      await send(parsed, false);
    } catch (e) { setError(errMsg(e)); }
  };

  const result = bulk.data?.rows ?? [];
  const count = (status: string) => result.filter((r) => r.status === status).length;
  const problems = result.filter((r) => r.status !== "new");

  return (
    <>
      <Button size="sm" variant="outline" onClick={() => { reset(); setOpen(true); }} data-testid="button-article-csv"><Upload className="w-4 h-4 mr-1" />CSV-Upload</Button>
      <Dialog open={open} onOpenChange={(o) => !bulk.isPending && setOpen(o)}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Artikel per CSV anlegen</DialogTitle>
            <DialogDescription>Nur neue Artikel werden angelegt, vorhandene bleiben unverändert. Spalten: Artikelnummer (Pflicht), Bezeichnung, EAN, VE-EAN, VE-Inhalt. In Excel die Nummern- und EAN-Spalten als Text formatieren.</DialogDescription>
          </DialogHeader>
          <Button size="sm" variant="outline" className="w-fit" onClick={downloadTemplate} data-testid="button-article-template">Vorlage herunterladen</Button>
          <Input type="file" accept=".csv,text/csv" disabled={bulk.isPending} data-testid="input-article-csv"
            onChange={(e) => { void onFile(e.target.files?.[0]); e.target.value = ""; }} />
          {bulk.isPending && <p className="text-sm text-slate-500">Wird verarbeitet…</p>}
          {error && <p className="text-sm text-red-700" data-testid="text-article-csv-error">{error}</p>}
          {result.length > 0 && (
            <div className="space-y-2 text-sm">
              <p className="font-medium" data-testid="text-article-csv-summary">{count("new")} {done ? "Artikel angelegt" : "neue Artikel"} · {count("exists")} bereits vorhanden · {count("error")} fehlerhaft</p>
              {problems.length > 0 && (
                <ul className="max-h-60 overflow-y-auto rounded-md border divide-y">
                  {problems.map((r) => <li key={r.line} className={`p-2 ${r.status === "error" ? "text-red-700" : "text-slate-600"}`}>Zeile {r.line} · {r.number || "ohne Nummer"}: {r.message}</li>)}
                </ul>
              )}
              {!done && rows && <Button disabled={bulk.isPending || !count("new")} onClick={() => void send(rows, true)} data-testid="button-article-csv-commit">{count("new")} Artikel anlegen</Button>}
            </div>
          )}
          {done && <Button variant="outline" onClick={() => setOpen(false)}>Schließen</Button>}
        </DialogContent>
      </Dialog>
    </>
  );
}
