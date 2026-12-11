import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  Building2,
  Camera,
  Check,
  CheckCircle2,
  FileText,
  ImagePlus,
  RefreshCw,
  ScanLine,
  Search,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import {
  addDaysToIsoDate,
  computePurchaseTotals,
  PAYMENT_TERM_OPTIONS,
  PURCHASE_RECEIPT_TYPES,
  resolveTermDays,
  type ImportedPurchaseDraft,
  type ImportedPurchaseDraftTax,
  type PaymentTermType,
  type PurchaseReceiptType,
  type ScannedInvoiceResult,
  type Supplier,
} from "../types/erp";
import {
  getAvailableArticleCategories,
  getCategoryFieldProfile,
  inferBeverageCategory,
  type WineItem,
} from "../types/wine";
import { authFetch } from "../lib/authFetch";
import { formatARS, matchesWineSearch } from "../lib/storage";
import {
  mapScannedTaxesToDraft,
  matchSupplierFromInvoice,
  matchWineFromInvoiceItem,
  optimizeInvoiceImageDataUrl,
  prepareInvoicePdfPages,
  readFileAsDataUrl,
  type PreparedInvoicePage,
} from "../lib/invoiceScanner";

interface ReconciledLine {
  rowId: string;
  include: boolean;
  resolution: "existing" | "create_new";
  matchedWineId: string;
  matchReason: "barcode" | "exact_name" | "fuzzy_name" | "manual" | "none";
  rawDescription: string;
  // New article fields
  newNombre: string;
  newBodega: string;
  newVarietal: string;
  newTipo: string;
  newVolumen: string;
  newCodigoBarra: string;
  codigoProveedor: string;
  // Purchase line fields
  entryMode: "box" | "unit";
  quantity: number;
  unitsPerBox: number;
  priceInputMode: "box" | "unit";
  unitPrice: number;
  discountPercent: number | null;
  priceIncludesTax: boolean;
}

interface AiQuotaInfo {
  usedScans: number;
  limit: number;
  remaining: number;
  isSuperAdmin?: boolean;
}

const NON_RETRYABLE_INVOICE_CODES = new Set([
  "QUOTA_EXCEEDED_MONTHLY",
  "TENANT_INACTIVE",
  "TENANT_EXPIRED",
  "FEATURE_DISABLED",
  "MODULE_DISABLED",
  "EMPLOYEE_PAUSED",
  "PERMISSION_DENIED",
]);

interface PurchaseInvoiceScannerTabProps {
  suppliers: Supplier[];
  wines: WineItem[];
  aiQuota?: AiQuotaInfo | null;
  onQuickCreateSupplier: (
    supplier: Omit<Supplier, "createdAt" | "updatedAt">
  ) => Promise<Supplier>;
  onCreateWinesFromInvoice: (
    items: Array<{
      tempKey: string;
      nombre: string;
      bodega: string;
      varietal: string;
      tipo: string;
      volumen: string;
      codigoBarra: string;
      unidadesPorCaja: number;
      costo: number | null;
      supplierId: string;
      supplierName: string;
      notas: string;
    }>
  ) => Promise<Record<string, string>>;
  onApplyDraftToRegister: (draft: ImportedPurchaseDraft) => void;
}

type ScanStage = "idle" | "preparing" | "analyzing" | "reconciling" | "ready" | "error";

export default function PurchaseInvoiceScannerTab({
  suppliers,
  wines,
  aiQuota,
  onQuickCreateSupplier,
  onCreateWinesFromInvoice,
  onApplyDraftToRegister,
}: PurchaseInvoiceScannerTabProps) {
  const [pages, setPages] = useState<PreparedInvoicePage[]>([]);
  const [selectedPageIdx, setSelectedPageIdx] = useState(0);
  const [stage, setStage] = useState<ScanStage>("idle");
  const [stageMessage, setStageMessage] = useState("");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);

  // Live camera modal/viewport state
  const [cameraOpen, setCameraOpen] = useState(false);
  const [cameraFacing, setCameraFacing] = useState<"environment" | "user">("environment");
  const [cameraError, setCameraError] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const pdfInputRef = useRef<HTMLInputElement | null>(null);

  // Extracted & reconciled invoice state
  const [scanResult, setScanResult] = useState<ScannedInvoiceResult | null>(null);
  const [supplierMode, setSupplierMode] = useState<"existing" | "create_new">("existing");
  const [selectedSupplierId, setSelectedSupplierId] = useState("");
  const [supplierMatchHint, setSupplierMatchHint] = useState("");
  const [newSupName, setNewSupName] = useState("");
  const [newSupCuit, setNewSupCuit] = useState("");
  const [newSupPhone, setNewSupPhone] = useState("");
  const [newSupAddress, setNewSupAddress] = useState("");
  const [newSupTerm, setNewSupTerm] = useState<PaymentTermType>("30d");
  const [creatingSupNow, setCreatingSupNow] = useState(false);

  const [receiptType, setReceiptType] = useState<PurchaseReceiptType>("Factura A");
  const [receiptNumber, setReceiptNumber] = useState("");
  const [purchaseDate, setPurchaseDate] = useState("");
  const [paymentTerm, setPaymentTerm] = useState<PaymentTermType>("30d");
  const [customTermDays, setCustomTermDays] = useState(30);
  const [dueDate, setDueDate] = useState("");
  const [notes, setNotes] = useState("");

  const [lines, setLines] = useState<ReconciledLine[]>([]);
  const [taxes, setTaxes] = useState<ImportedPurchaseDraftTax[]>([]);
  const [printedTotal, setPrintedTotal] = useState<number>(0);

  // Picker popover for reassigning an existing wine
  const [pickingRowId, setPickingRowId] = useState<string | null>(null);
  const [pickerSearch, setPickerSearch] = useState("");

  // Custom tax adder inside reconciliation
  const [customTaxLabel, setCustomTaxLabel] = useState("");
  const [customTaxKind, setCustomTaxKind] = useState<"percent" | "fixed">("fixed");
  const [customTaxValue, setCustomTaxValue] = useState("");

  const [applying, setApplying] = useState(false);

  const availableCategories = useMemo(
    () => getAvailableArticleCategories(wines),
    [wines]
  );

  // ---------- Camera lifecycle ----------
  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  useEffect(() => {
    if (!cameraOpen) {
      stopCamera();
      return;
    }
    let cancelled = false;
    setCameraError(null);
    navigator.mediaDevices
      ?.getUserMedia({
        video: {
          facingMode: { ideal: cameraFacing },
          width: { ideal: 1920 },
          height: { ideal: 1080 },
        },
        audio: false,
      })
      .then((stream) => {
        if (cancelled) {
          for (const t of stream.getTracks()) t.stop();
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          void videoRef.current.play().catch(() => undefined);
        }
      })
      .catch((err) => {
        setCameraError(
          err instanceof Error
            ? `No se pudo acceder a la cámara (${err.message}). Podés subir una foto o PDF.`
            : "No se pudo abrir la cámara en vivo."
        );
      });

    return () => {
      cancelled = true;
      stopCamera();
    };
  }, [cameraFacing, cameraOpen, stopCamera]);

  const handleCaptureCameraFrame = () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth || !video.videoHeight) return;
    const maxDim = 1480;
    const scale = Math.min(1, maxDim / Math.max(video.videoWidth, video.videoHeight));
    const w = Math.max(1, Math.round(video.videoWidth * scale));
    const h = Math.max(1, Math.round(video.videoHeight * scale));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, w, h);
    const dataUrl = canvas.toDataURL("image/jpeg", 0.8);
    setPages((prev) => {
      const next = [
        ...prev,
        {
          id: `cam_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
          label: `Foto cámara #${prev.length + 1}`,
          dataUrl,
          mimeType: "image/jpeg" as const,
        },
      ].slice(0, 8);
      setSelectedPageIdx(next.length - 1);
      return next;
    });
  };

  // ---------- File Handlers ----------
  const handleSelectPhotos = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setErrorMessage(null);
    setStage("preparing");
    setStageMessage("Optimizando fotos del comprobante...");
    try {
      const added: PreparedInvoicePage[] = [];
      for (const file of Array.from(fileList).slice(0, 8 - pages.length)) {
        const raw = await readFileAsDataUrl(file);
        const optimized = await optimizeInvoiceImageDataUrl(raw, 1480);
        added.push({
          id: `img_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          label: file.name,
          dataUrl: optimized,
          mimeType: "image/jpeg",
        });
      }
      setPages((prev) => {
        const next = [...prev, ...added].slice(0, 8);
        setSelectedPageIdx(Math.max(0, next.length - added.length));
        return next;
      });
      setStage(scanResult ? "ready" : "idle");
      setStageMessage("");
    } catch (err) {
      setStage("error");
      setErrorMessage(
        err instanceof Error ? err.message : "No se pudieron procesar las fotos."
      );
    }
  };

  const handleSelectPdf = async (fileList: FileList | null) => {
    const file = fileList?.[0];
    if (!file) return;
    setErrorMessage(null);
    setStage("preparing");
    setStageMessage(`Renderizando páginas de ${file.name}...`);
    try {
      const pdfPages = await prepareInvoicePdfPages(file, 8);
      if (pdfPages.length === 0) {
        throw new Error("El PDF no contiene páginas legibles.");
      }
      setPages(pdfPages);
      setSelectedPageIdx(0);
      setStage(scanResult ? "ready" : "idle");
      setStageMessage("");
      // Auto-start analysis right away when a PDF is uploaded cleanly
      await runInvoiceAnalysis(pdfPages, file.name);
    } catch (err) {
      setStage("error");
      setErrorMessage(
        err instanceof Error ? err.message : "No se pudo abrir el archivo PDF."
      );
    }
  };

  // ---------- Hydrate Reconciliation from API response ----------
  const hydrateReconciliation = useCallback(
    (result: ScannedInvoiceResult) => {
      setScanResult(result);
      setWarnings(result.warnings || []);

      // 1. Supplier match
      const supMatch = matchSupplierFromInvoice(result.supplier, suppliers);
      if (supMatch.supplier) {
        setSupplierMode("existing");
        setSelectedSupplierId(supMatch.supplier.id);
        setSupplierMatchHint(
          supMatch.matchReason === "cuit"
            ? `Coincidencia exacta por CUIT (${supMatch.supplier.cuit})`
            : `Coincidencia por razón social (${supMatch.supplier.name})`
        );
      } else {
        setSupplierMode(result.supplier.name || result.supplier.cuit ? "create_new" : "existing");
        setSelectedSupplierId(suppliers[0]?.id || "");
        setSupplierMatchHint("Proveedor no encontrado en tu agenda");
        setNewSupName(result.supplier.name || "");
        setNewSupCuit(result.supplier.cuit || "");
        setNewSupPhone(result.supplier.phone || "");
        setNewSupAddress(result.supplier.address || "");
        setNewSupTerm(result.receipt.paymentTerm || "30d");
      }

      // 2. Header
      setReceiptType(result.receipt.receiptType);
      setReceiptNumber(result.receipt.receiptNumber);
      setPurchaseDate(result.receipt.purchaseDate);
      setPaymentTerm(result.receipt.paymentTerm);
      setCustomTermDays(result.receipt.termDays || resolveTermDays(result.receipt.paymentTerm));
      setDueDate(result.receipt.dueDate);
      setNotes(result.receipt.notes);

      // 3. Lines reconciled against wines
      const reconciled: ReconciledLine[] = result.items.map((it, idx) => {
        const wineMatch = matchWineFromInvoiceItem(it, wines);
        const category = inferBeverageCategory(
          it.tipo,
          `${it.nombre} ${it.bodega} ${it.varietal} ${it.rawDescription}`
        );
        const profile = getCategoryFieldProfile(category);
        return {
          rowId: `scan_row_${idx}_${Date.now()}`,
          include: true,
          resolution: wineMatch.wine ? "existing" : "create_new",
          matchedWineId: wineMatch.wine?.id || "",
          matchReason: wineMatch.matchReason,
          rawDescription: it.rawDescription || it.nombre,
          newNombre: it.nombre,
          newBodega: it.bodega,
          newVarietal: it.varietal,
          newTipo: category,
          newVolumen: it.volumen || profile.defaultVolume,
          newCodigoBarra: it.codigoBarra,
          codigoProveedor: it.codigoProveedor,
          entryMode: it.entryMode,
          quantity: Math.max(1, Math.round(it.quantity || 1)),
          unitsPerBox: it.entryMode === "box" ? Math.max(1, Math.round(it.unitsPerBox || 6)) : 1,
          priceInputMode: it.priceInputMode,
          unitPrice: Math.max(0, Number(it.unitPrice) || 0),
          discountPercent: it.discountPercent,
          priceIncludesTax: it.priceIncludesTax,
        };
      });
      setLines(reconciled);

      // 4. Taxes & printed total
      setTaxes(mapScannedTaxesToDraft(result.taxes));
      setPrintedTotal(Math.max(0, Number(result.summary?.printedTotal) || 0));
      setStage("ready");
      setStageMessage("");
    },
    [suppliers, wines]
  );

  // ---------- Run Gemini Server Analysis ----------
  const runInvoiceAnalysis = async (
    targetPages: PreparedInvoicePage[] = pages,
    explicitFileName?: string
  ) => {
    if (targetPages.length === 0) {
      setErrorMessage("Capturá o subí al menos una hoja del comprobante.");
      return;
    }
    setCameraOpen(false);
    setErrorMessage(null);
    setStage("analyzing");
    setStageMessage(
      `Leyendo ${targetPages.length} ${targetPages.length === 1 ? "hoja" : "hojas"} del comprobante...`
    );
    try {
      const combinedHint = targetPages
        .map((p, idx) =>
          p.textHint ? `--- PÁGINA ${idx + 1} ---\n${p.textHint}` : ""
        )
        .filter(Boolean)
        .join("\n\n");

      let data: (ScannedInvoiceResult & { error?: string; code?: string }) | null = null;
      const maxInvoiceRetries = 2;
      for (let attempt = 0; attempt <= maxInvoiceRetries; attempt++) {
        const resp = await authFetch("/api/purchase/scan-invoice", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            pages: targetPages.map((p) => ({
              imageBase64: p.dataUrl,
              mimeType: p.mimeType,
            })),
            textHint: combinedHint || undefined,
            fileName: explicitFileName || targetPages[0]?.label,
          }),
        });
        const parsed = (await resp.json().catch(() => ({}))) as ScannedInvoiceResult & {
          error?: string;
          code?: string;
        };

        if (resp.ok) {
          data = parsed;
          break;
        }

        if (
          resp.status === 403 ||
          (parsed.code && NON_RETRYABLE_INVOICE_CODES.has(parsed.code))
        ) {
          throw new Error(parsed.error || "No tenés cupo o habilitación para escanear comprobantes.");
        }

        if ((resp.status === 429 || resp.status === 503) && attempt < maxInvoiceRetries) {
          const retryHeader = resp.headers.get("Retry-After");
          const parsedSec = retryHeader ? parseInt(retryHeader, 10) : NaN;
          const waitSec =
            Number.isFinite(parsedSec) && parsedSec > 0 && parsedSec <= 15
              ? parsedSec
              : 3 + attempt * 2;
          setStageMessage(
            `Límite momentáneo de IA alcanzado. Reintentando en ${Math.round(waitSec)}s (${attempt + 1}/${maxInvoiceRetries})...`
          );
          await new Promise((r) => setTimeout(r, waitSec * 1000));
          continue;
        }

        throw new Error(parsed.error || "No se pudo analizar la factura.");
      }

      if (!data) {
        throw new Error("No se pudo analizar la factura.");
      }

      setStage("reconciling");
      setStageMessage("Conciliando proveedor, códigos de barra e impuestos...");
      hydrateReconciliation(data);
    } catch (err) {
      setStage("error");
      setStageMessage("");
      setErrorMessage(
        err instanceof Error
          ? err.message
          : "Ocurrió un error al escanear el comprobante."
      );
    }
  };

  // Live totals calculation matching Registro de Compras engine
  const liveTotals = useMemo(() => {
    const activeLines = lines.filter((l) => l.include);
    const activeTaxes = taxes
      .filter((t) => t.enabled)
      .map((t) => ({
        id: t.id,
        label: t.label,
        kind: t.kind,
        rateOrAmount: Math.max(0, Number(t.rateOrAmount) || 0),
      }));

    return computePurchaseTotals(
      activeLines.map((l) => ({
        wineId: l.matchedWineId || l.rowId,
        nombre: l.newNombre || l.rawDescription,
        codigoBarra: l.newCodigoBarra,
        entryMode: l.entryMode,
        boxCount: l.quantity,
        unitsPerBox: l.unitsPerBox,
        priceIncludesTax: l.priceIncludesTax,
        priceInputMode: l.priceInputMode,
        enteredPrice: l.unitPrice,
      })),
      activeTaxes
    );
  }, [lines, taxes]);

  const totalDifference = useMemo(() => {
    if (printedTotal <= 0) return 0;
    return Math.round((liveTotals.total - printedTotal) * 100) / 100;
  }, [liveTotals.total, printedTotal]);

  const includedCount = useMemo(() => lines.filter((l) => l.include).length, [lines]);
  const newArticlesCount = useMemo(
    () => lines.filter((l) => l.include && l.resolution === "create_new").length,
    [lines]
  );

  // ---------- Quick create supplier button ----------
  const handleCreateSupplierNow = async () => {
    const cleanName = newSupName.trim();
    if (!cleanName) return;
    setCreatingSupNow(true);
    setErrorMessage(null);
    try {
      const days = resolveTermDays(newSupTerm, customTermDays);
      const created = await onQuickCreateSupplier({
        id: `sup_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        name: cleanName,
        cuit: newSupCuit.trim(),
        phone: newSupPhone.trim(),
        email: scanResult?.supplier.email || "",
        address: newSupAddress.trim(),
        category: "Bodega / Distribuidora",
        defaultTerm: newSupTerm,
        defaultTermDays: days,
        notes: "Alta desde escaneo de factura",
      });
      setSupplierMode("existing");
      setSelectedSupplierId(created.id);
      setSupplierMatchHint(`Proveedor "${created.name}" creado y vinculado`);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "No se pudo crear el proveedor."
      );
    } finally {
      setCreatingSupNow(false);
    }
  };

  // ---------- Confirm & Apply to Registro de Compras ----------
  const handleApplyToRegister = async () => {
    if (includedCount === 0) {
      setErrorMessage("Incluí al menos un renglón para pasar al registro de compras.");
      return;
    }

    setApplying(true);
    setErrorMessage(null);
    try {
      // 1. Resolve or create supplier
      let resolvedSup = suppliers.find((s) => s.id === selectedSupplierId) || null;
      if (supplierMode === "create_new" || !resolvedSup) {
        const fallbackName =
          newSupName.trim() || scanResult?.supplier.name?.trim() || "";
        if (!fallbackName) {
          throw new Error(
            "Seleccioná un proveedor o ingresá la razón social para el alta rápida."
          );
        }
        const days = resolveTermDays(newSupTerm, customTermDays);
        resolvedSup = await onQuickCreateSupplier({
          id: `sup_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          name: fallbackName,
          cuit: newSupCuit.trim(),
          phone: newSupPhone.trim(),
          email: scanResult?.supplier.email || "",
          address: newSupAddress.trim(),
          category: "Bodega / Distribuidora",
          defaultTerm: newSupTerm,
          defaultTermDays: days,
          notes: "Alta desde escaneo de factura",
        });
      }

      // 2. Auto-create any confirmed new articles
      const activeLines = lines.filter((l) => l.include);
      const linesToCreate = activeLines.filter((l) => l.resolution === "create_new");

      let createdIdsByKey: Record<string, string> = {};
      if (linesToCreate.length > 0) {
        // Compute net unit cost per row from liveTotals
        const computedItems = liveTotals.items;
        const payloadToCreate = linesToCreate.map((l) => {
          const activeIdx = activeLines.findIndex((al) => al.rowId === l.rowId);
          const netCost = activeIdx >= 0 ? computedItems[activeIdx]?.netUnitCost ?? 0 : 0;
          return {
            tempKey: l.rowId,
            nombre: l.newNombre.trim() || l.rawDescription.trim() || "Artículo sin nombre",
            bodega: l.newBodega.trim(),
            varietal: l.newVarietal.trim(),
            tipo: l.newTipo || "Otro",
            volumen: l.newVolumen.trim() || getCategoryFieldProfile(l.newTipo).defaultVolume,
            codigoBarra: l.newCodigoBarra.trim(),
            unidadesPorCaja: l.entryMode === "box" ? Math.max(1, l.unitsPerBox) : 6,
            costo: netCost > 0 ? netCost : null,
            supplierId: resolvedSup.id,
            supplierName: resolvedSup.name,
            notas: l.codigoProveedor ? `Cód. proveedor: ${l.codigoProveedor}` : "",
          };
        });
        createdIdsByKey = await onCreateWinesFromInvoice(payloadToCreate);
      }

      // 3. Build ImportedPurchaseDraft
      const winesById = new Map(wines.map((w) => [w.id, w]));
      const draftLines = activeLines
        .map((l) => {
          const wineId =
            l.resolution === "create_new"
              ? createdIdsByKey[l.rowId] || ""
              : l.matchedWineId;
          if (!wineId) return null;
          const existingWine = winesById.get(wineId);
          const displayName = existingWine
            ? `${existingWine.nombre}${existingWine.bodega ? ` · ${existingWine.bodega}` : ""}`
            : `${l.newNombre.trim()}${l.newBodega.trim() ? ` · ${l.newBodega.trim()}` : ""}`;
          const barcode =
            l.newCodigoBarra.trim() ||
            existingWine?.codigoBarra ||
            existingWine?.codigoBarraCaja ||
            "";
          return {
            wineId,
            nombre: displayName,
            codigoBarra: barcode,
            entryMode: l.entryMode,
            boxCount: l.quantity,
            unitsPerBox: l.entryMode === "box" ? l.unitsPerBox : 1,
            priceIncludesTax: l.priceIncludesTax,
            priceInputMode: l.entryMode === "box" ? l.priceInputMode : ("unit" as const),
            enteredPrice: l.unitPrice,
          };
        })
        .filter((x): x is NonNullable<typeof x> => Boolean(x));

      if (draftLines.length === 0) {
        throw new Error("No quedaron renglones válidos para transferir a Registro de compras.");
      }

      const resolvedDays = resolveTermDays(paymentTerm, customTermDays);
      const safeDue =
        /^\d{4}-\d{2}-\d{2}$/.test(dueDate)
          ? dueDate
          : addDaysToIsoDate(purchaseDate, resolvedDays);

      const draft: ImportedPurchaseDraft = {
        draftId: `inv_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        supplierId: resolvedSup.id,
        purchaseDate,
        receiptType,
        receiptNumber: receiptNumber.trim(),
        paymentTerm,
        customTermDays: resolvedDays,
        dueDate: safeDue,
        notes: notes.trim(),
        lines: draftLines,
        taxes,
      };

      onApplyDraftToRegister(draft);
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : "No se pudo aplicar la factura al registro de compras."
      );
    } finally {
      setApplying(false);
    }
  };

  const handleResetAll = () => {
    setPages([]);
    setSelectedPageIdx(0);
    setScanResult(null);
    setLines([]);
    setTaxes([]);
    setWarnings([]);
    setErrorMessage(null);
    setStage("idle");
    setStageMessage("");
    setPrintedTotal(0);
  };

  const handleAddCustomTax = () => {
    const lbl = customTaxLabel.trim();
    const val = Math.max(0, Number(customTaxValue) || 0);
    if (!lbl) return;
    setTaxes((prev) => [
      ...prev,
      {
        id: `tax_scan_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
        label: lbl,
        kind: customTaxKind,
        rateOrAmount: val,
        enabled: true,
        isCustom: true,
      },
    ]);
    setCustomTaxLabel("");
    setCustomTaxValue("");
  };

  const pickerResults = useMemo(() => {
    const q = pickerSearch.trim();
    const list = q ? wines.filter((w) => matchesWineSearch(w, q)) : wines;
    return list.slice(0, 12);
  }, [pickerSearch, wines]);

  const selectedPage = pages[selectedPageIdx] || pages[0] || null;
  const isBusy = stage === "preparing" || stage === "analyzing" || stage === "reconciling";

  const quotaExhausted = Boolean(
    aiQuota && !aiQuota.isSuperAdmin && (aiQuota.limit <= 0 || aiQuota.remaining <= 0)
  );
  const quotaNearLimit = Boolean(
    aiQuota &&
      !aiQuota.isSuperAdmin &&
      aiQuota.limit > 0 &&
      !quotaExhausted &&
      aiQuota.usedScans / aiQuota.limit >= 0.85
  );

  return (
    <div className="flex flex-col gap-5">
      {aiQuota && !aiQuota.isSuperAdmin && (
        <div
          className={`border px-4 py-3 rounded-xl text-xs flex flex-wrap items-center justify-between gap-2 ${
            quotaExhausted
              ? "bg-[#FEF2F2] border-[#FECACA] text-[#B91C1C]"
              : quotaNearLimit
                ? "bg-[#FFFBEB] border-[#FDE68A] text-[#92400E]"
                : "bg-white border-[#E6DFD5] text-[#171412]"
          }`}
        >
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 shrink-0 text-[#7A1C2E]" />
            <span>
              {quotaExhausted
                ? `Cupo mensual de escaneo IA agotado (${aiQuota.usedScans} / ${aiQuota.limit}). Podés cargar tus compras manualmente desde "Registrar compra".`
                : `Cupo mensual de escaneo IA: ${aiQuota.usedScans} / ${aiQuota.limit} páginas o lecturas usadas (${aiQuota.remaining} disponibles).`}
            </span>
          </div>
        </div>
      )}

      {/* Capture Station */}
      <div className="bg-white border border-[#E6DFD5] rounded-2xl p-5 flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-[#171412]">
              Digitalizar factura o remito de proveedor
            </h2>
            <p className="text-xs text-[#6E655F]">
              Capturá con cámara en vivo, subí una foto o cargá un PDF (incluso de varias páginas). El sistema extrae proveedor, artículos, descuentos, impuestos y totales.
            </p>
          </div>
          {(pages.length > 0 || scanResult) && (
            <button
              type="button"
              disabled={isBusy || applying}
              onClick={handleResetAll}
              className="min-h-[36px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] hover:bg-[#F2EEE8] text-xs font-semibold text-[#564243] whitespace-nowrap shrink-0"
            >
              Limpiar y nuevo comprobante
            </button>
          )}
        </div>

        {/* Hidden file inputs */}
        <input
          ref={photoInputRef}
          type="file"
          accept="image/*"
          multiple
          className="hidden"
          onChange={(e) => {
            void handleSelectPhotos(e.target.files);
            e.target.value = "";
          }}
        />
        <input
          ref={pdfInputRef}
          type="file"
          accept="application/pdf"
          className="hidden"
          onChange={(e) => {
            void handleSelectPdf(e.target.files);
            e.target.value = "";
          }}
        />

        {/* 3 Capture Mode Buttons */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <button
            type="button"
            disabled={isBusy || pages.length >= 8}
            onClick={() => setCameraOpen((v) => !v)}
            className={`min-h-[54px] px-4 py-3 rounded-xl border text-left flex items-center gap-3 transition-colors disabled:opacity-50 ${
              cameraOpen
                ? "border-[#7A1C2E] bg-[#7A1C2E] text-white"
                : "border-[#E6DFD5] bg-[#FAF8F5] hover:border-[#7A1C2E] hover:bg-white text-[#171412]"
            }`}
          >
            <Camera
              className={`w-5 h-5 shrink-0 ${cameraOpen ? "text-white" : "text-[#7A1C2E]"}`}
            />
            <div className="min-w-0">
              <p className="text-xs font-semibold whitespace-nowrap">Cámara en vivo</p>
              <p
                className={`text-[11px] truncate ${
                  cameraOpen ? "text-white/80" : "text-[#6E655F]"
                }`}
              >
                Sacar 1 o varias hojas al instante
              </p>
            </div>
          </button>

          <button
            type="button"
            disabled={isBusy || pages.length >= 8}
            onClick={() => photoInputRef.current?.click()}
            className="min-h-[54px] px-4 py-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] hover:border-[#7A1C2E] hover:bg-white text-left flex items-center gap-3 transition-colors disabled:opacity-50"
          >
            <ImagePlus className="w-5 h-5 shrink-0 text-[#7A1C2E]" />
            <div className="min-w-0">
              <p className="text-xs font-semibold text-[#171412] whitespace-nowrap">
                Subir foto / imagen
              </p>
              <p className="text-[11px] text-[#6E655F] truncate">
                JPG, PNG o captura de WhatsApp
              </p>
            </div>
          </button>

          <button
            type="button"
            disabled={isBusy}
            onClick={() => pdfInputRef.current?.click()}
            className="min-h-[54px] px-4 py-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] hover:border-[#7A1C2E] hover:bg-white text-left flex items-center gap-3 transition-colors disabled:opacity-50"
          >
            <FileText className="w-5 h-5 shrink-0 text-[#7A1C2E]" />
            <div className="min-w-0">
              <p className="text-xs font-semibold text-[#171412] whitespace-nowrap">
                Subir documento PDF
              </p>
              <p className="text-[11px] text-[#6E655F] truncate">
                Factura electrónica AFIP o escaneada
              </p>
            </div>
          </button>
        </div>

        {/* Live Camera Panel */}
        {cameraOpen && (
          <div className="rounded-xl border border-[#E6DFD5] bg-[#171412] p-3 flex flex-col gap-3">
            <div className="relative rounded-lg overflow-hidden bg-black aspect-[4/3] max-h-[380px] flex items-center justify-center">
              {cameraError ? (
                <div className="p-4 text-center text-xs text-white/90 max-w-sm">
                  {cameraError}
                </div>
              ) : (
                <>
                  <video
                    ref={videoRef}
                    playsInline
                    muted
                    autoPlay
                    className="w-full h-full object-contain"
                  />
                  <div className="pointer-events-none absolute inset-4 border border-dashed border-white/45 rounded-lg" />
                </>
              )}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    setCameraFacing((prev) =>
                      prev === "environment" ? "user" : "environment"
                    )
                  }
                  className="min-h-[38px] px-3 rounded-lg bg-white/10 hover:bg-white/20 text-white text-xs font-medium whitespace-nowrap"
                >
                  Cambiar cámara
                </button>
                <span className="text-xs text-white/75 font-mono tabular-nums">
                  {pages.length}/8 hoja(s) capturada(s)
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setCameraOpen(false)}
                  className="min-h-[38px] px-3 rounded-lg bg-white/10 hover:bg-white/20 text-white text-xs font-medium"
                >
                  Cerrar visor
                </button>
                <button
                  type="button"
                  disabled={Boolean(cameraError) || pages.length >= 8}
                  onClick={handleCaptureCameraFrame}
                  className="min-h-[38px] px-4 rounded-lg bg-[#7A1C2E] hover:bg-[#9E2A3F] text-white text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-45 whitespace-nowrap"
                >
                  <Camera className="w-4 h-4" />
                  <span>Capturar hoja</span>
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Captured Pages Strip + Analyze Action */}
        {pages.length > 0 && (
          <div className="border-t border-[#F2EEE8] pt-4 flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs text-[#6E655F]">
                <span className="font-semibold text-[#171412]">Hojas listas</span>
                <span aria-hidden="true"> · </span>
                <span className="font-mono tabular-nums">{pages.length} página(s)</span>
                <span aria-hidden="true"> · </span>
                <span>Revisá que los totales y precios se lean nítidos</span>
              </div>
              <button
                type="button"
                disabled={isBusy || applying}
                onClick={() => void runInvoiceAnalysis()}
                className="min-h-[40px] px-4 rounded-xl bg-[#7A1C2E] hover:bg-[#9E2A3F] text-white text-xs font-semibold inline-flex items-center gap-2 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                {isBusy ? (
                  <RefreshCw className="w-4 h-4 animate-spin" />
                ) : (
                  <Sparkles className="w-4 h-4" />
                )}
                <span>
                  {scanResult ? "Reanalizar comprobante" : "Analizar comprobante"}
                </span>
              </button>
            </div>

            <div className="flex flex-wrap gap-2.5">
              {pages.map((p, idx) => (
                <div
                  key={p.id}
                  className={`relative w-24 rounded-xl border overflow-hidden transition-colors ${
                    idx === selectedPageIdx
                      ? "border-[#7A1C2E] bg-[#FAF8F5]"
                      : "border-[#E6DFD5] bg-[#FAF8F5]"
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => setSelectedPageIdx(idx)}
                    className="block w-full text-left"
                  >
                    {p.mimeType === "application/pdf" ? (
                      <div className="h-24 flex flex-col items-center justify-center gap-1 p-2 text-[#6E655F]">
                        <FileText className="w-6 h-6 text-[#7A1C2E]" />
                        <span className="text-[10px] truncate w-full text-center">
                          PDF
                        </span>
                      </div>
                    ) : (
                      <img
                        src={p.dataUrl}
                        alt={p.label}
                        className="w-full h-24 object-cover"
                      />
                    )}
                    <div className="px-1.5 py-1 text-[10px] font-mono tabular-nums text-[#6E655F] truncate border-t border-[#E6DFD5]">
                      Hoja {idx + 1}
                    </div>
                  </button>
                  <button
                    type="button"
                    disabled={isBusy}
                    aria-label={`Quitar hoja ${idx + 1}`}
                    onClick={() => {
                      setPages((prev) => prev.filter((item) => item.id !== p.id));
                      setSelectedPageIdx((prev) => Math.max(0, prev - 1));
                    }}
                    className="absolute top-1 right-1 h-5 w-5 rounded-md bg-white/90 border border-[#E6DFD5] text-[#B91C1C] flex items-center justify-center hover:bg-white"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Progress / Error / Warning Banner */}
        {isBusy && (
          <div className="rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] px-4 py-3 flex items-center gap-3 text-xs text-[#171412]">
            <RefreshCw className="w-4 h-4 animate-spin text-[#7A1C2E] shrink-0" />
            <span className="font-medium">{stageMessage || "Procesando..."}</span>
          </div>
        )}

        {errorMessage && (
          <div className="rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs text-[#B91C1C]">
            <div className="flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{errorMessage}</span>
            </div>
            {pages.length > 0 && !isBusy && (
              <button
                type="button"
                onClick={() => void runInvoiceAnalysis()}
                className="px-3 py-1 rounded-lg bg-white border border-[#FECACA] font-semibold text-[#B91C1C] hover:bg-[#FEF2F2] whitespace-nowrap"
              >
                Reintentar lectura
              </button>
            )}
          </div>
        )}

        {warnings.length > 0 && (
          <div className="rounded-xl border border-[#FDE68A] bg-[#FFFBEB] px-4 py-3 flex flex-col gap-1 text-xs text-[#92400E]">
            {warnings.map((w, i) => (
              <div key={i} className="flex items-start gap-2">
                <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                <span>{w}</span>
              </div>
            ))}
          </div>
        )}

        {/* Idle guidance */}
        {pages.length === 0 && !scanResult && !isBusy && (
          <div className="rounded-xl border border-dashed border-[#E6DFD5] bg-[#FAF8F5] p-6 text-center flex flex-col items-center gap-2">
            <ScanLine className="w-7 h-7 text-[#7A1C2E]" />
            <p className="text-sm font-semibold text-[#171412]">
              Listo para escanear tu próxima factura o remito
            </p>
            <p className="text-xs text-[#6E655F] max-w-lg">
              Encuadrá la hoja completa con buena luz para leer CUIT, códigos EAN, bultos, bonificaciones e impuestos. Luego revisás todo antes de confirmar el ingreso a Compras.
            </p>
          </div>
        )}
      </div>

      {/* Reconciliation Workspace */}
      {scanResult && stage === "ready" && (
        <div className="grid grid-cols-1 xl:grid-cols-[360px_1fr] gap-5 items-start">
          {/* Left Column: Preview + Fiscal Reconciliation + Apply CTA (Annexes) */}
          <aside className="bg-white border border-[#E6DFD5] rounded-2xl p-5 flex flex-col gap-4 xl:sticky xl:top-20">
            <h3 className="text-sm font-semibold text-[#171412] border-b border-[#F2EEE8] pb-2.5">
              Cuadre fiscal y transferencia
            </h3>

            {selectedPage && selectedPage.mimeType !== "application/pdf" && (
              <div className="rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] overflow-hidden">
                <img
                  src={selectedPage.dataUrl}
                  alt={selectedPage.label}
                  className="w-full max-h-56 object-contain bg-white"
                />
                <div className="px-3 py-1.5 text-[11px] font-mono tabular-nums text-[#6E655F] border-t border-[#E6DFD5] flex items-center justify-between">
                  <span className="truncate">{selectedPage.label}</span>
                  <span>
                    {selectedPageIdx + 1}/{pages.length}
                  </span>
                </div>
              </div>
            )}

            <div className="flex flex-col gap-2 text-xs">
              <div className="flex items-center justify-between text-[#6E655F]">
                <span>Subtotal Neto calculado</span>
                <span className="font-mono tabular-nums font-semibold text-[#171412]">
                  {formatARS(liveTotals.netSubtotal)}
                </span>
              </div>
              <div className="flex items-center justify-between text-[#6E655F]">
                <span>Total impuestos</span>
                <span className="font-mono tabular-nums font-semibold text-[#171412]">
                  {formatARS(liveTotals.taxTotal)}
                </span>
              </div>
              <div className="flex items-baseline justify-between pt-2 border-t border-[#F2EEE8]">
                <span className="font-bold text-[#171412]">Total calculado</span>
                <span className="text-xl font-mono tabular-nums font-bold text-[#7A1C2E]">
                  {formatARS(liveTotals.total)}
                </span>
              </div>
              {printedTotal > 0 && (
                <>
                  <div className="flex items-center justify-between text-[#6E655F] pt-1">
                    <span>Total impreso en comprobante</span>
                    <span className="font-mono tabular-nums font-semibold text-[#171412]">
                      {formatARS(printedTotal)}
                    </span>
                  </div>
                  <div
                    className={`rounded-xl border px-3 py-2 flex items-center justify-between gap-2 text-xs font-medium ${
                      Math.abs(totalDifference) <= 5
                        ? "border-[#A7F3D0] bg-[#ECFDF5] text-[#1E6B43]"
                        : "border-[#FDE68A] bg-[#FFFBEB] text-[#92400E]"
                    }`}
                  >
                    <span className="inline-flex items-center gap-1.5">
                      {Math.abs(totalDifference) <= 5 ? (
                        <CheckCircle2 className="w-4 h-4 shrink-0" />
                      ) : (
                        <AlertTriangle className="w-4 h-4 shrink-0" />
                      )}
                      <span>
                        {Math.abs(totalDifference) <= 5
                          ? "Cuadre exacto"
                          : "Diferencia a revisar"}
                      </span>
                    </span>
                    <span className="font-mono tabular-nums font-bold">
                      {totalDifference >= 0 ? "+" : ""}
                      {formatARS(totalDifference)}
                    </span>
                  </div>
                </>
              )}
            </div>

            {newArticlesCount > 0 && (
              <div className="rounded-xl border border-[#FDE68A] bg-[#FFFBEB] px-3 py-2 text-[11px] text-[#92400E]">
                Se crearán automáticamente <strong>{newArticlesCount} artículo(s)</strong> nuevos en tu inventario al aplicar.
              </div>
            )}

            <button
              type="button"
              disabled={applying || includedCount === 0}
              onClick={() => void handleApplyToRegister()}
              className="min-h-[46px] px-4 rounded-xl bg-[#7A1C2E] hover:bg-[#9E2A3F] text-white text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-45 transition-colors whitespace-nowrap"
            >
              {applying ? (
                <RefreshCw className="w-4 h-4 animate-spin" />
              ) : (
                <Check className="w-4 h-4" />
              )}
              <span>
                {applying
                  ? "Creando artículos y pasando..."
                  : "Aplicar al registro de compras"}
              </span>
            </button>
          </aside>

          {/* Right Column: Supplier & Items */}
          <div className="flex flex-col gap-5">
            {/* 1. Supplier & Fiscal Header */}
            <div className="bg-white border border-[#E6DFD5] rounded-2xl p-5 flex flex-col gap-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-[#171412]">
                    1. Proveedor y cabecera del comprobante
                  </h3>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-[#6E655F] mt-0.5">
                    <span>
                      Detectado: {scanResult.supplier.name || "Sin nombre"}
                    </span>
                    {scanResult.supplier.cuit && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">
                          CUIT {scanResult.supplier.cuit}
                        </span>
                      </>
                    )}
                    {supplierMatchHint && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span
                          className={
                            supplierMode === "existing"
                              ? "text-[#1E6B43] font-medium"
                              : "text-[#92400E] font-medium"
                          }
                        >
                          {supplierMatchHint}
                        </span>
                      </>
                    )}
                  </div>
                </div>

                <div className="inline-flex rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] p-0.5 text-xs font-semibold">
                  <button
                    type="button"
                    onClick={() => setSupplierMode("existing")}
                    className={`px-3 py-1 rounded-md whitespace-nowrap transition-colors ${
                      supplierMode === "existing"
                        ? "bg-white text-[#171412] shadow-xs"
                        : "text-[#6E655F]"
                    }`}
                  >
                    Vincular existente
                  </button>
                  <button
                    type="button"
                    onClick={() => setSupplierMode("create_new")}
                    className={`px-3 py-1 rounded-md whitespace-nowrap transition-colors ${
                      supplierMode === "create_new"
                        ? "bg-white text-[#7A1C2E] shadow-xs"
                        : "text-[#6E655F]"
                    }`}
                  >
                    Alta rápida proveedor
                  </button>
                </div>
              </div>

              {supplierMode === "existing" ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="flex flex-col gap-1 sm:col-span-2">
                    <span className="text-xs font-medium text-[#6E655F]">
                      Proveedor vinculado *
                    </span>
                    <select
                      value={selectedSupplierId}
                      onChange={(e) => setSelectedSupplierId(e.target.value)}
                      className="min-h-[40px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-sm text-[#171412]"
                    >
                      <option value="">Seleccionar proveedor...</option>
                      {suppliers.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name} {s.cuit ? `· ${s.cuit}` : ""}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              ) : (
                <div className="rounded-xl border border-[#FDE68A] bg-[#FFFBEB]/60 p-3.5 flex flex-col gap-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#92400E]">
                    <span className="font-semibold inline-flex items-center gap-1.5">
                      <Building2 className="w-4 h-4" />
                      <span>
                        Nuevo proveedor detectado (podés crearlo ahora o se creará al aplicar)
                      </span>
                    </span>
                    <button
                      type="button"
                      disabled={creatingSupNow || !newSupName.trim()}
                      onClick={() => void handleCreateSupplierNow()}
                      className="min-h-[32px] px-3 rounded-lg bg-[#171412] text-white text-xs font-semibold hover:bg-[#2F2A27] disabled:opacity-45 whitespace-nowrap"
                    >
                      {creatingSupNow ? "Creando..." : "Crear y vincular ahora"}
                    </button>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
                    <label className="flex flex-col gap-1 sm:col-span-2">
                      <span className="text-[11px] font-medium text-[#6E655F]">
                        Razón social / Nombre *
                      </span>
                      <input
                        type="text"
                        value={newSupName}
                        onChange={(e) => setNewSupName(e.target.value)}
                        className="min-h-[36px] px-2.5 rounded-lg border border-[#E6DFD5] bg-white text-xs text-[#171412]"
                      />
                    </label>
                    <label className="flex flex-col gap-1">
                      <span className="text-[11px] font-medium text-[#6E655F]">CUIT</span>
                      <input
                        type="text"
                        value={newSupCuit}
                        onChange={(e) => setNewSupCuit(e.target.value)}
                        className="min-h-[36px] px-2.5 rounded-lg border border-[#E6DFD5] bg-white text-xs font-mono tabular-nums text-[#171412]"
                      />
                    </label>
                    <label className="flex flex-col gap-1">
                      <span className="text-[11px] font-medium text-[#6E655F]">Plazo habitual</span>
                      <select
                        value={newSupTerm}
                        onChange={(e) => setNewSupTerm(e.target.value as PaymentTermType)}
                        className="min-h-[36px] px-2.5 rounded-lg border border-[#E6DFD5] bg-white text-xs text-[#171412]"
                      >
                        {PAYMENT_TERM_OPTIONS.map((opt) => (
                          <option key={opt.id} value={opt.id}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="flex flex-col gap-1 sm:col-span-2">
                      <span className="text-[11px] font-medium text-[#6E655F]">Teléfono</span>
                      <input
                        type="text"
                        value={newSupPhone}
                        onChange={(e) => setNewSupPhone(e.target.value)}
                        className="min-h-[36px] px-2.5 rounded-lg border border-[#E6DFD5] bg-white text-xs text-[#171412]"
                      />
                    </label>
                    <label className="flex flex-col gap-1 sm:col-span-2">
                      <span className="text-[11px] font-medium text-[#6E655F]">Domicilio</span>
                      <input
                        type="text"
                        value={newSupAddress}
                        onChange={(e) => setNewSupAddress(e.target.value)}
                        className="min-h-[36px] px-2.5 rounded-lg border border-[#E6DFD5] bg-white text-xs text-[#171412]"
                      />
                    </label>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 pt-2 border-t border-[#F2EEE8]">
                <label className="flex flex-col gap-1">
                  <span className="text-xs font-medium text-[#6E655F]">Comprobante</span>
                  <select
                    value={receiptType}
                    onChange={(e) => setReceiptType(e.target.value as PurchaseReceiptType)}
                    className="min-h-[38px] px-2.5 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-xs text-[#171412]"
                  >
                    {PURCHASE_RECEIPT_TYPES.map((rt) => (
                      <option key={rt} value={rt}>
                        {rt}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="flex flex-col gap-1">
                  <span className="text-xs font-medium text-[#6E655F]">Número</span>
                  <input
                    type="text"
                    value={receiptNumber}
                    onChange={(e) => setReceiptNumber(e.target.value)}
                    placeholder="0001-00012345"
                    className="min-h-[38px] px-2.5 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-mono tabular-nums text-[#171412]"
                  />
                </label>

                <label className="flex flex-col gap-1">
                  <span className="text-xs font-medium text-[#6E655F]">Fecha emisión</span>
                  <input
                    type="date"
                    value={purchaseDate}
                    onChange={(e) => setPurchaseDate(e.target.value)}
                    className="min-h-[38px] px-2.5 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-mono tabular-nums text-[#171412]"
                  />
                </label>

                <label className="flex flex-col gap-1">
                  <span className="text-xs font-medium text-[#6E655F]">Condición</span>
                  <select
                    value={paymentTerm}
                    onChange={(e) => {
                      const next = e.target.value as PaymentTermType;
                      setPaymentTerm(next);
                      const d = resolveTermDays(next, customTermDays);
                      setCustomTermDays(d);
                      setDueDate(addDaysToIsoDate(purchaseDate, d));
                    }}
                    className="min-h-[38px] px-2.5 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-xs text-[#171412]"
                  >
                    {PAYMENT_TERM_OPTIONS.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.shortLabel}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="flex flex-col gap-1">
                  <span className="text-xs font-medium text-[#6E655F]">Vencimiento</span>
                  <input
                    type="date"
                    value={dueDate}
                    onChange={(e) => setDueDate(e.target.value)}
                    className="min-h-[38px] px-2.5 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-mono tabular-nums text-[#171412]"
                  />
                </label>
              </div>
            </div>

            {/* 2. Reconciled Product Lines */}
            <div className="bg-white border border-[#E6DFD5] rounded-2xl p-5 flex flex-col gap-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-[#171412]">
                    2. Conciliación de productos ({includedCount} activos ·{" "}
                    <span className="text-[#92400E]">{newArticlesCount} nuevos</span>)
                  </h3>
                  <p className="text-xs text-[#6E655F]">
                    Los artículos sin coincidencia en tu inventario se crean automáticamente al pulsar &ldquo;Aplicar al registro de compras&rdquo;.
                  </p>
                </div>
              </div>

              {lines.length === 0 ? (
                <div className="rounded-xl border border-dashed border-[#E6DFD5] bg-[#FAF8F5] p-6 text-center text-xs text-[#6E655F]">
                  No se detectaron renglones de mercadería. Podés reanalizar con otra foto más nítida o pasar a Registro de compras para cargar manualmente.
                </div>
              ) : (
                <div className="flex flex-col gap-3">
                  {lines.map((line) => {
                    const matchedWine = line.matchedWineId
                      ? wines.find((w) => w.id === line.matchedWineId) || null
                      : null;
                    const activeIdx = lines
                      .filter((l) => l.include)
                      .findIndex((l) => l.rowId === line.rowId);
                    const computed =
                      activeIdx >= 0 ? liveTotals.items[activeIdx] : undefined;

                    return (
                      <div
                        key={line.rowId}
                        className={`rounded-xl border p-3.5 flex flex-col gap-3 transition-colors ${
                          !line.include
                            ? "border-[#E6DFD5] bg-[#FAF8F5]/60 opacity-60"
                            : line.resolution === "create_new"
                              ? "border-[#FDE68A] bg-[#FFFBEB]/40"
                              : "border-[#E6DFD5] bg-[#FAF8F5]"
                        }`}
                      >
                        {/* Row header */}
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <input
                                type="checkbox"
                                checked={line.include}
                                onChange={(e) =>
                                  setLines((prev) =>
                                    prev.map((r) =>
                                      r.rowId === line.rowId
                                        ? { ...r, include: e.target.checked }
                                        : r
                                    )
                                  )
                                }
                                aria-label="Incluir renglón"
                                className="h-4 w-4 accent-[#7A1C2E] shrink-0"
                              />
                              <p className="text-xs font-semibold text-[#171412] truncate">
                                {line.rawDescription}
                              </p>
                            </div>

                            <div className="flex flex-wrap items-center gap-2 text-[11px] text-[#6E655F] mt-1 pl-6">
                              {line.resolution === "existing" && matchedWine ? (
                                <span className="text-[#1E6B43] font-medium">
                                  Vinculado: {matchedWine.nombre}
                                  {matchedWine.costo != null && (
                                    <span className="font-mono tabular-nums text-[#6E655F]">
                                      {" "}
                                      (Costo actual: {formatARS(matchedWine.costo)})
                                    </span>
                                  )}
                                </span>
                              ) : (
                                <span className="text-[#92400E] font-medium">
                                  Artículo nuevo · se crea automáticamente al aplicar
                                </span>
                              )}

                              {line.newCodigoBarra && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="font-mono tabular-nums">
                                    EAN {line.newCodigoBarra}
                                  </span>
                                </>
                              )}
                              {line.codigoProveedor && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="font-mono tabular-nums">
                                    SKU {line.codigoProveedor}
                                  </span>
                                </>
                              )}
                              {line.discountPercent != null && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="font-mono tabular-nums">
                                    Dto. {line.discountPercent}% aplicado
                                  </span>
                                </>
                              )}
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            <div className="inline-flex rounded-lg border border-[#E6DFD5] bg-white p-0.5 text-[11px] font-semibold">
                              <button
                                type="button"
                                onClick={() => {
                                  if (line.resolution === "existing" && line.matchedWineId) {
                                    setPickingRowId(
                                      pickingRowId === line.rowId ? null : line.rowId
                                    );
                                    setPickerSearch("");
                                    return;
                                  }
                                  setLines((prev) =>
                                    prev.map((r) =>
                                      r.rowId === line.rowId
                                        ? {
                                            ...r,
                                            resolution: "existing",
                                            matchedWineId:
                                              r.matchedWineId || wines[0]?.id || "",
                                          }
                                        : r
                                    )
                                  );
                                  setPickingRowId(line.rowId);
                                  setPickerSearch("");
                                }}
                                className={`px-2.5 py-1 rounded-md whitespace-nowrap ${
                                  line.resolution === "existing"
                                    ? "bg-[#171412] text-white"
                                    : "text-[#6E655F] hover:text-[#171412]"
                                }`}
                              >
                                {line.resolution === "existing" ? "Cambiar vínculo" : "Vincular existente"}
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setPickingRowId(null);
                                  setLines((prev) =>
                                    prev.map((r) =>
                                      r.rowId === line.rowId
                                        ? { ...r, resolution: "create_new" }
                                        : r
                                    )
                                  );
                                }}
                                className={`px-2.5 py-1 rounded-md whitespace-nowrap ${
                                  line.resolution === "create_new"
                                    ? "bg-[#7A1C2E] text-white"
                                    : "text-[#6E655F] hover:text-[#171412]"
                                }`}
                              >
                                Crear nuevo
                              </button>
                            </div>

                            <button
                              type="button"
                              aria-label="Eliminar renglón"
                              onClick={() =>
                                setLines((prev) =>
                                  prev.filter((r) => r.rowId !== line.rowId)
                                )
                              }
                              className="h-7 w-7 rounded-lg border border-[#FECACA] bg-white text-[#B91C1C] hover:bg-[#FEF2F2] flex items-center justify-center"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>

                        {/* Existing product inline picker */}
                        {pickingRowId === line.rowId && (
                          <div className="rounded-lg border border-[#E6DFD5] bg-white p-2.5 flex flex-col gap-2">
                            <div className="relative">
                              <Search className="w-3.5 h-3.5 text-[#6E655F] absolute left-2.5 top-1/2 -translate-y-1/2" />
                              <input
                                type="text"
                                value={pickerSearch}
                                onChange={(e) => setPickerSearch(e.target.value)}
                                placeholder="Buscá producto existente en inventario..."
                                className="w-full min-h-[34px] pl-8 pr-2.5 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-xs"
                              />
                            </div>
                            <div className="max-h-40 overflow-y-auto flex flex-col gap-1">
                              {pickerResults.map((w) => (
                                <button
                                  key={w.id}
                                  type="button"
                                  onClick={() => {
                                    setLines((prev) =>
                                      prev.map((r) =>
                                        r.rowId === line.rowId
                                          ? {
                                              ...r,
                                              resolution: "existing",
                                              matchedWineId: w.id,
                                              matchReason: "manual",
                                            }
                                          : r
                                      )
                                    );
                                    setPickingRowId(null);
                                  }}
                                  className="px-2.5 py-1.5 rounded-lg text-left text-xs hover:bg-[#FAF8F5] flex items-center justify-between gap-2"
                                >
                                  <span className="truncate font-medium text-[#171412]">
                                    {w.nombre}
                                    {w.bodega ? ` · ${w.bodega}` : ""}
                                  </span>
                                  <span className="font-mono tabular-nums text-[11px] text-[#6E655F] shrink-0">
                                    Stock: {w.cantidad}
                                  </span>
                                </button>
                              ))}
                            </div>
                          </div>
                        )}

                        {/* Editable new article fields when resolution === 'create_new' */}
                        {line.include && line.resolution === "create_new" && (
                          <div className="grid grid-cols-1 sm:grid-cols-5 gap-2 pt-2 border-t border-[#E6DFD5]/80">
                            <label className="flex flex-col gap-1 sm:col-span-2">
                              <span className="text-[10px] font-medium text-[#6E655F]">
                                Nombre del artículo *
                              </span>
                              <input
                                type="text"
                                value={line.newNombre}
                                onChange={(e) =>
                                  setLines((prev) =>
                                    prev.map((r) =>
                                      r.rowId === line.rowId
                                        ? { ...r, newNombre: e.target.value }
                                        : r
                                    )
                                  )
                                }
                                className="min-h-[32px] px-2 rounded-lg border border-[#E6DFD5] bg-white text-xs text-[#171412]"
                              />
                            </label>
                            <label className="flex flex-col gap-1">
                              <span className="text-[10px] font-medium text-[#6E655F]">
                                Bodega / Marca
                              </span>
                              <input
                                type="text"
                                value={line.newBodega}
                                onChange={(e) =>
                                  setLines((prev) =>
                                    prev.map((r) =>
                                      r.rowId === line.rowId
                                        ? { ...r, newBodega: e.target.value }
                                        : r
                                    )
                                  )
                                }
                                className="min-h-[32px] px-2 rounded-lg border border-[#E6DFD5] bg-white text-xs text-[#171412]"
                              />
                            </label>
                            <label className="flex flex-col gap-1">
                              <span className="text-[10px] font-medium text-[#6E655F]">
                                Categoría
                              </span>
                              <select
                                value={line.newTipo}
                                onChange={(e) =>
                                  setLines((prev) =>
                                    prev.map((r) =>
                                      r.rowId === line.rowId
                                        ? { ...r, newTipo: e.target.value }
                                        : r
                                    )
                                  )
                                }
                                className="min-h-[32px] px-2 rounded-lg border border-[#E6DFD5] bg-white text-xs text-[#171412]"
                              >
                                {availableCategories.map((cat) => (
                                  <option key={cat} value={cat}>
                                    {cat}
                                  </option>
                                ))}
                              </select>
                            </label>
                            <label className="flex flex-col gap-1">
                              <span className="text-[10px] font-medium text-[#6E655F]">
                                Volumen / EAN
                              </span>
                              <div className="grid grid-cols-2 gap-1">
                                <input
                                  type="text"
                                  value={line.newVolumen}
                                  onChange={(e) =>
                                    setLines((prev) =>
                                      prev.map((r) =>
                                        r.rowId === line.rowId
                                          ? { ...r, newVolumen: e.target.value }
                                          : r
                                      )
                                    )
                                  }
                                  placeholder="750 ml"
                                  className="min-h-[32px] px-1.5 rounded-lg border border-[#E6DFD5] bg-white text-[11px]"
                                />
                                <input
                                  type="text"
                                  value={line.newCodigoBarra}
                                  onChange={(e) =>
                                    setLines((prev) =>
                                      prev.map((r) =>
                                        r.rowId === line.rowId
                                          ? { ...r, newCodigoBarra: e.target.value }
                                          : r
                                      )
                                    )
                                  }
                                  placeholder="EAN"
                                  className="min-h-[32px] px-1.5 rounded-lg border border-[#E6DFD5] bg-white text-[11px] font-mono"
                                />
                              </div>
                            </label>
                          </div>
                        )}

                        {/* Quantity, Pack & Price Fields */}
                        {line.include && (
                          <div className="grid grid-cols-2 sm:grid-cols-6 gap-2 items-end">
                            <div className="flex flex-col gap-1">
                              <span className="text-[10px] font-medium text-[#6E655F]">
                                Carga por
                              </span>
                              <div className="grid grid-cols-2 p-0.5 rounded-lg bg-[#E6DFD5]/60">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setLines((prev) =>
                                      prev.map((r) =>
                                        r.rowId === line.rowId
                                          ? {
                                              ...r,
                                              entryMode: "unit",
                                              priceInputMode: "unit",
                                            }
                                          : r
                                      )
                                    )
                                  }
                                  className={`py-1 rounded text-[11px] font-semibold ${
                                    line.entryMode === "unit"
                                      ? "bg-white text-[#171412] shadow-xs"
                                      : "text-[#6E655F]"
                                  }`}
                                >
                                  Unid.
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setLines((prev) =>
                                      prev.map((r) =>
                                        r.rowId === line.rowId
                                          ? {
                                              ...r,
                                              entryMode: "box",
                                              unitsPerBox: Math.max(2, r.unitsPerBox || 6),
                                            }
                                          : r
                                      )
                                    )
                                  }
                                  className={`py-1 rounded text-[11px] font-semibold ${
                                    line.entryMode === "box"
                                      ? "bg-white text-[#171412] shadow-xs"
                                      : "text-[#6E655F]"
                                  }`}
                                >
                                  Caja
                                </button>
                              </div>
                            </div>

                            <label className="flex flex-col gap-1">
                              <span className="text-[10px] font-medium text-[#6E655F]">
                                {line.entryMode === "box" ? "Cajas" : "Unidades"}
                              </span>
                              <input
                                type="number"
                                min={1}
                                value={line.quantity}
                                onChange={(e) =>
                                  setLines((prev) =>
                                    prev.map((r) =>
                                      r.rowId === line.rowId
                                        ? {
                                            ...r,
                                            quantity: Math.max(
                                              1,
                                              Math.round(Number(e.target.value) || 1)
                                            ),
                                          }
                                        : r
                                    )
                                  )
                                }
                                className="min-h-[32px] px-2 rounded-lg border border-[#E6DFD5] bg-white font-mono tabular-nums text-right text-xs font-semibold"
                              />
                            </label>

                            {line.entryMode === "box" ? (
                              <label className="flex flex-col gap-1">
                                <span className="text-[10px] font-medium text-[#6E655F]">
                                  Unid. / Caja
                                </span>
                                <input
                                  type="number"
                                  min={1}
                                  value={line.unitsPerBox}
                                  onChange={(e) =>
                                    setLines((prev) =>
                                      prev.map((r) =>
                                        r.rowId === line.rowId
                                          ? {
                                              ...r,
                                              unitsPerBox: Math.max(
                                                1,
                                                Math.round(Number(e.target.value) || 1)
                                              ),
                                            }
                                          : r
                                      )
                                    )
                                  }
                                  className="min-h-[32px] px-2 rounded-lg border border-[#E6DFD5] bg-white font-mono tabular-nums text-right text-xs font-semibold"
                                />
                              </label>
                            ) : (
                              <div className="flex flex-col gap-1">
                                <span className="text-[10px] font-medium text-[#6E655F]">
                                  Total unid.
                                </span>
                                <div className="min-h-[32px] px-2 rounded-lg border border-[#E6DFD5]/70 bg-white/70 flex items-center justify-end font-mono tabular-nums text-xs text-[#6E655F]">
                                  {line.quantity}
                                </div>
                              </div>
                            )}

                            <div className="flex flex-col gap-1">
                              <span className="text-[10px] font-medium text-[#6E655F]">
                                Precio por
                              </span>
                              <div className="grid grid-cols-2 p-0.5 rounded-lg bg-[#E6DFD5]/60">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setLines((prev) =>
                                      prev.map((r) =>
                                        r.rowId === line.rowId
                                          ? { ...r, priceInputMode: "unit" }
                                          : r
                                      )
                                    )
                                  }
                                  className={`py-1 rounded text-[11px] font-semibold ${
                                    line.priceInputMode === "unit"
                                      ? "bg-white text-[#171412] shadow-xs"
                                      : "text-[#6E655F]"
                                  }`}
                                >
                                  Unid.
                                </button>
                                <button
                                  type="button"
                                  disabled={line.entryMode !== "box"}
                                  onClick={() =>
                                    setLines((prev) =>
                                      prev.map((r) =>
                                        r.rowId === line.rowId
                                          ? { ...r, priceInputMode: "box" }
                                          : r
                                      )
                                    )
                                  }
                                  className={`py-1 rounded text-[11px] font-semibold disabled:opacity-40 ${
                                    line.priceInputMode === "box"
                                      ? "bg-white text-[#171412] shadow-xs"
                                      : "text-[#6E655F]"
                                  }`}
                                >
                                  Caja
                                </button>
                              </div>
                            </div>

                            <div className="flex flex-col gap-1">
                              <span className="text-[10px] font-medium text-[#6E655F]">
                                Impuestos
                              </span>
                              <div className="grid grid-cols-2 p-0.5 rounded-lg bg-[#E6DFD5]/60">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setLines((prev) =>
                                      prev.map((r) =>
                                        r.rowId === line.rowId
                                          ? { ...r, priceIncludesTax: false }
                                          : r
                                      )
                                    )
                                  }
                                  className={`py-1 rounded text-[10px] font-semibold ${
                                    !line.priceIncludesTax
                                      ? "bg-white text-[#171412] shadow-xs"
                                      : "text-[#6E655F]"
                                  }`}
                                >
                                  Neto
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setLines((prev) =>
                                      prev.map((r) =>
                                        r.rowId === line.rowId
                                          ? { ...r, priceIncludesTax: true }
                                          : r
                                      )
                                    )
                                  }
                                  className={`py-1 rounded text-[10px] font-semibold ${
                                    line.priceIncludesTax
                                      ? "bg-white text-[#171412] shadow-xs"
                                      : "text-[#6E655F]"
                                  }`}
                                >
                                  C/ IVA
                                </button>
                              </div>
                            </div>

                            <label className="flex flex-col gap-1">
                              <span className="text-[10px] font-medium text-[#6E655F]">
                                Importe $
                              </span>
                              <input
                                type="number"
                                min={0}
                                step="any"
                                value={line.unitPrice || ""}
                                onChange={(e) =>
                                  setLines((prev) =>
                                    prev.map((r) =>
                                      r.rowId === line.rowId
                                        ? {
                                            ...r,
                                            unitPrice: Math.max(0, Number(e.target.value) || 0),
                                          }
                                        : r
                                    )
                                  )
                                }
                                className="min-h-[32px] px-2 rounded-lg border border-[#E6DFD5] bg-white font-mono tabular-nums text-right text-xs font-bold text-[#171412]"
                              />
                            </label>
                          </div>
                        )}

                        {line.include && computed && (
                          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono tabular-nums text-[#6E655F] pt-1 border-t border-[#E6DFD5]/60">
                            <span>
                              Ingreso: {computed.totalUnits} unid. · Costo unit. neto:{" "}
                              <strong className="text-[#7A1C2E]">
                                {formatARS(computed.netUnitCost)}
                              </strong>
                            </span>
                            <span>
                              Subtotal neto línea:{" "}
                              <strong className="text-[#171412]">
                                {formatARS(computed.netLineTotal)}
                              </strong>
                            </span>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* 3. Taxes & Fiscal Breakdown */}
            <div className="bg-white border border-[#E6DFD5] rounded-2xl p-5 flex flex-col gap-4">
              <div>
                <h3 className="text-sm font-semibold text-[#171412]">
                  3. Impuestos, percepciones y tasas detectadas
                </h3>
                <p className="text-xs text-[#6E655F]">
                  Revisá IVA, percepciones IIBB/IVA, impuestos internos o cargos adicionales extraídos del pie de la factura.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                {taxes.map((tax) => {
                  const computedTax = liveTotals.taxes.find((t) => t.id === tax.id);
                  return (
                    <div
                      key={tax.id}
                      className={`rounded-xl border p-3 flex flex-col gap-2 ${
                        tax.enabled
                          ? "border-[#7A1C2E] bg-[#7A1C2E]/5"
                          : "border-[#E6DFD5] bg-[#FAF8F5]"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <label className="inline-flex items-center gap-2 text-xs font-semibold text-[#171412] cursor-pointer min-w-0">
                          <input
                            type="checkbox"
                            checked={tax.enabled}
                            onChange={(e) =>
                              setTaxes((prev) =>
                                prev.map((t) =>
                                  t.id === tax.id
                                    ? { ...t, enabled: e.target.checked }
                                    : t
                                )
                              )
                            }
                            className="h-4 w-4 accent-[#7A1C2E] shrink-0"
                          />
                          <span className="truncate">{tax.label}</span>
                        </label>
                      </div>

                      {tax.enabled && (
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1">
                            <input
                              type="number"
                              min={0}
                              step="any"
                              value={tax.rateOrAmount}
                              onChange={(e) =>
                                setTaxes((prev) =>
                                  prev.map((t) =>
                                    t.id === tax.id
                                      ? {
                                          ...t,
                                          rateOrAmount: Math.max(
                                            0,
                                            Number(e.target.value) || 0
                                          ),
                                        }
                                      : t
                                  )
                                )
                              }
                              className="w-24 min-h-[30px] px-2 rounded-lg border border-[#E6DFD5] bg-white text-right font-mono tabular-nums text-xs font-semibold"
                            />
                            <button
                              type="button"
                              onClick={() =>
                                setTaxes((prev) =>
                                  prev.map((t) =>
                                    t.id === tax.id
                                      ? {
                                          ...t,
                                          kind: t.kind === "percent" ? "fixed" : "percent",
                                        }
                                      : t
                                  )
                                )
                              }
                              className="px-2 min-h-[30px] rounded-lg border border-[#E6DFD5] bg-white text-xs font-mono text-[#6E655F] hover:text-[#171412]"
                            >
                              {tax.kind === "percent" ? "%" : "$"}
                            </button>
                          </div>
                          <span className="text-xs font-mono tabular-nums font-bold text-[#7A1C2E]">
                            {formatARS(computedTax?.amount ?? 0)}
                          </span>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              <div className="rounded-xl border border-dashed border-[#E6DFD5] bg-[#FAF8F5] p-3 flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={customTaxLabel}
                  onChange={(e) => setCustomTaxLabel(e.target.value)}
                  placeholder="Agregar percepción o cargo faltante..."
                  className="flex-1 min-w-[180px] min-h-[34px] px-3 rounded-lg border border-[#E6DFD5] bg-white text-xs"
                />
                <select
                  value={customTaxKind}
                  onChange={(e) =>
                    setCustomTaxKind(e.target.value as "percent" | "fixed")
                  }
                  className="min-h-[34px] px-2.5 rounded-lg border border-[#E6DFD5] bg-white text-xs"
                >
                  <option value="fixed">$ Importe fijo</option>
                  <option value="percent">% Porcentaje</option>
                </select>
                <input
                  type="number"
                  min={0}
                  step="any"
                  value={customTaxValue}
                  onChange={(e) => setCustomTaxValue(e.target.value)}
                  placeholder="Valor"
                  className="w-28 min-h-[34px] px-2.5 rounded-lg border border-[#E6DFD5] bg-white text-right font-mono tabular-nums text-xs"
                />
                <button
                  type="button"
                  disabled={!customTaxLabel.trim()}
                  onClick={handleAddCustomTax}
                  className="min-h-[34px] px-3 rounded-lg bg-[#171412] text-white text-xs font-semibold disabled:opacity-40 whitespace-nowrap"
                >
                  + Agregar
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
