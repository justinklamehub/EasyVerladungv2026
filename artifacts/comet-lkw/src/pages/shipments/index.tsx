import { useState, useMemo, useEffect, useRef, useCallback } from "react";
import { useShipmentRefreshOptions } from "./use-shipment-refresh";
import { useListShipments, useListSpeditionen, useUpdateShipment, useLockShipment, useUnlockShipment, Shipment } from "@workspace/api-client-react";
import { format } from "date-fns";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Checkbox } from "@/components/ui/checkbox";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Search, Loader2, Plus, Lock, LockOpen, ArrowRight, ArrowUp, ArrowDown, ChevronsUpDown, X, Download, FileSpreadsheet, Wifi, WifiOff, ClipboardCheck, SlidersHorizontal, RotateCcw, GripVertical, BookTemplate, AlertTriangle, ChevronDown, ListChecks } from "lucide-react";
import * as XLSX from "xlsx";
import { ShipmentDrawer } from "./components/shipment-drawer";
import { InlineShipmentSelect } from "./components/inline-shipment-select";
import { BulkCreateDialog, type RowData } from "./components/bulk-create-dialog";
import { TemplatesDialog, type TemplateRow } from "./components/templates-dialog";
import { useAuth } from "@/contexts/auth-context";
import { useToast } from "@/hooks/use-toast";
import { useQueryClient, useQuery } from "@tanstack/react-query";
import { getListShipmentsQueryKey } from "@workspace/api-client-react";
import { useSocketStatus } from "@/hooks/use-socket";
import { usePermissions } from "@/hooks/use-permissions";
import { slaWarning, SlaThresholds, SLA_DEFAULTS } from "@/lib/sla";
import { resolveWorkViewDates, type WorkViewDate } from "@workspace/api-zod/shipment-work-views";
import { useLiveFilters } from "@/lib/live-view-control";
import { printDeckblatt } from "@/lib/print-deckblatt";
import { Printer, ChevronsRight } from "lucide-react";
import { stableShipmentComparison, midnightEtaComparison } from "./stable-sort";
import { buildExportRows } from "./export-rows";
import { changeShipmentDate, isCarryoverShipment, shouldIncludeOpenCarryover } from "./date-filter";
import { updateShipmentSpeditionen } from "./bulk-spedition-update";
import { SHIPMENT_PRINT_PERMISSION, SHIPMENT_ADVANCE_PERMISSION, nextShipmentStatus, isInternalShipmentActionRole, hasCometShipmentActivity } from "@workspace/api-zod/shipment-actions";
import { getShipmentDeckblatt, useMarkShipmentPrinted, useAdvanceShipmentStatus, getGetShipmentQueryKey, getGetShipmentHistoryQueryKey, type ShipmentStatusAdvanceInput } from "@workspace/api-client-react";

const STATUS_OPTIONS = ["Angemeldet", "Angekommen", "in Verladung", "Verladen", "Abgefertigt", "Storniert"];
const WARE_STATUS_OPTIONS = ["nicht bereit", "vorbereitet", "ausgedruckt"];
const LKW_ART_OPTIONS = ["Container", "Anlieferung", "Abholung", "Sattelzug", "Wechselbrücke", "Sonstige"];
const TOR_OPTIONS = [...Array.from({ length: 18 }, (_, i) => `Tor ${i + 1}`), "Tor A", "Tor B", "Tor C"];

type SortField = "kennzeichen" | "etaDate" | "status" | "tor" | "speditionName";
type SortDir = "asc" | "desc";

type ColKey =
  | "id" | "kennzeichen" | "spedition" | "subspedition"
  | "art" | "relation" | "bezeichnung" | "ladeliste"
  | "eta" | "status" | "ware" | "tor"
  | "gesperrt" | "cometBearbeitet" | "telefon" | "bemerkungen"
  | "createdBy" | "createdAt" | "updatedBy" | "updatedAt";

const COLUMN_DEFS: { key: ColKey; label: string }[] = [
  { key: "id",              label: "ID" },
  { key: "kennzeichen",     label: "Kennzeichen" },
  { key: "spedition",       label: "Spedition" },
  { key: "subspedition",    label: "Sub-Spedition" },
  { key: "art",             label: "Art (LKW-Typ)" },
  { key: "relation",        label: "Relation" },
  { key: "bezeichnung",     label: "Bezeichnung" },
  { key: "ladeliste",       label: "Ladeliste" },
  { key: "eta",             label: "ETA / ATA" },
  { key: "status",          label: "Status" },
  { key: "ware",            label: "Ware" },
  { key: "tor",             label: "Tor" },
  { key: "gesperrt",        label: "Gesperrt" },
  { key: "cometBearbeitet", label: "COMET bearbeitet" },
  { key: "telefon",         label: "Telefon" },
  { key: "bemerkungen",     label: "Bemerkungen" },
  { key: "createdBy",       label: "Erstellt von" },
  { key: "createdAt",       label: "Erstellt am" },
  { key: "updatedBy",       label: "Aktualisiert von" },
  { key: "updatedAt",       label: "Aktualisiert am" },
];

const DEFAULT_COLS: Record<ColKey, boolean> = {
  id: true,
  kennzeichen: true,
  spedition: true,
  subspedition: false,
  art: true,
  relation: true,
  bezeichnung: true,
  ladeliste: false,
  eta: true,
  status: true,
  ware: true,
  tor: true,
  gesperrt: false,
  cometBearbeitet: false,
  telefon: false,
  bemerkungen: false,
  createdBy: false,
  createdAt: false,
  updatedBy: false,
  updatedAt: false,
};

const DEFAULT_ORDER: ColKey[] = COLUMN_DEFS.map((c) => c.key);

const STORAGE_KEY = "shipments_col_vis_v3";
const SERVER_PREF_KEY = "shipments_col_visibility";

type ColPrefs = { visibility: Record<ColKey, boolean>; order: ColKey[] };

function loadColPrefs(): ColPrefs {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      const visibility = { ...DEFAULT_COLS, ...(parsed.visibility ?? parsed) };
      const order: ColKey[] = Array.isArray(parsed.order)
        ? [...new Set([...parsed.order.filter((k: string) => DEFAULT_ORDER.includes(k as ColKey)), ...DEFAULT_ORDER])] as ColKey[]
        : [...DEFAULT_ORDER];
      return { visibility, order };
    }
  } catch {}
  return { visibility: { ...DEFAULT_COLS }, order: [...DEFAULT_ORDER] };
}

function saveColPrefsLocal(prefs: ColPrefs) {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs)); } catch {}
}

function SortIcon({ field, sortField, sortDir }: { field: SortField; sortField: SortField; sortDir: SortDir }) {
  if (sortField !== field) return <ChevronsUpDown className="w-3 h-3 ml-1 text-slate-400 inline" />;
  return sortDir === "asc"
    ? <ArrowUp className="w-3 h-3 ml-1 text-primary inline" />
    : <ArrowDown className="w-3 h-3 ml-1 text-primary inline" />;
}

const STATUS_COLOR: Record<string, string> = {
  "Angemeldet": "bg-slate-100 text-slate-700 border-slate-200",
  "Erwartet": "bg-blue-50 text-blue-700 border-blue-200",
  "Angekommen": "bg-green-50 text-green-700 border-green-200",
  "in Verladung": "bg-orange-50 text-orange-700 border-orange-200",
  "Verladen": "bg-yellow-50 text-yellow-700 border-yellow-200",
  "Abgefertigt": "bg-teal-50 text-teal-700 border-teal-200",
  "Storniert": "bg-red-50 text-red-700 border-red-200",
};

export default function ShipmentsPage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { isConnected } = useSocketStatus();
  const role = user?.role ?? "";
  const isCometUser = ["comet_admin", "comet_leitstand", "comet_lager"].includes(role);
  const permissions = usePermissions();
  const canCreate = !!permissions["shipment.create"];
  const canEdit   = !!permissions["shipment.edit"];
  const canChangeSpedition = isInternalShipmentActionRole(role) && canEdit;
  const canEditOperationalFields = isInternalShipmentActionRole(role) && canEdit;
  const canLock   = !!permissions["shipment.lock"];
  const canPrint = isInternalShipmentActionRole(role) && !!permissions[SHIPMENT_PRINT_PERMISSION];
  const canAdvance = isInternalShipmentActionRole(role) && !!permissions[SHIPMENT_ADVANCE_PERMISSION];

  const [search, setSearch] = useState("");
  const [filterStatus, setFilterStatus] = useState("__all__");
  const [filterSpeditionId, setFilterSpeditionId] = useState("__all__");
  const [filterLkwArt, setFilterLkwArt] = useState("__all__");
  const [filterTor, setFilterTor] = useState("__all__");
  const today = resolveWorkViewDates({ mode: "today" }).from;
  const [dateMode, setDateMode] = useState<WorkViewDate["mode"]>("today");
  const [calendarNow, setCalendarNow] = useState(() => new Date());
  const [filterDateFrom, setFilterDateFrom] = useState(today);
  const [filterDateTo, setFilterDateTo] = useState(today);
  const [sortField, setSortField] = useState<SortField>("etaDate");
  const [sortDir, setSortDir] = useState<SortDir>("asc");
  const [showAbgefertigt, setShowAbgefertigt] = useState(false);
  const [showStorniert, setShowStorniert] = useState(false);
  const workDate: WorkViewDate = dateMode === "custom"
    ? { mode: "custom", from: filterDateFrom, to: filterDateTo }
    : { mode: dateMode };
  const effectiveDates = resolveWorkViewDates(workDate, calendarNow);
  useEffect(() => {
    const refresh = () => setCalendarNow(new Date());
    const timer = setInterval(refresh, 60_000);
    window.addEventListener("focus", refresh);
    return () => { clearInterval(timer); window.removeEventListener("focus", refresh); };
  }, []);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  useEffect(() => {
    // A relative range can advance at midnight without an explicit view switch.
    setSelectedIds(new Set());
  }, [effectiveDates.from, effectiveDates.to]);
  const [bulkStatus, setBulkStatus] = useState("__none__");
  const [bulkWareStatus, setBulkWareStatus] = useState("__none__");
  const [bulkSpeditionId, setBulkSpeditionId] = useState("__none__");
  const [bulkSpeditionPending, setBulkSpeditionPending] = useState(false);
  const bulkSpeditionRunning = useRef(false);
  const [selectedShipmentId, setSelectedShipmentId] = useState<number | null>(() => {
    const id = Number(new URLSearchParams(window.location.search).get("shipmentId"));
    return Number.isSafeInteger(id) && id > 0 ? id : null;
  });
  const [isDrawerOpen, setIsDrawerOpen] = useState(() => {
    const id = Number(new URLSearchParams(window.location.search).get("shipmentId"));
    return Number.isSafeInteger(id) && id > 0;
  });
  const [isBulkOpen, setIsBulkOpen] = useState(false);
  const [isTemplatesOpen, setIsTemplatesOpen] = useState(false);
  const [templateInitialRows, setTemplateInitialRows] = useState<Partial<RowData>[] | undefined>(undefined);
  const initPrefs = loadColPrefs();
  const [cols, setCols] = useState<Record<ColKey, boolean>>(initPrefs.visibility);
  const [colOrder, setColOrder] = useState<ColKey[]>(initPrefs.order);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dragItem = useRef<number | null>(null);
  const dragOver = useRef<number | null>(null);

  const API_BASE_FOR_PREFS = import.meta.env.BASE_URL.replace(/\/$/, "") + "/api";

  const savePrefsToServer = useCallback((prefs: ColPrefs) => {
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(() => {
      fetch(`${API_BASE_FOR_PREFS}/user-preferences/${SERVER_PREF_KEY}`, {
        method: "PUT",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ value: { visibility: prefs.visibility, order: prefs.order } }),
      }).catch(() => {});
    }, 600);
  }, [API_BASE_FOR_PREFS]);

  useEffect(() => {
    fetch(`${API_BASE_FOR_PREFS}/user-preferences/${SERVER_PREF_KEY}`, {
      credentials: "include",
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data?.value && typeof data.value === "object") {
          const v = data.value;
          const visibility = { ...DEFAULT_COLS, ...(v.visibility ?? v) };
          const order: ColKey[] = Array.isArray(v.order)
            ? [...new Set([...v.order.filter((k: string) => DEFAULT_ORDER.includes(k as ColKey)), ...DEFAULT_ORDER])] as ColKey[]
            : [...DEFAULT_ORDER];
          setCols(visibility);
          setColOrder(order);
          saveColPrefsLocal({ visibility, order });
        }
      })
      .catch(() => {});
  }, [API_BASE_FOR_PREFS]);

  function toggleCol(key: ColKey) {
    setCols((prev) => {
      const next = { ...prev, [key]: !prev[key] };
      const prefs = { visibility: next, order: colOrder };
      saveColPrefsLocal(prefs);
      savePrefsToServer(prefs);
      return next;
    });
  }

  function resetCols() {
    const prefs: ColPrefs = { visibility: { ...DEFAULT_COLS }, order: [...DEFAULT_ORDER] };
    setCols(prefs.visibility);
    setColOrder(prefs.order);
    saveColPrefsLocal(prefs);
    savePrefsToServer(prefs);
  }

  function handleDragStart(index: number) {
    dragItem.current = index;
  }

  function handleDragEnter(index: number) {
    dragOver.current = index;
  }

  function handleDragEnd() {
    if (dragItem.current === null || dragOver.current === null || dragItem.current === dragOver.current) {
      dragItem.current = null;
      dragOver.current = null;
      return;
    }
    const newOrder = [...colOrder];
    const [moved] = newOrder.splice(dragItem.current, 1);
    newOrder.splice(dragOver.current, 0, moved);
    dragItem.current = null;
    dragOver.current = null;
    setColOrder(newOrder);
    const prefs = { visibility: cols, order: newOrder };
    saveColPrefsLocal(prefs);
    savePrefsToServer(prefs);
  }

  const visibleColCount = useMemo(
    () => COLUMN_DEFS.filter((c) => cols[c.key]).length,
    [cols]
  );

  const colSpan = useMemo(() => {
    let n = visibleColCount + 1; // +1 for actions column
    if (canChangeSpedition) n += 1; // +1 for internal bulk-action checkbox column
    return n;
  }, [visibleColCount, canChangeSpedition]);

  const hiddenCount = COLUMN_DEFS.filter((c) => !cols[c.key]).length;

  const currentToday = resolveWorkViewDates({ mode: "today" }, calendarNow).from;
  const includeCarryover = shouldIncludeOpenCarryover(effectiveDates, currentToday);

  const queryParams = {
    search: search.trim().length > 2 || /^\d+$/.test(search.trim()) ? search.trim() : undefined,
    status: filterStatus !== "__all__" ? filterStatus : undefined,
    speditionId: filterSpeditionId !== "__all__" ? Number(filterSpeditionId) : undefined,
    lkwArt: filterLkwArt !== "__all__" ? filterLkwArt : undefined,
    tor: filterTor !== "__all__" ? filterTor : undefined,
    dateFrom: effectiveDates.from || undefined,
    dateTo: effectiveDates.to || undefined,
    includeCarryover: includeCarryover || undefined,
  };

  const shipmentRefreshOptions = useShipmentRefreshOptions();
  const { data: shipments, isLoading } = useListShipments(queryParams, {
    query: { queryKey: getListShipmentsQueryKey(queryParams), ...shipmentRefreshOptions },
  });
  const { data: speditionen } = useListSpeditionen();
  const updateShipment = useUpdateShipment();
  const inlineBusy = useRef(new Set<number>());
  const [inlineSaving, setInlineSaving] = useState<Record<number, string>>({});
  const lockShipment = useLockShipment();
  const unlockShipment = useUnlockShipment();
  const [printingId, setPrintingId] = useState<number | null>(null);
  const [advancingId, setAdvancingId] = useState<number | null>(null);
  const actionBusy = useRef(false);
  const markPrinted = useMarkShipmentPrinted();
  const advanceStatus = useAdvanceShipmentStatus();

  async function invalidateShipmentAction(id: number) {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: getListShipmentsQueryKey() }),
      queryClient.invalidateQueries({ queryKey: getGetShipmentQueryKey(id) }),
      queryClient.invalidateQueries({ queryKey: getGetShipmentHistoryQueryKey(id) }),
    ]);
  }

  function canEditWarehouseStatus(shipment: Shipment) {
    return canEditOperationalFields || (canEdit && !hasCometShipmentActivity(shipment) &&
      !!speditionen?.some(spedition => spedition.id === shipment.speditionId && spedition.canCreateShipment));
  }

  async function saveInlineShipment(shipment: Shipment, field: "tor" | "status" | "wareStatus", value: string) {
    if (inlineBusy.current.has(shipment.id)) return;
    if (field === "wareStatus" ? !canEditWarehouseStatus(shipment) : !canEditOperationalFields) return;
    const nextValue = field === "tor" && !value ? null : value;
    if (nextValue === (shipment[field] ?? null)) return;
    inlineBusy.current.add(shipment.id);
    setInlineSaving(current => ({ ...current, [shipment.id]: field }));
    try {
      await updateShipment.mutateAsync({ id: shipment.id, data: { [field]: nextValue } });
      await invalidateShipmentAction(shipment.id);
      toast({ title: "Gespeichert", description: `${field === "tor" ? "Tor" : field === "status" ? "Verladungsstatus" : "Warenstatus"} wurde aktualisiert.` });
    } catch (error: any) {
      toast({ title: "Änderung nicht gespeichert", description: error?.data?.error ?? error?.message ?? "Bitte erneut versuchen.", variant: "destructive" });
      await invalidateShipmentAction(shipment.id);
    } finally {
      inlineBusy.current.delete(shipment.id);
      setInlineSaving(current => {
        const next = { ...current };
        delete next[shipment.id];
        return next;
      });
    }
  }

  async function handlePrintDeckblatt(shipment: Shipment) {
    if (!canPrint || actionBusy.current) return;
    actionBusy.current = true;
    setPrintingId(shipment.id);
    try {
      const opened = await printDeckblatt({
        ...shipment,
        shipmentId: shipment.id,
        speditionName: shipment.speditionName ?? speditionen?.find((s) => s.id === shipment.speditionId)?.name ?? null,
        username: user?.username ?? user?.email ?? "—",
      }, async () => {
        const current = await getShipmentDeckblatt(shipment.id);
        return { ...current, shipmentId: current.id, username: user?.username ?? user?.email ?? "—" };
      });
      if (!opened) return;
      await markPrinted.mutateAsync({ id: shipment.id });
      await invalidateShipmentAction(shipment.id);
    } catch {
      toast({ title: "Fehler beim Deckblatt", description: "Deckblatt oder Druckstatus konnte nicht erstellt bzw. gespeichert werden.", variant: "destructive" });
    } finally {
      setPrintingId(null);
      actionBusy.current = false;
    }
  }

  async function handleAdvanceShipment(shipment: Shipment) {
    const nextStatus = nextShipmentStatus(shipment.status);
    if (!canAdvance || !nextStatus || actionBusy.current) return;
    actionBusy.current = true;
    setAdvancingId(shipment.id);
    try {
      await advanceStatus.mutateAsync({ id: shipment.id, data: { expectedStatus: shipment.status as ShipmentStatusAdvanceInput["expectedStatus"] } });
      await invalidateShipmentAction(shipment.id);
      toast({ title: `Status auf „${nextStatus}“ gesetzt` });
    } catch {
      await invalidateShipmentAction(shipment.id);
      toast({ title: "Status konnte nicht weitergesetzt werden", description: "Berechtigung oder Ausgangsstatus hat sich möglicherweise geändert. Die Ansicht wurde aktualisiert.", variant: "destructive" });
    } finally {
      setAdvancingId(null);
      actionBusy.current = false;
    }
  }

  const API_BASE = import.meta.env.BASE_URL.replace(/\/$/, "") + "/api";

  const { data: slaSettings } = useQuery<SlaThresholds>({
    queryKey: ["sla-settings"],
    queryFn: async () => {
      const r = await fetch(`${API_BASE}/sla-settings`, { credentials: "include" });
      return r.json();
    },
    staleTime: 5 * 60_000,
  });

  const { data: gefahrgutStatus } = useQuery({
    queryKey: ["gefahrgut-status"],
    queryFn: async () => {
      const res = await fetch(`${API_BASE}/gefahrgut-status`, { credentials: "include" });
      if (!res.ok) return { shipmentIds: [] as number[] };
      return res.json() as Promise<{ shipmentIds: number[] }>;
    },
    enabled: isCometUser,
    staleTime: 30_000,
  });
  const gefahrgutSet = useMemo(
    () => new Set(gefahrgutStatus?.shipmentIds ?? []),
    [gefahrgutStatus]
  );

  const { data: wareneingangStatus } = useQuery({
    queryKey: ["wareneingang-status"],
    queryFn: async () => {
      const res = await fetch(`${API_BASE}/wareneingang-status`, { credentials: "include" });
      if (!res.ok) return { shipmentIds: [] as number[] };
      return res.json() as Promise<{ shipmentIds: number[] }>;
    },
    enabled: isCometUser,
    staleTime: 30_000,
  });
  const wareneingangSet = useMemo(
    () => new Set(wareneingangStatus?.shipmentIds ?? []),
    [wareneingangStatus]
  );

  function toggleSort(field: SortField) {
    if (sortField === field) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortField(field);
      setSortDir("asc");
    }
    setSelectedIds(new Set());
  }

  const sorted = useMemo(() => {
    if (!shipments) return [];
    const visible = filterStatus === "__all__"
      ? shipments.filter((s) => {
          if (!showAbgefertigt && s.status === "Abgefertigt") return false;
          if (!showStorniert && s.status === "Storniert") return false;
          return true;
        })
      : shipments;
    return [...visible].sort((a, b) => {
      const midnightOrder = midnightEtaComparison(a, b);
      if (midnightOrder) return midnightOrder;
      if (sortField === "etaDate") {
        const aHasAta = !!a.ataDate;
        const bHasAta = !!b.ataDate;
        // ATA entries always before ETA-only entries (regardless of direction)
        if (aHasAta !== bHasAta) return aHasAta ? -1 : 1;
        const aKey = aHasAta
          ? (a.ataDate ?? "") + " " + (a.ataTime ?? "")
          : (a.etaDate ?? "9999-99-99") + " " + (a.etaTime ?? "99:99");
        const bKey = bHasAta
          ? (b.ataDate ?? "") + " " + (b.ataTime ?? "")
          : (b.etaDate ?? "9999-99-99") + " " + (b.etaTime ?? "99:99");
        const cmp = aKey.localeCompare(bKey, "de");
        return stableShipmentComparison(cmp, a.id, b.id, sortDir);
      }
      let av: string = "";
      let bv: string = "";
      if (sortField === "kennzeichen") { av = a.kennzeichen ?? ""; bv = b.kennzeichen ?? ""; }
      else if (sortField === "status") { av = a.status ?? ""; bv = b.status ?? ""; }
      else if (sortField === "tor") { av = a.tor ?? ""; bv = b.tor ?? ""; }
      else if (sortField === "speditionName") { av = a.speditionName ?? ""; bv = b.speditionName ?? ""; }
      const cmp = av.localeCompare(bv, "de");
      return stableShipmentComparison(cmp, a.id, b.id, sortDir);
    });
  }, [shipments, sortField, sortDir, showAbgefertigt, showStorniert, filterStatus]);

  function toggleRow(id: number) {
    if (bulkSpeditionRunning.current) return;
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleAll() {
    if (bulkSpeditionRunning.current) return;
    if (selectedIds.size === sorted.length) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(sorted.map((s) => s.id)));
    }
  }

  async function applyBulkSpedition() {
    const target = speditionen?.find(s => String(s.id) === bulkSpeditionId);
    if (!canChangeSpedition || !target || selectedIds.size === 0 || bulkSpeditionRunning.current) return;
    bulkSpeditionRunning.current = true;
    setBulkSpeditionPending(true);
    const ids = Array.from(selectedIds);
    try {
      const { succeeded, failed } = await updateShipmentSpeditionen(ids, target.id,
        (id, speditionId) => updateShipment.mutateAsync({ id, data: { speditionId } }));
      const succeededIds = new Set(succeeded);
      setSelectedIds(previous => new Set([...previous].filter(id => !succeededIds.has(id))));
      if (failed.length === 0) setBulkSpeditionId("__none__");
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: getListShipmentsQueryKey() }),
        ...succeeded.flatMap(id => [
          queryClient.invalidateQueries({ queryKey: getGetShipmentQueryKey(id) }),
          queryClient.invalidateQueries({ queryKey: getGetShipmentHistoryQueryKey(id) }),
        ]),
      ]);
      toast({
        title: failed.length ? "Spedition nicht bei allen Verladungen geändert" : `Spedition auf „${target.name}“ geändert`,
        description: `${succeeded.length} von ${ids.length} Verladungen aktualisiert.${failed.length ? ` ${failed.length} fehlgeschlagen; diese bleiben ausgewählt. Bitte Berechtigungen und aktuellen Stand prüfen.` : ""}`,
        variant: failed.length ? "destructive" : "default",
      });
    } catch {
      toast({ title: "Ergebnis bitte prüfen", description: "Die Speditionsänderung konnte nicht vollständig bestätigt werden. Bitte die Ansicht aktualisieren, bevor Sie die Aktion wiederholen.", variant: "destructive" });
    } finally {
      bulkSpeditionRunning.current = false;
      setBulkSpeditionPending(false);
    }
  }

  async function applyBulkStatus() {
    if (bulkStatus === "__none__" || selectedIds.size === 0) return;
    const ids = Array.from(selectedIds);
    try {
      await Promise.all(ids.map((id) => updateShipment.mutateAsync({ id, data: { status: bulkStatus as any } })));
      await queryClient.invalidateQueries({ queryKey: getListShipmentsQueryKey() });
      toast({ title: `Status auf „${bulkStatus}" gesetzt`, description: `${ids.length} Verladung(en) aktualisiert.` });
      setSelectedIds(new Set());
      setBulkStatus("__none__");
    } catch {
      toast({ title: "Fehler", description: "Status konnte nicht gesetzt werden.", variant: "destructive" });
    }
  }

  async function applyBulkWareStatus() {
    if (bulkWareStatus === "__none__" || selectedIds.size === 0) return;
    const ids = Array.from(selectedIds);
    try {
      await Promise.all(ids.map((id) => updateShipment.mutateAsync({ id, data: { wareStatus: bulkWareStatus as any } })));
      await queryClient.invalidateQueries({ queryKey: getListShipmentsQueryKey() });
      toast({ title: `Ware-Status auf „${bulkWareStatus}" gesetzt`, description: `${ids.length} Verladung(en) aktualisiert.` });
      setSelectedIds(new Set());
      setBulkWareStatus("__none__");
    } catch {
      toast({ title: "Fehler", description: "Ware-Status konnte nicht gesetzt werden.", variant: "destructive" });
    }
  }

  async function applyBulkLock(lock: boolean) {
    if (selectedIds.size === 0) return;
    const ids = Array.from(selectedIds);
    try {
      await Promise.all(ids.map((id) => lock ? lockShipment.mutateAsync({ id }) : unlockShipment.mutateAsync({ id })));
      await queryClient.invalidateQueries({ queryKey: getListShipmentsQueryKey() });
      toast({ title: lock ? "Verladungen gesperrt" : "Verladungen freigegeben", description: `${ids.length} Verladung(en) aktualisiert.` });
      setSelectedIds(new Set());
    } catch {
      toast({ title: "Fehler", description: lock ? "Sperren fehlgeschlagen." : "Freigeben fehlgeschlagen.", variant: "destructive" });
    }
  }

  function resetFilters() {
    setSearch("");
    setFilterStatus("__all__");
    setFilterSpeditionId("__all__");
    setFilterLkwArt("__all__");
    setFilterTor("__all__");
    setFilterDateFrom("");
    setFilterDateTo("");
    setDateMode("all");
    setShowAbgefertigt(false);
    setShowStorniert(false);
    setSelectedIds(new Set());
  }

  function exportCsv() {
    const rows = buildExportRows(sorted, isCometUser || role === "comet_viewer");
    if (!rows.length) return;
    const headers = Object.keys(rows[0]);
    const lines = [
      headers.join(";"),
      ...rows.map((r) => headers.map((h) => String((r as any)[h]).replace(/;/g, ",")).join(";")),
    ];
    const blob = new Blob(["\uFEFF" + lines.join("\r\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `verladungen_${format(new Date(), "yyyyMMdd")}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  function exportXlsx() {
    const rows = buildExportRows(sorted, isCometUser || role === "comet_viewer");
    if (!rows.length) return;
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Verladungen");
    XLSX.writeFile(wb, `verladungen_${format(new Date(), "yyyyMMdd")}.xlsx`);
  }

  const hasActiveFilters =
    search.length > 0 ||
    filterStatus !== "__all__" ||
    filterSpeditionId !== "__all__" ||
    filterLkwArt !== "__all__" ||
    filterTor !== "__all__" ||
    effectiveDates.from !== "" ||
    effectiveDates.to !== "" ||
    showAbgefertigt ||
    showStorniert;

  const [advancedOpen, setAdvancedOpen] = useState(false);
  useLiveFilters([
    { id: "search", label: "Verladungen suchen", kind: "text", value: search, change: setSearch },
    { id: "status", label: "Statusfilter", kind: "select", value: filterStatus, change: setFilterStatus,
      options: [{ value: "__all__", label: "Alle Status" }, ...STATUS_OPTIONS.map(value => ({ value, label: value }))] },
    { id: "date-mode", label: "ETA-Zeitraum", kind: "select", value: dateMode,
      options: [{ value: "today", label: "Heute" }, { value: "tomorrow", label: "Morgen" },
        { value: "thisWeek", label: "Diese Woche" }, { value: "all", label: "Alle Zeiträume" }, { value: "custom", label: "Fester Zeitraum" }],
      change: value => {
        const mode = value as WorkViewDate["mode"];
        const dates = resolveWorkViewDates(mode === "custom"
          ? { mode, from: effectiveDates.from, to: effectiveDates.to } : { mode });
        setDateMode(mode); setFilterDateFrom(dates.from); setFilterDateTo(dates.to);
      } },
    { id: "date-from", label: "ETA von", kind: "date", value: filterDateFrom,
      change: value => {
        const dates = changeShipmentDate(value, effectiveDates);
        setDateMode("custom"); setFilterDateFrom(dates.from); setFilterDateTo(dates.to);
      } },
    { id: "date-to", label: "ETA bis", kind: "date", value: filterDateTo,
      change: value => { setDateMode("custom"); setFilterDateTo(value); setFilterDateFrom(effectiveDates.from); } },
    { id: "lkw-art", label: "LKW-Art filtern", kind: "select", value: filterLkwArt, change: setFilterLkwArt,
      options: [{ value: "__all__", label: "Alle Arten" }, ...LKW_ART_OPTIONS.map(value => ({ value, label: value }))] },
    { id: "tor", label: "Tor filtern", kind: "select", value: filterTor, change: setFilterTor,
      options: [{ value: "__all__", label: "Alle Tore" }, ...TOR_OPTIONS.map(value => ({ value, label: value }))] },
    ...(isCometUser ? [{
      id: "spedition", label: "Spedition filtern", kind: "select" as const, value: filterSpeditionId, change: setFilterSpeditionId,
      options: [{ value: "__all__", label: "Alle Speditionen" }, ...(speditionen ?? []).map(s => ({ value: String(s.id), label: s.name }))],
    }] : []),
  ]);
  const advancedActive =
    (filterLkwArt !== "__all__" ? 1 : 0) + (filterTor !== "__all__" ? 1 : 0) +
    (isCometUser && filterSpeditionId !== "__all__" ? 1 : 0) +
    (showAbgefertigt ? 1 : 0) + (showStorniert ? 1 : 0);
  const activeChips: { id: string; label: string; remove: () => void }[] = [];
  if (search.length > 0) activeChips.push({ id: "search", label: `Suche: ${search}`, remove: () => setSearch("") });
  if (filterStatus !== "__all__") activeChips.push({ id: "status", label: `Status: ${filterStatus}`, remove: () => setFilterStatus("__all__") });
  if (filterLkwArt !== "__all__") activeChips.push({ id: "lkwart", label: `LKW-Art: ${filterLkwArt}`, remove: () => setFilterLkwArt("__all__") });
  if (filterTor !== "__all__") activeChips.push({ id: "tor", label: `Tor: ${filterTor}`, remove: () => setFilterTor("__all__") });
  if (isCometUser && filterSpeditionId !== "__all__") activeChips.push({ id: "spedition", label: `Spedition: ${speditionen?.find((s) => String(s.id) === filterSpeditionId)?.name ?? filterSpeditionId}`, remove: () => setFilterSpeditionId("__all__") });
  if (dateMode === "custom") activeChips.push({ id: "dates", label: `ETA: ${effectiveDates.from || "…"} bis ${effectiveDates.to || "…"}`, remove: () => { setDateMode("all"); setFilterDateFrom(""); setFilterDateTo(""); } });
  if (showAbgefertigt) activeChips.push({ id: "abgefertigt", label: "Abgefertigte sichtbar", remove: () => setShowAbgefertigt(false) });
  if (showStorniert) activeChips.push({ id: "storniert", label: "Stornierte sichtbar", remove: () => setShowStorniert(false) });

  return (
    <div className="w-full min-w-0 space-y-5">
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 pb-4 border-b border-border/70">
        <div>
          <div className="flex items-center gap-3">
            <h1 className="text-2xl font-bold tracking-tight text-slate-900">Verladungen</h1>
            <span
              className={`inline-flex items-center gap-1.5 text-xs font-medium px-2 py-0.5 rounded-full border ${
                isConnected
                  ? "bg-green-50 text-green-700 border-green-200 dark:bg-green-900/30 dark:text-green-400 dark:border-green-800"
                  : "bg-red-50 text-red-700 border-red-200 dark:bg-red-900/30 dark:text-red-400 dark:border-red-800"
              }`}
            >
              <span className={`w-1.5 h-1.5 rounded-full ${isConnected ? "bg-green-500 animate-pulse" : "bg-red-500"}`} />
              {isConnected ? "Live" : "Getrennt"}
            </span>
          </div>
          <p className="text-sm text-slate-500 mt-0.5">Verwalten und verfolgen Sie alle LKW-Bewegungen.</p>
        </div>
        <div className="flex items-center gap-2 flex-wrap" data-testid="shipments-header-actions">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="sm" className="h-9 gap-1.5" aria-label="Export-Optionen" data-testid="button-export-menu">
                <Download className="w-4 h-4" />
                Export
                <ChevronDown className="w-3.5 h-3.5 opacity-60" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem disabled={sorted.length === 0} onSelect={exportCsv} data-testid="menu-export-csv">
                <Download className="w-4 h-4 mr-2" /> CSV
              </DropdownMenuItem>
              <DropdownMenuItem disabled={sorted.length === 0} onSelect={exportXlsx} data-testid="menu-export-xlsx">
                <FileSpreadsheet className="w-4 h-4 mr-2" /> Excel
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          {canCreate && (
            <>
              <Button variant="outline" size="sm" className="h-9 gap-1.5" data-testid="button-templates" onClick={() => setIsTemplatesOpen(true)}>
                <BookTemplate className="w-4 h-4" />
                Vorlagen
              </Button>
              <Button className="h-9" data-testid="button-new-shipment" onClick={() => { setSelectedShipmentId(null); setIsDrawerOpen(true); }}>
                <Plus className="w-4 h-4 mr-1.5" />
                Neue Verladung
              </Button>
              <Button variant="outline" className="h-9" data-testid="button-bulk-create" onClick={() => setIsBulkOpen(true)}>
                <Plus className="w-4 h-4 mr-1.5" />
                Massenanlage
              </Button>
            </>
          )}
        </div>
      </div>

      <div className="app-filter-bar p-3 border shadow-sm space-y-2" data-testid="shipment-filters">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-[160px] max-w-xs">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
            <Input
              placeholder="ID, Kennzeichen, Bezeichnung…"
              aria-label="Suche nach ID, Kennzeichen, Bezeichnung oder Relation"
              data-testid="input-shipment-search"
              className="pl-9 h-9"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <Select value={filterStatus} onValueChange={setFilterStatus}>
            <SelectTrigger className="w-[140px] h-9" aria-label="Status filtern" data-testid="select-filter-status">
              <SelectValue placeholder="Status" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="__all__">Alle Status</SelectItem>
              {STATUS_OPTIONS.map((s) => (
                <SelectItem key={s} value={s}>{s}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={dateMode} onValueChange={(mode: WorkViewDate["mode"]) => {
            const dates = resolveWorkViewDates(mode === "custom"
              ? { mode, from: effectiveDates.from, to: effectiveDates.to } : { mode });
            setDateMode(mode);
            setFilterDateFrom(dates.from);
            setFilterDateTo(dates.to);
          }}>
            <SelectTrigger className="w-[150px] h-9" aria-label="ETA-Zeitraum" data-testid="shipment-date-preset">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="today">Heute</SelectItem>
              <SelectItem value="tomorrow">Morgen</SelectItem>
              <SelectItem value="thisWeek">Diese Woche</SelectItem>
              <SelectItem value="all">Alle Zeiträume</SelectItem>
              <SelectItem value="custom">Fester Zeitraum</SelectItem>
            </SelectContent>
          </Select>
          <label className="flex items-center gap-2 text-xs text-slate-600">
            ETA-Datum
            <Input
              type="date"
              className="w-[150px] h-9 text-sm"
              aria-label="ETA von"
              data-testid="input-eta-from"
              value={effectiveDates.from}
              onChange={(e) => {
                const dates = changeShipmentDate(e.target.value, effectiveDates);
                setDateMode("custom");
                setFilterDateFrom(dates.from);
                setFilterDateTo(dates.to);
              }}
            />
          </label>
          <label className="flex items-center gap-2 text-xs text-slate-600">
            Bis
            <Input
              type="date"
              className="w-[150px] h-9 text-sm"
              aria-label="ETA bis"
              data-testid="input-eta-to"
              min={effectiveDates.from || undefined}
              value={effectiveDates.to}
              onChange={(e) => {
                setDateMode("custom");
                setFilterDateTo(e.target.value);
                setFilterDateFrom(effectiveDates.from);
              }}
            />
          </label>
          <Button
            variant="outline" size="sm" className="h-9 gap-1.5"
            aria-expanded={advancedOpen} aria-controls="shipment-advanced-filters"
            onClick={() => setAdvancedOpen((o) => !o)}
            data-testid="button-toggle-advanced-filters"
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            Weitere Filter
            {advancedActive > 0 && (
              <span className="bg-primary text-primary-foreground text-[10px] leading-none px-1.5 py-0.5 rounded-full">{advancedActive}</span>
            )}
            <ChevronDown className={`w-3.5 h-3.5 transition-transform ${advancedOpen ? "rotate-180" : ""}`} />
          </Button>

          <div className="ml-auto flex items-center gap-1">
          {hasActiveFilters && (
            <Button variant="ghost" size="sm" onClick={resetFilters} className="text-slate-500 h-9" data-testid="button-reset-filters">
              <X className="w-3 h-3 mr-1" />
              Zurücksetzen
            </Button>
          )}
          {/* Column visibility picker */}
          <Popover>
            <PopoverTrigger asChild>
              <Button variant="outline" size="sm" className="h-9 gap-1.5" data-testid="button-columns">
                <ListChecks className="w-3.5 h-3.5" />
                Spalten
                {hiddenCount > 0 && (
                  <span className="bg-primary text-primary-foreground text-[10px] leading-none px-1.5 py-0.5 rounded-full">
                    {hiddenCount} aus
                  </span>
                )}
              </Button>
            </PopoverTrigger>
            <PopoverContent align="end" className="w-56 p-3">
              <div className="flex items-center justify-between mb-3 pb-2 border-b">
                <span className="text-sm font-semibold text-slate-700">Sichtbare Spalten</span>
                {hiddenCount > 0 && (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-6 px-2 text-xs text-slate-500 gap-1"
                    onClick={resetCols}
                  >
                    <RotateCcw className="w-3 h-3" />
                    Alle
                  </Button>
                )}
              </div>
              <div className="space-y-0.5 max-h-[70vh] overflow-y-auto">
                {colOrder.map((key, idx) => {
                  const label = COLUMN_DEFS.find((c) => c.key === key)?.label ?? key;
                  return (
                    <div
                      key={key}
                      draggable
                      onDragStart={() => handleDragStart(idx)}
                      onDragEnter={() => handleDragEnter(idx)}
                      onDragEnd={handleDragEnd}
                      onDragOver={(e) => e.preventDefault()}
                      className="flex items-center gap-2 px-1 py-1 rounded hover:bg-slate-50 select-none group"
                    >
                      <GripVertical className="w-3.5 h-3.5 text-slate-300 group-hover:text-slate-400 cursor-grab shrink-0" />
                      <Checkbox
                        checked={cols[key]}
                        onCheckedChange={() => toggleCol(key)}
                        className="shrink-0"
                      />
                      <span className="text-sm text-slate-700 cursor-pointer flex-1" onClick={() => toggleCol(key)}>
                        {label}
                      </span>
                    </div>
                  );
                })}
              </div>
            </PopoverContent>
          </Popover>
          </div>
        </div>

        {advancedOpen && (
          <div id="shipment-advanced-filters" className="flex flex-wrap items-end gap-3 rounded-md border bg-slate-50/60 p-3" data-testid="panel-advanced-filters">
            <label className="flex flex-col gap-1 text-xs text-slate-500">
              LKW-Art
              <Select value={filterLkwArt} onValueChange={setFilterLkwArt}>
                <SelectTrigger className="w-[150px] h-9" aria-label="LKW-Art filtern" data-testid="select-filter-lkwart">
                  <SelectValue placeholder="LKW-Art" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__all__">Alle Arten</SelectItem>
                  {LKW_ART_OPTIONS.map((a) => (
                    <SelectItem key={a} value={a}>{a}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </label>
            <label className="flex flex-col gap-1 text-xs text-slate-500">
              Tor
              <Select value={filterTor} onValueChange={setFilterTor}>
                <SelectTrigger className="w-[110px] h-9" aria-label="Tor filtern" data-testid="select-filter-tor">
                  <SelectValue placeholder="Tor" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__all__">Alle Tore</SelectItem>
                  {TOR_OPTIONS.map((t) => (
                    <SelectItem key={t} value={t}>{t}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </label>
            {isCometUser && speditionen && (
              <label className="flex flex-col gap-1 text-xs text-slate-500">
                Spedition
                <Select value={filterSpeditionId} onValueChange={setFilterSpeditionId}>
                  <SelectTrigger className="w-[170px] h-9" aria-label="Spedition filtern" data-testid="select-filter-spedition">
                    <SelectValue placeholder="Spedition" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__all__">Alle Speditionnen</SelectItem>
                    {speditionen.map((s) => (
                      <SelectItem key={s.id} value={String(s.id)}>{s.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </label>
            )}
            <div className="flex items-center gap-4 h-9">
              <div className="flex items-center gap-2">
                <Checkbox id="show-abgefertigt" checked={showAbgefertigt} onCheckedChange={(v) => setShowAbgefertigt(!!v)} data-testid="checkbox-show-abgefertigt" />
                <label htmlFor="show-abgefertigt" className="text-sm text-slate-600 cursor-pointer select-none">Abgefertigte anzeigen</label>
              </div>
              <div className="flex items-center gap-2">
                <Checkbox id="show-storniert" checked={showStorniert} onCheckedChange={(v) => setShowStorniert(!!v)} data-testid="checkbox-show-storniert" />
                <label htmlFor="show-storniert" className="text-sm text-slate-600 cursor-pointer select-none">Stornierte anzeigen</label>
              </div>
            </div>
          </div>
        )}

        {activeChips.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5" role="list" aria-label="Aktive Filter" data-testid="list-active-filters">
            {activeChips.map((c) => (
              <span key={c.id} role="listitem" className="inline-flex items-center gap-1 rounded-full border bg-white pl-2.5 pr-1 py-0.5 text-xs text-slate-700">
                {c.label}
                <button
                  type="button"
                  className="rounded-full p-0.5 hover:bg-slate-100 text-slate-500"
                  aria-label={`Filter entfernen: ${c.label}`}
                  data-testid={`chip-remove-${c.id}`}
                  onClick={c.remove}
                >
                  <X className="w-3 h-3" />
                </button>
              </span>
            ))}
          </div>
        )}
      </div>

      {selectedIds.size > 0 && canChangeSpedition && (
        <div className="flex items-center flex-wrap gap-3 bg-primary/5 border border-primary/20 rounded-lg px-4 py-2">
          <span className="text-sm font-medium text-primary whitespace-nowrap">{selectedIds.size} ausgewählt</span>

          {canChangeSpedition && (
            <>
              <div className="h-5 w-px bg-primary/20 shrink-0" />
              <div className="flex items-center gap-2 min-w-0">
                <Select value={bulkSpeditionId} onValueChange={setBulkSpeditionId} disabled={bulkSpeditionPending}>
                  <SelectTrigger className="w-[200px] h-8 text-sm" aria-label="Spedition in Masse ändern">
                    <SelectValue placeholder="Spedition wählen…" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__none__">Spedition wählen…</SelectItem>
                    {speditionen?.map(s => <SelectItem key={s.id} value={String(s.id)}>{s.name}</SelectItem>)}
                  </SelectContent>
                </Select>
                <Button
                  size="sm"
                  aria-label="Spedition für ausgewählte Verladungen anwenden"
                  disabled={bulkSpeditionId === "__none__" || bulkSpeditionPending || updateShipment.isPending}
                  onClick={applyBulkSpedition}
                >
                  {bulkSpeditionPending && <Loader2 className="w-3 h-3 animate-spin mr-1" />}
                  Anwenden
                </Button>
              </div>
            </>
          )}

          <div className="h-5 w-px bg-primary/20 shrink-0" />

          {/* Status ändern */}
          <div className="flex items-center gap-2">
            <Select value={bulkStatus} onValueChange={setBulkStatus}>
              <SelectTrigger className="w-[160px] h-8 text-sm">
                <SelectValue placeholder="Status setzen…" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="__none__">Status wählen…</SelectItem>
                {STATUS_OPTIONS.map((s) => (
                  <SelectItem key={s} value={s}>{s}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button
              size="sm"
              disabled={bulkStatus === "__none__" || updateShipment.isPending || bulkSpeditionPending}
              onClick={applyBulkStatus}
            >
              {updateShipment.isPending ? <Loader2 className="w-3 h-3 animate-spin mr-1" /> : null}
              Anwenden
            </Button>
          </div>

          <div className="h-5 w-px bg-primary/20 shrink-0" />

          {/* Ware-Status ändern */}
          <div className="flex items-center gap-2">
            <Select value={bulkWareStatus} onValueChange={setBulkWareStatus}>
              <SelectTrigger className="w-[155px] h-8 text-sm">
                <SelectValue placeholder="Ware-Status…" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="__none__">Ware-Status wählen…</SelectItem>
                {WARE_STATUS_OPTIONS.map((s) => (
                  <SelectItem key={s} value={s}>{s.charAt(0).toUpperCase() + s.slice(1)}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button
              size="sm"
              disabled={bulkWareStatus === "__none__" || updateShipment.isPending || bulkSpeditionPending}
              onClick={applyBulkWareStatus}
            >
              {updateShipment.isPending ? <Loader2 className="w-3 h-3 animate-spin mr-1" /> : null}
              Anwenden
            </Button>
          </div>

          {canLock && (
            <>
              <div className="h-5 w-px bg-primary/20 shrink-0" />
              {/* Sperren / Freigeben */}
              <div className="flex items-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  className="h-8 text-sm"
                  disabled={lockShipment.isPending || unlockShipment.isPending || bulkSpeditionPending}
                  onClick={() => applyBulkLock(true)}
                >
                  {lockShipment.isPending ? <Loader2 className="w-3 h-3 animate-spin mr-1" /> : <Lock className="w-3 h-3 mr-1" />}
                  Sperren
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  className="h-8 text-sm"
                  disabled={lockShipment.isPending || unlockShipment.isPending || bulkSpeditionPending}
                  onClick={() => applyBulkLock(false)}
                >
                  {unlockShipment.isPending ? <Loader2 className="w-3 h-3 animate-spin mr-1" /> : <LockOpen className="w-3 h-3 mr-1" />}
                  Freigeben
                </Button>
              </div>
            </>
          )}

          <Button variant="ghost" size="sm" className="ml-auto" disabled={bulkSpeditionPending} onClick={() => setSelectedIds(new Set())}>
            Abbrechen
          </Button>
        </div>
      )}

      <div className="bg-white border border-slate-200 rounded-lg shadow-sm overflow-hidden">
        <Table>
          <TableHeader className="bg-slate-50">
            <TableRow>
              {canChangeSpedition && (
                <TableHead className="w-[40px]">
                  <Checkbox
                    checked={sorted.length > 0 && selectedIds.size === sorted.length ? true : false}
                    onCheckedChange={toggleAll}
                    aria-label="Alle auswählen"
                  />
                </TableHead>
              )}
              {colOrder.filter((k) => cols[k]).map((key) => {
                switch (key) {
                  case "id": return <TableHead key="id" className="w-[60px] text-slate-400 font-normal text-xs">ID</TableHead>;
                  case "kennzeichen": return <TableHead key="kennzeichen" className="cursor-pointer select-none" onClick={() => toggleSort("kennzeichen")}>Kennzeichen <SortIcon field="kennzeichen" sortField={sortField} sortDir={sortDir} /></TableHead>;
                  case "spedition": return <TableHead key="spedition" className="cursor-pointer select-none" onClick={() => toggleSort("speditionName")}>Spedition <SortIcon field="speditionName" sortField={sortField} sortDir={sortDir} /></TableHead>;
                  case "subspedition": return <TableHead key="subspedition">Sub-Spedition</TableHead>;
                  case "art": return <TableHead key="art">Art</TableHead>;
                  case "relation": return <TableHead key="relation">Relation</TableHead>;
                  case "bezeichnung": return <TableHead key="bezeichnung">Bezeichnung</TableHead>;
                  case "ladeliste": return <TableHead key="ladeliste">Ladeliste</TableHead>;
                  case "eta": return <TableHead key="eta" className="cursor-pointer select-none" onClick={() => toggleSort("etaDate")}>ETA / ATA <SortIcon field="etaDate" sortField={sortField} sortDir={sortDir} /></TableHead>;
                  case "status": return <TableHead key="status" className="cursor-pointer select-none" onClick={() => toggleSort("status")}>Status <SortIcon field="status" sortField={sortField} sortDir={sortDir} /></TableHead>;
                  case "ware": return <TableHead key="ware">Ware</TableHead>;
                  case "tor": return <TableHead key="tor" className="cursor-pointer select-none" onClick={() => toggleSort("tor")}>Tor <SortIcon field="tor" sortField={sortField} sortDir={sortDir} /></TableHead>;
                  case "gesperrt": return <TableHead key="gesperrt">Gesperrt</TableHead>;
                  case "cometBearbeitet": return <TableHead key="cometBearbeitet">COMET bearb.</TableHead>;
                  case "telefon": return <TableHead key="telefon">Telefon</TableHead>;
                  case "bemerkungen": return <TableHead key="bemerkungen">Bemerkungen</TableHead>;
                  case "createdBy": return <TableHead key="createdBy">Erstellt von</TableHead>;
                  case "createdAt": return <TableHead key="createdAt">Erstellt am</TableHead>;
                  case "updatedBy": return <TableHead key="updatedBy">Aktual. von</TableHead>;
                  case "updatedAt": return <TableHead key="updatedAt">Aktual. am</TableHead>;
                  default: return null;
                }
              })}
              <TableHead className="w-[50px]"></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {isLoading ? (
              <TableRow>
                <TableCell colSpan={colSpan} className="text-center py-8">
                  <Loader2 className="w-6 h-6 animate-spin mx-auto text-primary" />
                </TableCell>
              </TableRow>
            ) : sorted.length === 0 ? (
              <TableRow>
                <TableCell colSpan={colSpan} className="text-center py-8 text-slate-500">
                  Keine Verladungen gefunden.
                </TableCell>
              </TableRow>
            ) : (
              sorted.map((shipment: Shipment) => (
                <TableRow
                  key={shipment.id}
                  className="cursor-pointer hover:bg-slate-50"
                  onClick={(e) => {
                    const target = e.target as HTMLElement;
                    if (target.closest('[role="checkbox"]')) return;
                    setSelectedShipmentId(shipment.id);
                    setIsDrawerOpen(true);
                  }}
                >
                  {canChangeSpedition && (
                    <TableCell onClick={(e) => e.stopPropagation()}>
                      <Checkbox
                        checked={selectedIds.has(shipment.id)}
                        onCheckedChange={() => toggleRow(shipment.id)}
                        aria-label={`Zeile ${shipment.id} auswählen`}
                      />
                    </TableCell>
                  )}
                  {colOrder.filter((k) => cols[k]).map((key) => {
                    const s = shipment as any;
                    switch (key) {
                      case "id": return <TableCell key="id" className="text-xs text-slate-400 font-mono">{shipment.id}</TableCell>;
                      case "kennzeichen": return <TableCell key="kennzeichen" className="font-medium">{shipment.kennzeichen || "-"}</TableCell>;
                      case "spedition": return <TableCell key="spedition">{s.speditionName || "-"}</TableCell>;
                      case "subspedition": return <TableCell key="subspedition">{(s as any).subSpedition || "-"}</TableCell>;
                      case "art": return <TableCell key="art">{shipment.lkwArt || "-"}</TableCell>;
                      case "relation": return <TableCell key="relation" className="text-slate-600 text-sm">{shipment.relation || "-"}</TableCell>;
                      case "bezeichnung": return <TableCell key="bezeichnung" className="text-slate-600 text-sm">{shipment.bezeichnung || "-"}</TableCell>;
                      case "ladeliste": return <TableCell key="ladeliste" className="text-slate-600 text-sm font-mono">{shipment.ladelistennummer || "-"}</TableCell>;
                      case "eta": {
                        const sla = slaWarning(s, slaSettings ?? SLA_DEFAULTS);
                        const carryover = includeCarryover && isCarryoverShipment(s, effectiveDates.from);
                        return (
                          <TableCell key="eta" className="text-xs">
                            <div className="text-slate-600">
                              {shipment.etaDate ? <div>ETA: <span className="font-medium text-slate-700">{format(new Date(shipment.etaDate), "dd.MM.yy")}{shipment.etaTime ? ` ${shipment.etaTime}` : ""}</span></div> : null}
                              {s.ataDate ? <div className="text-green-700">ATA: <span className="font-medium">{format(new Date(s.ataDate), "dd.MM.yy")}{s.ataTime ? ` ${s.ataTime}` : ""}</span></div> : null}
                              {!shipment.etaDate && !s.ataDate ? "-" : null}
                              {carryover && (
                                <div className="inline-flex items-center mt-1 mr-1 rounded px-1.5 py-0.5 text-[10px] font-semibold bg-amber-100 text-amber-800 border border-amber-200">
                                  Vortag offen
                                </div>
                              )}
                              {sla && (
                                <div className={`inline-flex items-center gap-1 mt-1 rounded px-1 py-0.5 text-[10px] font-semibold ${sla.level === "danger" ? "bg-red-100 text-red-700" : "bg-amber-100 text-amber-700"}`}>
                                  <AlertTriangle className="w-2.5 h-2.5 shrink-0" />
                                  {sla.label}
                                </div>
                              )}
                            </div>
                          </TableCell>
                        );
                      }
                      case "status": return (
                        <TableCell key="status">
                          {canEditOperationalFields ? (
                            <InlineShipmentSelect shipmentId={shipment.id} label="Status Verladung" field="status"
                              value={shipment.status} options={STATUS_OPTIONS}
                              disabled={!!inlineSaving[shipment.id]} saving={inlineSaving[shipment.id] === "status"}
                              className={STATUS_COLOR[shipment.status]}
                              onChange={value => void saveInlineShipment(shipment, "status", value)} />
                          ) : (
                          <Badge variant="outline" className={STATUS_COLOR[shipment.status] ?? "bg-slate-100 text-slate-700"}>{shipment.status}</Badge>
                          )}
                        </TableCell>
                      );
                      case "ware": {
                        const ws = s.wareStatus || "nicht bereit";
                        const cls = ws === "vorbereitet" ? "bg-green-100 text-green-700 border-green-200" : ws === "in bearbeitung" ? "bg-amber-100 text-amber-700 border-amber-200" : ws === "ausgedruckt" ? "bg-blue-100 text-blue-700 border-blue-200" : "bg-red-100 text-red-700 border-red-200";
                        const lbl = ws === "nicht bereit" ? "Nicht bereit" : ws === "ausgedruckt" ? "Ausgedruckt" : ws === "in bearbeitung" ? "In Bearbeitung" : ws === "vorbereitet" ? "Vorbereitet" : ws;
                        return <TableCell key="ware">{canEditWarehouseStatus(shipment) ? (
                          <InlineShipmentSelect shipmentId={shipment.id} label="Status Ware" field="wareStatus"
                            value={ws} options={["nicht bereit", "in bearbeitung", "vorbereitet", "ausgedruckt"]}
                            disabled={!!inlineSaving[shipment.id]} saving={inlineSaving[shipment.id] === "wareStatus"}
                            className={cls}
                            onChange={value => void saveInlineShipment(shipment, "wareStatus", value)} />
                        ) : <Badge variant="outline" className={`text-xs ${cls}`}>{lbl}</Badge>}</TableCell>;
                      }
                      case "tor": return <TableCell key="tor" className="font-medium">{canEditOperationalFields ? (
                        <InlineShipmentSelect shipmentId={shipment.id} label="Tor" field="tor"
                          value={shipment.tor ?? ""} options={TOR_OPTIONS} allowEmpty
                          disabled={!!inlineSaving[shipment.id]} saving={inlineSaving[shipment.id] === "tor"}
                          onChange={value => void saveInlineShipment(shipment, "tor", value)} />
                      ) : shipment.tor || "-"}</TableCell>;
                      case "gesperrt": return (
                        <TableCell key="gesperrt">
                          {shipment.gesperrtFuerSpedition ? <Badge variant="outline" className="text-xs bg-red-50 text-red-700 border-red-200">Gesperrt</Badge> : <span className="text-xs text-slate-400">Nein</span>}
                        </TableCell>
                      );
                      case "cometBearbeitet": return (
                        <TableCell key="cometBearbeitet">
                          {s.cometBearbeitet ? <Badge variant="outline" className="text-xs bg-green-50 text-green-700 border-green-200">Ja</Badge> : <span className="text-xs text-slate-400">Nein</span>}
                        </TableCell>
                      );
                      case "telefon": return <TableCell key="telefon" className="text-sm">{s.telefon || "-"}</TableCell>;
                      case "bemerkungen": return <TableCell key="bemerkungen" className="text-xs text-slate-600 max-w-[200px] truncate" title={s.bemerkungen || ""}>{s.bemerkungen || "-"}</TableCell>;
                      case "createdBy": return <TableCell key="createdBy" className="text-xs text-slate-500">{s.createdByName || "-"}</TableCell>;
                      case "createdAt": return <TableCell key="createdAt" className="text-xs text-slate-500">{s.createdAt ? format(new Date(s.createdAt), "dd.MM.yy HH:mm") : "-"}</TableCell>;
                      case "updatedBy": return <TableCell key="updatedBy" className="text-xs text-slate-500">{s.updatedByName || "-"}</TableCell>;
                      case "updatedAt": return <TableCell key="updatedAt" className="text-xs text-slate-500">{s.updatedAt ? format(new Date(s.updatedAt), "dd.MM.yy HH:mm") : "-"}</TableCell>;
                      default: return null;
                    }
                  })}
                  <TableCell>
                    <div className="flex items-center gap-1.5">
                      {isCometUser && gefahrgutSet.has(shipment.id) && (
                        <span title="Gefahrgut-Checkliste vorhanden">
                          <ClipboardCheck className="w-3.5 h-3.5 text-amber-500" />
                        </span>
                      )}
                      {isCometUser && wareneingangSet.has(shipment.id) && (
                        <span title="Wareneingangsprotokoll vorhanden">
                          <ClipboardCheck className="w-3.5 h-3.5 text-blue-500" />
                        </span>
                      )}
                      {canPrint && (
                        <Button
                          size="icon"
                          variant="ghost"
                          className="h-7 w-7"
                          title="Deckblatt drucken"
                          aria-label="Deckblatt drucken"
                          data-testid={`button-deckblatt-${shipment.id}`}
                          disabled={printingId !== null || advancingId !== null}
                          onClick={(event) => { event.stopPropagation(); void handlePrintDeckblatt(shipment); }}
                        >
                          {printingId === shipment.id ? <Loader2 className="w-4 h-4 animate-spin" /> : <Printer className="w-4 h-4" />}
                        </Button>
                      )}
                      {canAdvance && (
                        <Button
                          size="icon"
                          variant="outline"
                          className="h-7 w-7"
                          title={nextShipmentStatus(shipment.status) ? `Weiter zu „${nextShipmentStatus(shipment.status)}“` : "Kein nächster Status in der Weiter-Folge"}
                          aria-label={nextShipmentStatus(shipment.status) ? `Weiter zu ${nextShipmentStatus(shipment.status)}` : "Weiter – kein nächster Status"}
                          data-testid={`button-advance-shipment-${shipment.id}`}
                          disabled={!nextShipmentStatus(shipment.status) || printingId !== null || advancingId !== null}
                          onClick={(event) => { event.stopPropagation(); void handleAdvanceShipment(shipment); }}
                        >
                          {advancingId === shipment.id ? <Loader2 className="w-4 h-4 animate-spin" /> : <ChevronsRight className="w-4 h-4" />}
                        </Button>
                      )}
                      {shipment.gesperrtFuerSpedition ? (
                        <Lock className="w-4 h-4 text-red-500" />
                      ) : (
                        <ArrowRight className="w-4 h-4 text-slate-300" />
                      )}
                    </div>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>

      <ShipmentDrawer
        shipmentId={selectedShipmentId}
        open={isDrawerOpen}
        onOpenChange={setIsDrawerOpen}
      />
      <BulkCreateDialog
        open={isBulkOpen}
        onOpenChange={(v) => { setIsBulkOpen(v); if (!v) setTemplateInitialRows(undefined); }}
        initialRows={templateInitialRows}
      />
      <TemplatesDialog
        open={isTemplatesOpen}
        onOpenChange={setIsTemplatesOpen}
        onLoadToMassenanlage={(template: TemplateRow) => {
          setTemplateInitialRows([{
            bezeichnung: template.bezeichnung ?? "",
            lkwArt: template.lkw_art ?? "",
            etaTime: template.eta_time ?? "",
            tor: template.tor ?? "",
            speditionId: template.spedition_id ? String(template.spedition_id) : "",
            relation: template.relation ?? "",
            telefon: template.telefon ?? "",
            status: template.status === "Erwartet" ? "Angemeldet" : template.status,
          }]);
          setIsTemplatesOpen(false);
          setIsBulkOpen(true);
        }}
      />
    </div>
  );
}
