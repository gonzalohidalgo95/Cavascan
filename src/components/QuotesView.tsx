import { useCallback, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowRightCircle,
  Calendar,
  Camera,
  CheckCircle2,
  Copy,
  Download,
  FileText,
  MessageCircle,
  Minus,
  Pencil,
  Plus,
  Printer,
  Receipt,
  ScanBarcode,
  Search,
  Sparkles,
  Trash2,
  UserCheck,
  UserPlus,
  Users,
  Wine,
  X,
} from "lucide-react";
import type { Customer } from "../types/erp";
import type { PromotionRule } from "../types/promotions";
import {
  formatQuoteNumber,
  getEffectiveQuoteStatus,
  getTodayQuoteIsoDate,
  addDaysToIsoDate,
  type QuoteCustomerType,
  type QuoteItem,
  type QuoteRecord,
  type QuoteStatus,
} from "../types/quotes";
import {
  computePosItemLineTotals,
  getAvailableArticleCategories,
  getWineVariantImage,
  type PosItemDiscountType,
  type PosTicketTemplate,
  type WineCategory,
  type WineItem,
  type WineVariant,
} from "../types/wine";
import { findWineByBarcode } from "../lib/barcodeUtils";
import {
  getComboStockAvailability,
  isPromotionActiveNow,
  type PromoStockEntry,
} from "../lib/promotionsEngine";
import {
  buildQuoteWhatsAppUrl,
  downloadQuoteA4Pdf,
  formatIsoDateAr,
} from "../lib/quoteExport";
import { formatARS, getDisplayImage, matchesWineSearch } from "../lib/storage";
import BarcodeCameraModal from "./BarcodeCameraModal";
import ThermalReceiptPreview from "./ThermalReceiptPreview";

interface QuotesViewProps {
  quotes: QuoteRecord[];
  wines: WineItem[];
  customers: Customer[];
  promotions: PromotionRule[];
  ticketTemplate: PosTicketTemplate;
  canDelete?: boolean;
  operatorName?: string;
  onSaveQuote: (
    quote: Omit<QuoteRecord, "createdAt" | "updatedAt"> & {
      createdAt?: string;
      updatedAt?: string;
    },
    options?: { isNew?: boolean }
  ) => Promise<QuoteRecord>;
  onDeleteQuote: (quoteId: string) => Promise<void>;
  onSendToPos: (quote: QuoteRecord) => Promise<void>;
  onPrintA4: (quote: QuoteRecord) => void;
  onPrintThermal80mm: (quote: QuoteRecord) => Promise<void>;
  onSaveCustomer?: (
    customer: Omit<Customer, "createdAt" | "updatedAt"> & {
      createdAt?: string;
      updatedAt?: string;
    }
  ) => Promise<Customer>;
}

interface DraftQuoteLine extends QuoteItem {
  key: string;
  manualPriceEdited?: boolean;
}

const STATUS_BADGE_MAP: Record<
  QuoteStatus,
  { label: string; badgeClass: string }
> = {
  draft: {
    label: "Borrador",
    badgeClass: "bg-[#F3EFE9] text-[#5C534C] border-[#DFD6CA]",
  },
  pending: {
    label: "Pendiente",
    badgeClass: "bg-amber-50 text-amber-800 border-amber-200",
  },
  confirmed: {
    label: "Confirmado",
    badgeClass: "bg-sky-50 text-sky-800 border-sky-200",
  },
  invoiced: {
    label: "Facturado",
    badgeClass: "bg-emerald-50 text-emerald-800 border-emerald-200",
  },
  expired: {
    label: "Vencido",
    badgeClass: "bg-orange-50 text-orange-800 border-orange-200",
  },
  cancelled: {
    label: "Anulado",
    badgeClass: "bg-red-50 text-red-700 border-red-200",
  },
};

function getEffectiveWineQuotePrice(
  wine: WineItem,
  variant: WineVariant | undefined,
  tier: "retail" | "wholesale"
): number {
  const raw =
    tier === "wholesale"
      ? wine.precioMayorista ?? variant?.precio ?? wine.precio ?? 0
      : variant?.precio ?? wine.precio ?? 0;
  return Number.isFinite(raw) && raw >= 0 ? raw : 0;
}

export default function QuotesView({
  quotes,
  wines,
  customers,
  promotions,
  ticketTemplate,
  canDelete = true,
  operatorName = "",
  onSaveQuote,
  onDeleteQuote,
  onSendToPos,
  onPrintA4,
  onPrintThermal80mm,
  onSaveCustomer,
}: QuotesViewProps) {
  const todayIso = getTodayQuoteIsoDate();

  // View mode: list vs editor
  const [mode, setMode] = useState<"list" | "editor">("list");

  // List filters
  const [listSearch, setListSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | QuoteStatus>("all");
  const [recipientFilter, setRecipientFilter] = useState<
    "all" | QuoteCustomerType
  >("all");

  // Feedback banner
  const [notice, setNotice] = useState<{
    type: "ok" | "warn" | "err";
    text: string;
  } | null>(null);

  // Confirm delete / cancel modal
  const [confirmAction, setConfirmAction] = useState<{
    kind: "delete" | "cancel";
    quote: QuoteRecord;
  } | null>(null);

  // Preview 80mm thermal modal
  const [thermalPreviewQuote, setThermalPreviewQuote] =
    useState<QuoteRecord | null>(null);

  // Editor state
  const [editingQuoteId, setEditingQuoteId] = useState<string | null>(null);
  const [editingQuoteNumber, setEditingQuoteNumber] = useState<number | null>(
    null
  );
  const [editingOriginalStatus, setEditingOriginalStatus] =
    useState<QuoteStatus>("pending");
  const [editingCreatedAt, setEditingCreatedAt] = useState<string | undefined>(
    undefined
  );
  const [customerType, setCustomerType] =
    useState<QuoteCustomerType>("final_consumer");
  const [customerId, setCustomerId] = useState("");
  const [customerName, setCustomerName] = useState("Consumidor Final");
  const [customerTaxId, setCustomerTaxId] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [customerEmail, setCustomerEmail] = useState("");
  const [customerAddress, setCustomerAddress] = useState("");
  const [customerPickerSearch, setCustomerPickerSearch] = useState("");
  const [priceTier, setPriceTier] = useState<"retail" | "wholesale">("retail");
  const [issueDate, setIssueDate] = useState(todayIso);
  const [validUntil, setValidUntil] = useState(addDaysToIsoDate(todayIso, 15));
  const [lines, setLines] = useState<DraftQuoteLine[]>([]);
  const [adjMode, setAdjMode] = useState<"none" | "discount" | "surcharge">(
    "none"
  );
  const [adjUnit, setAdjUnit] = useState<"percent" | "amount">("percent");
  const [adjValue, setAdjValue] = useState("");
  const [adjLabel, setAdjLabel] = useState("");
  const [customerNotes, setCustomerNotes] = useState("");
  const [internalNotes, setInternalNotes] = useState("");
  const [savingQuote, setSavingQuote] = useState(false);

  // Catalog picker state in editor
  const [catalogSearch, setCatalogSearch] = useState("");
  const [catalogCategory, setCatalogCategory] = useState<
    "Todos" | "Combos" | WineCategory
  >("Todos");
  const [variantPickerWine, setVariantPickerWine] = useState<WineItem | null>(
    null
  );
  const [showCameraScanner, setShowCameraScanner] = useState(false);

  // Custom item quick form
  const [showCustomItemForm, setShowCustomItemForm] = useState(false);
  const [customItemName, setCustomItemName] = useState("");
  const [customItemPrice, setCustomItemPrice] = useState("");
  const [customItemQty, setCustomItemQty] = useState("1");

  // Quick new customer modal inside editor
  const [showNewCustomerModal, setShowNewCustomerModal] = useState(false);
  const [newCustName, setNewCustName] = useState("");
  const [newCustTaxId, setNewCustTaxId] = useState("");
  const [newCustPhone, setNewCustPhone] = useState("");
  const [newCustEmail, setNewCustEmail] = useState("");
  const [newCustAddress, setNewCustAddress] = useState("");
  const [savingNewCustomer, setSavingNewCustomer] = useState(false);

  const catalogSearchRef = useRef<HTMLInputElement | null>(null);

  const showTimedNotice = useCallback(
    (type: "ok" | "warn" | "err", text: string) => {
      setNotice({ type, text });
    },
    []
  );

  const winesById = useMemo(
    () => new Map(wines.map((w) => [w.id, w])),
    [wines]
  );

  const activePosCombos = useMemo(
    () =>
      promotions.filter(
        (p) => p.type === "combo" && isPromotionActiveNow(p, "pos")
      ),
    [promotions]
  );

  const stockMap = useMemo(() => {
    const map = new Map<string, PromoStockEntry>();
    for (const w of wines) {
      map.set(w.id, {
        nombre: w.nombre,
        stock: w.cantidad,
        outOfStock: w.outOfStock,
        variants: w.variants,
      });
    }
    return map;
  }, [wines]);

  const availableCategories = useMemo(
    () => getAvailableArticleCategories(wines),
    [wines]
  );

  const filteredCustomers = useMemo(() => {
    const q = customerPickerSearch.trim().toLowerCase();
    if (!q) return customers;
    return customers.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.taxId.toLowerCase().includes(q) ||
        c.phone.toLowerCase().includes(q)
    );
  }, [customerPickerSearch, customers]);

  const filteredWines = useMemo(() => {
    if (catalogCategory === "Combos") return [];
    return wines.filter((w) => {
      if (catalogCategory !== "Todos" && w.tipo !== catalogCategory) {
        return false;
      }
      if (!catalogSearch.trim()) return true;
      return matchesWineSearch(w, catalogSearch);
    });
  }, [catalogCategory, catalogSearch, wines]);

  const filteredCombos = useMemo(() => {
    if (catalogCategory !== "Todos" && catalogCategory !== "Combos") return [];
    const q = catalogSearch.trim().toLowerCase();
    if (!q) return activePosCombos;
    return activePosCombos.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.description.toLowerCase().includes(q) ||
        c.comboBarcode.toLowerCase().includes(q)
    );
  }, [activePosCombos, catalogCategory, catalogSearch]);

  // Quote KPI summary
  const summaryStats = useMemo(() => {
    let pendingCount = 0;
    let confirmedCount = 0;
    let invoicedCount = 0;
    let openAmount = 0;
    for (const q of quotes) {
      const eff = getEffectiveQuoteStatus(q, todayIso);
      if (eff === "pending" || eff === "draft") {
        pendingCount += 1;
        openAmount += q.total;
      } else if (eff === "confirmed") {
        confirmedCount += 1;
        openAmount += q.total;
      } else if (eff === "invoiced") {
        invoicedCount += 1;
      }
    }
    return { pendingCount, confirmedCount, invoicedCount, openAmount };
  }, [quotes, todayIso]);

  const filteredQuotes = useMemo(() => {
    const qStr = listSearch.trim().toLowerCase();
    return quotes.filter((q) => {
      const eff = getEffectiveQuoteStatus(q, todayIso);
      if (statusFilter !== "all" && eff !== statusFilter) return false;
      if (recipientFilter !== "all" && q.customerType !== recipientFilter) {
        return false;
      }
      if (!qStr) return true;
      const numLabel = formatQuoteNumber(q.quoteNumber).toLowerCase();
      if (numLabel.includes(qStr)) return true;
      if (q.customerName.toLowerCase().includes(qStr)) return true;
      if ((q.customerTaxId || "").toLowerCase().includes(qStr)) return true;
      return q.items.some((it) => it.nombre.toLowerCase().includes(qStr));
    });
  }, [listSearch, quotes, recipientFilter, statusFilter, todayIso]);

  // Totals in editor
  const subtotal = useMemo(
    () =>
      Math.round(
        lines.reduce((acc, l) => acc + (Number(l.lineTotal) || 0), 0) * 100
      ) / 100,
    [lines]
  );

  const adjustmentAmount = useMemo(() => {
    if (adjMode === "none" || subtotal <= 0) return 0;
    const raw = Math.max(0, Number(adjValue) || 0);
    if (raw <= 0) return 0;
    const mag =
      adjUnit === "percent"
        ? Math.round(subtotal * (Math.min(100, raw) / 100) * 100) / 100
        : Math.round(raw * 100) / 100;
    return adjMode === "discount" ? -Math.min(subtotal, mag) : mag;
  }, [adjMode, adjUnit, adjValue, subtotal]);

  const total = useMemo(
    () => Math.max(0, Math.round((subtotal + adjustmentAmount) * 100) / 100),
    [adjustmentAmount, subtotal]
  );

  const isEditingReadOnly =
    editingQuoteId !== null &&
    (editingOriginalStatus === "invoiced" ||
      editingOriginalStatus === "cancelled");

  const startNewQuote = useCallback(() => {
    const today = getTodayQuoteIsoDate();
    setEditingQuoteId(null);
    setEditingQuoteNumber(null);
    setEditingOriginalStatus("pending");
    setEditingCreatedAt(undefined);
    setCustomerType("final_consumer");
    setCustomerId("");
    setCustomerName("Consumidor Final");
    setCustomerTaxId("");
    setCustomerPhone("");
    setCustomerEmail("");
    setCustomerAddress("");
    setCustomerPickerSearch("");
    setPriceTier("retail");
    setIssueDate(today);
    setValidUntil(addDaysToIsoDate(today, 15));
    setLines([]);
    setAdjMode("none");
    setAdjUnit("percent");
    setAdjValue("");
    setAdjLabel("");
    setCustomerNotes("");
    setInternalNotes("");
    setCatalogSearch("");
    setCatalogCategory("Todos");
    setNotice(null);
    setMode("editor");
  }, []);

  const loadQuoteIntoEditor = useCallback(
    (quote: QuoteRecord, duplicateAsNew = false) => {
      const today = getTodayQuoteIsoDate();
      if (duplicateAsNew) {
        setEditingQuoteId(null);
        setEditingQuoteNumber(null);
        setEditingOriginalStatus("pending");
        setEditingCreatedAt(undefined);
        setIssueDate(today);
        setValidUntil(addDaysToIsoDate(today, 15));
      } else {
        setEditingQuoteId(quote.id);
        setEditingQuoteNumber(quote.quoteNumber);
        setEditingOriginalStatus(quote.status);
        setEditingCreatedAt(quote.createdAt);
        setIssueDate(quote.issueDate);
        setValidUntil(quote.validUntil);
      }

      setCustomerType(quote.customerType);
      setCustomerId(quote.customerId || "");
      setCustomerName(quote.customerName || "Consumidor Final");
      setCustomerTaxId(quote.customerTaxId || "");
      setCustomerPhone(quote.customerPhone || "");
      setCustomerEmail(quote.customerEmail || "");
      setCustomerAddress(quote.customerAddress || "");
      setCustomerPickerSearch("");
      setPriceTier(quote.priceTier);
      setLines(
        quote.items.map((item, idx) => ({
          ...item,
          key: `${item.wineId}_${item.variantId}_${idx}_${Date.now()}`,
        }))
      );
      if (quote.adjustmentAmount < 0) {
        setAdjMode("discount");
        setAdjUnit("amount");
        setAdjValue(String(Math.abs(quote.adjustmentAmount)));
        setAdjLabel(quote.adjustmentLabel || "");
      } else if (quote.adjustmentAmount > 0) {
        setAdjMode("surcharge");
        setAdjUnit("amount");
        setAdjValue(String(quote.adjustmentAmount));
        setAdjLabel(quote.adjustmentLabel || "");
      } else {
        setAdjMode("none");
        setAdjUnit("percent");
        setAdjValue("");
        setAdjLabel("");
      }
      setCustomerNotes(quote.customerNotes || "");
      setInternalNotes(quote.notes || "");
      setNotice(null);
      setMode("editor");
    },
    []
  );

  const handleSelectCustomer = (cid: string) => {
    setCustomerId(cid);
    const found = customers.find((c) => c.id === cid);
    if (!found) return;
    setCustomerType("registered_customer");
    setCustomerName(found.name);
    setCustomerTaxId(found.taxId || "");
    setCustomerPhone(found.phone || "");
    setCustomerEmail(found.email || "");
    setCustomerAddress(found.address || "");
  };

  const handleTogglePriceTier = (nextTier: "retail" | "wholesale") => {
    if (nextTier === priceTier) return;
    setPriceTier(nextTier);
    setLines((prev) =>
      prev.map((line) => {
        if (line.isCustomItem || line.manualPriceEdited || line.comboComponents?.length) {
          return line;
        }
        const wine = winesById.get(line.wineId);
        if (!wine) return line;
        const variant = line.variantId
          ? wine.variants?.find((v) => v.id === line.variantId)
          : undefined;
        const nextPrice = getEffectiveWineQuotePrice(wine, variant, nextTier);
        const computed = computePosItemLineTotals(
          line.qty,
          nextPrice,
          line.discountType,
          line.discountValue
        );
        return {
          ...line,
          unitPrice: nextPrice,
          discountAmount: computed.discountAmount,
          lineTotal: computed.netTotal,
        };
      })
    );
  };

  const addWineToQuote = useCallback(
    (wine: WineItem, variant?: WineVariant) => {
      if (isEditingReadOnly) return;
      const targetVariant =
        variant ||
        (wine.variants && wine.variants.length === 1
          ? wine.variants[0]
          : undefined);
      if (!targetVariant && wine.variants && wine.variants.length > 1) {
        setVariantPickerWine(wine);
        return;
      }

      const unitPrice = getEffectiveWineQuotePrice(
        wine,
        targetVariant,
        priceTier
      );
      const variantId = targetVariant?.id || "";
      const variantLabel = targetVariant?.label || "";
      const key = `${wine.id}::${variantId}`;

      setLines((prev) => {
        const existingIdx = prev.findIndex((l) => l.key === key);
        if (existingIdx >= 0) {
          return prev.map((l, idx) => {
            if (idx !== existingIdx) return l;
            const nextQty = Math.min(10_000, l.qty + 1);
            const computed = computePosItemLineTotals(
              nextQty,
              l.unitPrice,
              l.discountType,
              l.discountValue
            );
            return {
              ...l,
              qty: nextQty,
              discountAmount: computed.discountAmount,
              lineTotal: computed.netTotal,
            };
          });
        }
        const computed = computePosItemLineTotals(1, unitPrice);
        return [
          ...prev,
          {
            key,
            wineId: wine.id,
            variantId,
            nombre: wine.nombre,
            variantLabel,
            codigoBarra: targetVariant?.codigoBarra || wine.codigoBarra || "",
            qty: 1,
            unitPrice,
            lineTotal: computed.netTotal,
          },
        ];
      });
    },
    [isEditingReadOnly, priceTier]
  );

  const addComboToQuote = useCallback(
    (promo: PromotionRule) => {
      if (isEditingReadOnly) return;
      const key = `combo::${promo.id}`;
      const unitPrice = Math.max(0, promo.comboPrice || 0);
      setLines((prev) => {
        const idx = prev.findIndex((l) => l.key === key);
        if (idx >= 0) {
          return prev.map((l, i) => {
            if (i !== idx) return l;
            const nextQty = Math.min(10_000, l.qty + 1);
            const computed = computePosItemLineTotals(
              nextQty,
              l.unitPrice,
              l.discountType,
              l.discountValue
            );
            return {
              ...l,
              qty: nextQty,
              discountAmount: computed.discountAmount,
              lineTotal: computed.netTotal,
            };
          });
        }
        return [
          ...prev,
          {
            key,
            wineId: promo.id,
            variantId: "",
            nombre: promo.name,
            variantLabel: "Combo",
            codigoBarra: promo.comboBarcode || "",
            qty: 1,
            unitPrice,
            lineTotal: unitPrice,
            promoId: promo.id,
            promoName: promo.name,
            promoType: "combo",
            comboComponents: promo.comboComponents.map((c) => ({
              wineId: c.wineId,
              variantId: c.variantId || "",
              nombre: c.nombre,
              variantLabel: c.variantLabel || "",
              qty: Math.max(1, Math.round(c.qty || 1)),
            })),
          },
        ];
      });
    },
    [isEditingReadOnly]
  );

  const handleBarcodeLookup = useCallback(
    (rawCode: string): boolean => {
      const code = rawCode.trim();
      if (!code) return false;
      const matchCombo = activePosCombos.find(
        (p) => p.comboBarcode && p.comboBarcode.trim() === code
      );
      if (matchCombo) {
        addComboToQuote(matchCombo);
        setCatalogSearch("");
        return true;
      }
      const wineHit = findWineByBarcode(wines, code);
      if (wineHit) {
        addWineToQuote(wineHit.wine, wineHit.variant);
        setCatalogSearch("");
        return true;
      }
      return false;
    },
    [activePosCombos, addComboToQuote, addWineToQuote, wines]
  );

  const handleAddCustomItem = () => {
    if (isEditingReadOnly) return;
    const nombre = customItemName.trim();
    const price = Math.max(0, Number(customItemPrice) || 0);
    const qty = Math.max(1, Math.round(Number(customItemQty) || 1));
    if (!nombre) return;
    const key = `custom_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const computed = computePosItemLineTotals(qty, price);
    setLines((prev) => [
      ...prev,
      {
        key,
        wineId: key,
        variantId: "",
        nombre,
        variantLabel: "Ítem libre",
        codigoBarra: "",
        qty,
        unitPrice: price,
        lineTotal: computed.netTotal,
        isCustomItem: true,
        manualPriceEdited: true,
      },
    ]);
    setCustomItemName("");
    setCustomItemPrice("");
    setCustomItemQty("1");
    setShowCustomItemForm(false);
  };

  const updateLine = (
    key: string,
    patch: Partial<{
      qty: number;
      unitPrice: number;
      discountType: PosItemDiscountType | undefined;
      discountValue: number | undefined;
      manualPriceEdited: boolean;
    }>
  ) => {
    if (isEditingReadOnly) return;
    setLines((prev) =>
      prev.map((l) => {
        if (l.key !== key) return l;
        const nextQty = Math.min(
          10_000,
          Math.max(1, Math.round(patch.qty ?? l.qty))
        );
        const nextPrice = Math.max(0, patch.unitPrice ?? l.unitPrice);
        const nextDtoType =
          "discountType" in patch ? patch.discountType : l.discountType;
        const nextDtoVal =
          "discountValue" in patch ? patch.discountValue : l.discountValue;
        const computed = computePosItemLineTotals(
          nextQty,
          nextPrice,
          nextDtoType,
          nextDtoVal
        );
        return {
          ...l,
          qty: nextQty,
          unitPrice: nextPrice,
          discountType: nextDtoType,
          discountValue: nextDtoVal,
          discountAmount: computed.discountAmount,
          lineTotal: computed.netTotal,
          manualPriceEdited: patch.manualPriceEdited ?? l.manualPriceEdited,
        };
      })
    );
  };

  const removeLine = (key: string) => {
    if (isEditingReadOnly) return;
    setLines((prev) => prev.filter((l) => l.key !== key));
  };

  const handleSaveNewCustomerSubmit = async () => {
    if (!onSaveCustomer) return;
    const cleanName = newCustName.trim();
    if (!cleanName) return;
    setSavingNewCustomer(true);
    try {
      const saved = await onSaveCustomer({
        id: `cli_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        name: cleanName,
        taxId: newCustTaxId.trim(),
        phone: newCustPhone.trim(),
        email: newCustEmail.trim(),
        address: newCustAddress.trim(),
        creditLimit: 0,
        notes: "",
      });
      setCustomerType("registered_customer");
      setCustomerId(saved.id);
      setCustomerName(saved.name);
      setCustomerTaxId(saved.taxId);
      setCustomerPhone(saved.phone);
      setCustomerEmail(saved.email);
      setCustomerAddress(saved.address);
      setShowNewCustomerModal(false);
      setNewCustName("");
      setNewCustTaxId("");
      setNewCustPhone("");
      setNewCustEmail("");
      setNewCustAddress("");
      showTimedNotice("ok", `Cliente "${saved.name}" creado y seleccionado.`);
    } catch (err) {
      showTimedNotice(
        "err",
        err instanceof Error ? err.message : "No se pudo guardar el cliente."
      );
    } finally {
      setSavingNewCustomer(false);
    }
  };

  const buildPayloadFromEditor = (targetStatus: QuoteStatus) => {
    const cleanItems: QuoteItem[] = lines.map(
      ({ key: _key, manualPriceEdited: _mpe, ...rest }) => rest
    );
    const nextNumber =
      editingQuoteNumber ?? Math.max(1, ticketTemplate.nextQuoteNumber || 1);
    const quoteId =
      editingQuoteId ??
      `quo_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const safeName =
      customerName.trim() ||
      (customerType === "final_consumer" ? "Consumidor Final" : "Cliente");
    const adjLabelResolved =
      adjustmentAmount === 0
        ? ""
        : adjLabel.trim() ||
          (adjustmentAmount < 0 ? "Descuento general" : "Recargo");

    return {
      isNew: editingQuoteId === null,
      record: {
        id: quoteId,
        quoteNumber: nextNumber,
        status: targetStatus,
        customerType,
        customerId: customerType === "registered_customer" ? customerId : "",
        customerName: safeName,
        customerTaxId: customerTaxId.trim(),
        customerPhone: customerPhone.trim(),
        customerEmail: customerEmail.trim(),
        customerAddress: customerAddress.trim(),
        priceTier,
        issueDate,
        validUntil,
        items: cleanItems,
        subtotal,
        adjustmentAmount,
        adjustmentLabel: adjLabelResolved,
        total,
        notes: internalNotes.trim(),
        customerNotes: customerNotes.trim(),
        confirmedAt:
          targetStatus === "confirmed" ? new Date().toISOString() : "",
        createdByName: operatorName.trim(),
        ...(editingCreatedAt ? { createdAt: editingCreatedAt } : {}),
      },
    };
  };

  const handlePersistQuote = async (
    targetStatus: QuoteStatus,
    sendToPosAfter = false
  ) => {
    if (lines.length === 0) {
      showTimedNotice(
        "warn",
        "Agregá al menos un artículo para guardar el presupuesto."
      );
      return;
    }
    if (customerType === "registered_customer" && !customerName.trim()) {
      showTimedNotice("warn", "Seleccioná o ingresá un cliente.");
      return;
    }
    setSavingQuote(true);
    try {
      const { isNew, record } = buildPayloadFromEditor(targetStatus);
      const saved = await onSaveQuote(record, { isNew });
      setEditingQuoteId(saved.id);
      setEditingQuoteNumber(saved.quoteNumber);
      setEditingOriginalStatus(saved.status);
      setEditingCreatedAt(saved.createdAt);

      if (sendToPosAfter) {
        await onSendToPos(saved);
        return;
      }
      showTimedNotice(
        "ok",
        `Presupuesto ${formatQuoteNumber(saved.quoteNumber)} guardado (${STATUS_BADGE_MAP[saved.status].label}). El stock no se descontará hasta facturar en Caja POS.`
      );
    } catch (err) {
      showTimedNotice(
        "err",
        err instanceof Error ? err.message : "Error al guardar presupuesto."
      );
    } finally {
      setSavingQuote(false);
    }
  };

  const handleConfirmStatusChange = async (quote: QuoteRecord) => {
    try {
      const saved = await onSaveQuote(
        {
          ...quote,
          status: "confirmed",
          confirmedAt: new Date().toISOString(),
        },
        { isNew: false }
      );
      showTimedNotice(
        "ok",
        `Presupuesto ${formatQuoteNumber(saved.quoteNumber)} confirmado. Ya podés pasarlo a Caja POS.`
      );
    } catch (err) {
      showTimedNotice(
        "err",
        err instanceof Error ? err.message : "No se pudo confirmar."
      );
    }
  };

  const handleExecuteConfirmModal = async () => {
    if (!confirmAction) return;
    const { kind, quote } = confirmAction;
    setConfirmAction(null);
    try {
      if (kind === "cancel") {
        await onSaveQuote(
          { ...quote, status: "cancelled" },
          { isNew: false }
        );
        showTimedNotice(
          "ok",
          `Presupuesto ${formatQuoteNumber(quote.quoteNumber)} anulado.`
        );
      } else {
        await onDeleteQuote(quote.id);
        showTimedNotice(
          "ok",
          `Presupuesto ${formatQuoteNumber(quote.quoteNumber)} eliminado.`
        );
      }
    } catch (err) {
      showTimedNotice(
        "err",
        err instanceof Error ? err.message : "No se pudo completar la acción."
      );
    }
  };

  const currentEditorSnapshotQuote: QuoteRecord | null = useMemo(() => {
    if (lines.length === 0) return null;
    return {
      ...buildPayloadFromEditor(editingOriginalStatus).record,
      createdAt: editingCreatedAt || new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
  }, [
    adjLabel,
    adjMode,
    adjUnit,
    adjValue,
    customerAddress,
    customerEmail,
    customerId,
    customerName,
    customerNotes,
    customerPhone,
    customerTaxId,
    customerType,
    editingCreatedAt,
    editingOriginalStatus,
    editingQuoteId,
    editingQuoteNumber,
    internalNotes,
    issueDate,
    lines,
    operatorName,
    priceTier,
    subtotal,
    total,
    validUntil,
  ]);

  return (
    <div className="flex flex-col gap-4">
      {/* Header strip */}
      <div className="bg-white border border-[#E6DFD5] rounded-2xl px-4 py-3.5 flex flex-wrap items-center justify-between gap-3 shadow-2xs">
        <div className="min-w-0">
          <div className="flex items-center gap-2.5 flex-wrap">
            <h1 className="font-serif text-2xl font-semibold text-[#171412] tracking-tight">
              Presupuestos
            </h1>
            <span className="text-[11px] font-medium px-2.5 py-0.5 rounded-full bg-[#FAF8F5] border border-[#E6DFD5] text-[#665C55]">
              Sin descuento de stock hasta facturar en Caja POS
            </span>
          </div>
          <p className="text-xs text-[#6E655F] mt-0.5">
            Armá cotizaciones para Consumidor Final o Clientes Registrados, entregalas en PDF / A4 / 80mm y pasalas directo a Caja POS al confirmar.
          </p>
        </div>

        <div className="flex items-center gap-2">
          {mode === "editor" ? (
            <button
              type="button"
              onClick={() => setMode("list")}
              className="min-h-[38px] px-3.5 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] hover:bg-[#EFEBE4] text-xs font-semibold text-[#171412] transition-colors"
            >
              Volver al listado
            </button>
          ) : (
            <button
              type="button"
              onClick={startNewQuote}
              className="min-h-[40px] px-4 rounded-xl bg-[#7A1C2E] hover:bg-[#9E2A3F] text-white text-xs font-semibold inline-flex items-center gap-2 shadow-xs transition-colors"
            >
              <Plus className="w-4 h-4" />
              <span>Nuevo Presupuesto</span>
            </button>
          )}
        </div>
      </div>

      {/* Feedback notice */}
      {notice && (
        <div
          className={`px-4 py-2.5 rounded-xl border text-xs font-medium flex items-center justify-between gap-3 ${
            notice.type === "ok"
              ? "bg-emerald-50 border-emerald-200 text-emerald-900"
              : notice.type === "warn"
                ? "bg-amber-50 border-amber-200 text-amber-900"
                : "bg-red-50 border-red-200 text-red-900"
          }`}
        >
          <span>{notice.text}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="p-1 rounded hover:bg-black/5"
            aria-label="Cerrar aviso"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {mode === "list" ? (
        <>
          {/* Compact KPI summary strip (max 3 metrics + amount) */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="bg-white border border-[#E6DFD5] rounded-2xl p-3.5">
              <p className="text-[11px] font-medium text-[#6E655F] uppercase tracking-wider">
                Pendientes / Borradores
              </p>
              <p className="text-2xl font-bold text-[#171412] tabular-nums mt-1">
                {summaryStats.pendingCount}
              </p>
            </div>
            <div className="bg-white border border-[#E6DFD5] rounded-2xl p-3.5">
              <p className="text-[11px] font-medium text-[#6E655F] uppercase tracking-wider">
                Confirmados p/ Caja
              </p>
              <p className="text-2xl font-bold text-[#0369A1] tabular-nums mt-1">
                {summaryStats.confirmedCount}
              </p>
            </div>
            <div className="bg-white border border-[#E6DFD5] rounded-2xl p-3.5">
              <p className="text-[11px] font-medium text-[#6E655F] uppercase tracking-wider">
                Facturados en POS
              </p>
              <p className="text-2xl font-bold text-[#1E6B43] tabular-nums mt-1">
                {summaryStats.invoicedCount}
              </p>
            </div>
            <div className="bg-white border border-[#E6DFD5] rounded-2xl p-3.5">
              <p className="text-[11px] font-medium text-[#6E655F] uppercase tracking-wider">
                Cartera abierta
              </p>
              <p className="text-2xl font-bold text-[#7A1C2E] tabular-nums mt-1">
                {formatARS(summaryStats.openAmount)}
              </p>
            </div>
          </div>

          {/* Filters */}
          <div className="bg-white border border-[#E6DFD5] rounded-2xl p-3.5 flex flex-col gap-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <div className="relative flex-1 min-w-[220px]">
                <Search className="w-4 h-4 text-[#827870] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={listSearch}
                  onChange={(e) => setListSearch(e.target.value)}
                  placeholder="Buscar por N° PRES-00001, cliente, CUIT o artículo..."
                  className="w-full min-h-[38px] pl-9 pr-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-xs text-[#171412] focus:outline-none focus:border-[#7A1C2E]"
                />
              </div>

              <div className="inline-flex items-center p-0.5 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5]">
                {(
                  [
                    { id: "all", label: "Todos" },
                    { id: "final_consumer", label: "Consumidor Final" },
                    { id: "registered_customer", label: "Clientes" },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setRecipientFilter(tab.id)}
                    className={`min-h-[32px] px-2.5 rounded-lg text-xs font-semibold transition-colors ${
                      recipientFilter === tab.id
                        ? "bg-[#7A1C2E] text-white"
                        : "text-[#6E655F] hover:text-[#171412]"
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: "all", label: "Todos" },
                  { id: "pending", label: "Pendientes" },
                  { id: "confirmed", label: "Confirmados" },
                  { id: "draft", label: "Borradores" },
                  { id: "invoiced", label: "Facturados" },
                  { id: "expired", label: "Vencidos" },
                  { id: "cancelled", label: "Anulados" },
                ] as const
              ).map((st) => (
                <button
                  key={st.id}
                  type="button"
                  onClick={() => setStatusFilter(st.id)}
                  className={`min-h-[30px] px-2.5 rounded-lg text-[11px] font-semibold border transition-colors ${
                    statusFilter === st.id
                      ? "bg-[#171412] text-white border-[#171412]"
                      : "bg-white text-[#5C534C] border-[#E6DFD5] hover:bg-[#FAF8F5]"
                  }`}
                >
                  {st.label}
                </button>
              ))}
            </div>
          </div>

          {/* Quotes list */}
          {filteredQuotes.length === 0 ? (
            <div className="bg-white border border-[#E6DFD5] rounded-2xl p-10 text-center">
              <FileText className="w-10 h-10 text-[#C5BAB0] mx-auto mb-2.5" />
              <p className="text-sm font-semibold text-[#171412]">
                {quotes.length === 0
                  ? "Todavía no creaste ningún presupuesto"
                  : "No hay presupuestos que coincidan con el filtro"}
              </p>
              <p className="text-xs text-[#6E655F] mt-1">
                Podés generar presupuestos sin afectar stock y facturarlos luego en Caja POS con un clic.
              </p>
              <button
                type="button"
                onClick={startNewQuote}
                className="mt-4 min-h-[38px] px-4 rounded-xl bg-[#7A1C2E] hover:bg-[#9E2A3F] text-white text-xs font-semibold inline-flex items-center gap-2"
              >
                <Plus className="w-4 h-4" />
                <span>Crear primer presupuesto</span>
              </button>
            </div>
          ) : (
            <div className="flex flex-col gap-2.5">
              {filteredQuotes.map((q) => {
                const effStatus = getEffectiveQuoteStatus(q, todayIso);
                const badge = STATUS_BADGE_MAP[effStatus];
                const canConvertToPos =
                  effStatus !== "invoiced" && effStatus !== "cancelled";
                const canEdit =
                  effStatus !== "invoiced" && effStatus !== "cancelled";

                return (
                  <div
                    key={q.id}
                    className="bg-white border border-[#E6DFD5] rounded-2xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3.5 hover:border-[#D4C8BA] transition-colors"
                  >
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs font-bold text-[#7A1C2E] bg-[#7A1C2E]/8 px-2 py-0.5 rounded-md tabular-nums">
                          {formatQuoteNumber(q.quoteNumber)}
                        </span>
                        <span
                          className={`text-[11px] font-semibold px-2 py-0.5 rounded-md border ${badge.badgeClass}`}
                        >
                          {badge.label}
                        </span>
                        <span className="text-[11px] font-medium px-2 py-0.5 rounded-md bg-[#FAF8F5] border border-[#E6DFD5] text-[#5C534C]">
                          {q.customerType === "final_consumer"
                            ? "Consumidor Final"
                            : "Cliente"}
                        </span>
                        <span className="text-[11px] font-medium text-[#6E655F]">
                          Lista:{" "}
                          {q.priceTier === "wholesale"
                            ? "Mayorista"
                            : "Minorista"}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                        <p className="text-sm font-bold text-[#171412]">
                          {q.customerName}
                        </p>
                        {q.customerTaxId && (
                          <span className="text-xs text-[#6E655F] font-mono">
                            CUIT/DNI: {q.customerTaxId}
                          </span>
                        )}
                        {q.customerPhone && (
                          <span className="text-xs text-[#6E655F]">
                            Tel: {q.customerPhone}
                          </span>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[#6E655F] tabular-nums">
                        <span>Emisión: {formatIsoDateAr(q.issueDate)}</span>
                        <span>Válido hasta: {formatIsoDateAr(q.validUntil)}</span>
                        <span>
                          {q.items.length}{" "}
                          {q.items.length === 1 ? "ítem" : "ítems"} (
                          {q.items.reduce((s, it) => s + it.qty, 0)} u.)
                        </span>
                        {q.posTicketNumber ? (
                          <span className="text-emerald-700 font-semibold">
                            Ticket POS #
                            {String(q.posTicketNumber).padStart(5, "0")}
                          </span>
                        ) : null}
                      </div>
                    </div>

                    <div className="flex flex-col sm:flex-row sm:items-center gap-3 shrink-0">
                      <div className="text-left sm:text-right">
                        <p className="text-[11px] text-[#6E655F]">Total</p>
                        <p className="text-lg font-bold text-[#171412] tabular-nums">
                          {formatARS(q.total)}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        {canConvertToPos && (
                          <button
                            type="button"
                            onClick={() => void onSendToPos(q)}
                            className="min-h-[36px] px-3 rounded-xl bg-[#7A1C2E] hover:bg-[#9E2A3F] text-white text-xs font-semibold inline-flex items-center gap-1.5 shadow-2xs transition-colors"
                          >
                            <ArrowRightCircle className="w-3.5 h-3.5" />
                            <span>Pasar a Caja POS</span>
                          </button>
                        )}

                        {(effStatus === "draft" || effStatus === "pending") && (
                          <button
                            type="button"
                            onClick={() => void handleConfirmStatusChange(q)}
                            title="Confirmar presupuesto"
                            className="min-h-[36px] px-2.5 rounded-xl border border-sky-200 bg-sky-50 hover:bg-sky-100 text-sky-800 text-xs font-semibold inline-flex items-center gap-1"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>Confirmar</span>
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => loadQuoteIntoEditor(q, false)}
                          title={canEdit ? "Editar presupuesto" : "Ver detalle"}
                          className="min-h-[36px] px-2.5 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] hover:bg-[#EFEBE4] text-[#171412] text-xs font-semibold inline-flex items-center gap-1"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                          <span>{canEdit ? "Editar" : "Ver"}</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => loadQuoteIntoEditor(q, true)}
                          title="Duplicar presupuesto"
                          className="min-h-[36px] min-w-[36px] rounded-xl border border-[#E6DFD5] bg-white hover:bg-[#FAF8F5] text-[#5C534C] inline-flex items-center justify-center"
                        >
                          <Copy className="w-3.5 h-3.5" />
                        </button>

                        <button
                          type="button"
                          onClick={() => downloadQuoteA4Pdf(q, ticketTemplate)}
                          title="Descargar PDF A4"
                          className="min-h-[36px] px-2.5 rounded-xl border border-[#E6DFD5] bg-white hover:bg-[#FAF8F5] text-[#171412] text-xs font-semibold inline-flex items-center gap-1"
                        >
                          <Download className="w-3.5 h-3.5 text-[#7A1C2E]" />
                          <span className="hidden sm:inline">PDF</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => onPrintA4(q)}
                          title="Imprimir hoja A4"
                          className="min-h-[36px] px-2.5 rounded-xl border border-[#E6DFD5] bg-white hover:bg-[#FAF8F5] text-[#171412] text-xs font-semibold inline-flex items-center gap-1"
                        >
                          <Printer className="w-3.5 h-3.5" />
                          <span className="hidden sm:inline">A4</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => setThermalPreviewQuote(q)}
                          title="Vista e impresión térmica 80mm"
                          className="min-h-[36px] px-2.5 rounded-xl border border-[#E6DFD5] bg-white hover:bg-[#FAF8F5] text-[#171412] text-xs font-semibold inline-flex items-center gap-1"
                        >
                          <Receipt className="w-3.5 h-3.5" />
                          <span className="hidden sm:inline">80mm</span>
                        </button>

                        <a
                          href={buildQuoteWhatsAppUrl(q, ticketTemplate)}
                          target="_blank"
                          rel="noopener noreferrer"
                          title="Enviar resumen por WhatsApp"
                          className="min-h-[36px] min-w-[36px] rounded-xl border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 inline-flex items-center justify-center"
                        >
                          <MessageCircle className="w-3.5 h-3.5" />
                        </a>

                        {canEdit && (
                          <button
                            type="button"
                            onClick={() =>
                              setConfirmAction({ kind: "cancel", quote: q })
                            }
                            title="Anular presupuesto"
                            className="min-h-[36px] min-w-[36px] rounded-xl border border-[#E6DFD5] bg-white hover:bg-red-50 text-[#B91C1C] inline-flex items-center justify-center"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        )}

                        {canDelete && (
                          <button
                            type="button"
                            onClick={() =>
                              setConfirmAction({ kind: "delete", quote: q })
                            }
                            title="Eliminar presupuesto"
                            className="min-h-[36px] min-w-[36px] rounded-xl border border-red-200 bg-white hover:bg-red-50 text-red-700 inline-flex items-center justify-center"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </>
      ) : (
        /* ======================== EDITOR WORKSPACE ======================== */
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          {/* Left: Catalog / Article Search (7 cols) */}
          <div className="lg:col-span-7 bg-white border border-[#E6DFD5] rounded-2xl p-4 flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-bold text-[#171412]">
                  Artículos y Combos
                </h2>
                <p className="text-[11px] text-[#6E655F]">
                  El stock se muestra como referencia informativa y no se descuenta hasta facturar.
                </p>
              </div>
              <div className="flex items-center gap-1.5">
                <div className="inline-flex items-center p-0.5 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5]">
                  <button
                    type="button"
                    disabled={isEditingReadOnly}
                    onClick={() => handleTogglePriceTier("retail")}
                    className={`min-h-[30px] px-2.5 rounded-lg text-xs font-semibold transition-colors ${
                      priceTier === "retail"
                        ? "bg-[#7A1C2E] text-white"
                        : "text-[#6E655F]"
                    }`}
                  >
                    Minorista
                  </button>
                  <button
                    type="button"
                    disabled={isEditingReadOnly}
                    onClick={() => handleTogglePriceTier("wholesale")}
                    className={`min-h-[30px] px-2.5 rounded-lg text-xs font-semibold transition-colors ${
                      priceTier === "wholesale"
                        ? "bg-[#171412] text-white"
                        : "text-[#6E655F]"
                    }`}
                  >
                    Mayorista
                  </button>
                </div>

                {!isEditingReadOnly && (
                  <button
                    type="button"
                    onClick={() => setShowCustomItemForm((v) => !v)}
                    className="min-h-[32px] px-2.5 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] hover:bg-[#EFEBE4] text-xs font-semibold text-[#171412] inline-flex items-center gap-1"
                  >
                    <Plus className="w-3.5 h-3.5 text-[#7A1C2E]" />
                    <span>Ítem libre</span>
                  </button>
                )}
              </div>
            </div>

            {showCustomItemForm && !isEditingReadOnly && (
              <div className="rounded-xl border border-[#7A1C2E]/25 bg-[#FAF8F5] p-3 flex flex-wrap items-end gap-2">
                <div className="flex-1 min-w-[180px]">
                  <label className="block text-[11px] font-semibold text-[#5C534C] mb-1">
                    Descripción del ítem / servicio
                  </label>
                  <input
                    type="text"
                    maxLength={200}
                    value={customItemName}
                    onChange={(e) => setCustomItemName(e.target.value)}
                    placeholder="Ej: Caja de madera regalo / Servicio de envío"
                    className="w-full min-h-[34px] px-2.5 rounded-lg border border-[#E6DFD5] bg-white text-xs text-[#171412]"
                  />
                </div>
                <div className="w-24">
                  <label className="block text-[11px] font-semibold text-[#5C534C] mb-1">
                    Cant.
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={10000}
                    value={customItemQty}
                    onChange={(e) => setCustomItemQty(e.target.value)}
                    className="w-full min-h-[34px] px-2.5 rounded-lg border border-[#E6DFD5] bg-white text-xs tabular-nums"
                  />
                </div>
                <div className="w-32">
                  <label className="block text-[11px] font-semibold text-[#5C534C] mb-1">
                    Precio unit. ($)
                  </label>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    value={customItemPrice}
                    onChange={(e) => setCustomItemPrice(e.target.value)}
                    placeholder="0"
                    className="w-full min-h-[34px] px-2.5 rounded-lg border border-[#E6DFD5] bg-white text-xs tabular-nums"
                  />
                </div>
                <button
                  type="button"
                  onClick={handleAddCustomItem}
                  className="min-h-[34px] px-3 rounded-lg bg-[#7A1C2E] text-white text-xs font-semibold hover:bg-[#9E2A3F]"
                >
                  Agregar
                </button>
              </div>
            )}

            {/* Search + Barcode + Camera */}
            <div className="flex items-center gap-2">
              <div className="relative flex-1">
                <ScanBarcode className="w-4 h-4 text-[#7A1C2E] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  ref={catalogSearchRef}
                  type="text"
                  value={catalogSearch}
                  onChange={(e) => setCatalogSearch(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && catalogSearch.trim()) {
                      const matched = handleBarcodeLookup(catalogSearch);
                      if (matched) e.preventDefault();
                    }
                  }}
                  placeholder="Buscar artículo, bodega, varietal o escanear código..."
                  className="w-full min-h-[40px] pl-9 pr-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-xs text-[#171412] focus:outline-none focus:border-[#7A1C2E]"
                />
              </div>
              {!isEditingReadOnly && (
                <button
                  type="button"
                  onClick={() => setShowCameraScanner(true)}
                  title="Escanear código con cámara"
                  className="min-h-[40px] px-3 rounded-xl border border-[#E6DFD5] bg-white hover:bg-[#FAF8F5] text-xs font-semibold text-[#171412] inline-flex items-center gap-1.5"
                >
                  <Camera className="w-4 h-4 text-[#7A1C2E]" />
                  <span className="hidden sm:inline">Cámara</span>
                </button>
              )}
            </div>

            {/* Category pills */}
            <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
              <button
                type="button"
                onClick={() => setCatalogCategory("Todos")}
                className={`shrink-0 min-h-[28px] px-2.5 rounded-lg text-[11px] font-semibold border ${
                  catalogCategory === "Todos"
                    ? "bg-[#7A1C2E] text-white border-[#7A1C2E]"
                    : "bg-[#FAF8F5] text-[#5C534C] border-[#E6DFD5]"
                }`}
              >
                Todos
              </button>
              {activePosCombos.length > 0 && (
                <button
                  type="button"
                  onClick={() => setCatalogCategory("Combos")}
                  className={`shrink-0 min-h-[28px] px-2.5 rounded-lg text-[11px] font-semibold border inline-flex items-center gap-1 ${
                    catalogCategory === "Combos"
                      ? "bg-[#7A1C2E] text-white border-[#7A1C2E]"
                      : "bg-[#FAF8F5] text-[#5C534C] border-[#E6DFD5]"
                  }`}
                >
                  <Sparkles className="w-3 h-3" />
                  <span>Combos ({activePosCombos.length})</span>
                </button>
              )}
              {availableCategories.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setCatalogCategory(cat)}
                  className={`shrink-0 min-h-[28px] px-2.5 rounded-lg text-[11px] font-semibold border ${
                    catalogCategory === cat
                      ? "bg-[#7A1C2E] text-white border-[#7A1C2E]"
                      : "bg-[#FAF8F5] text-[#5C534C] border-[#E6DFD5]"
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>

            {/* Catalog grid */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 max-h-[540px] overflow-y-auto pr-1">
              {filteredCombos.map((combo) => {
                const avail = getComboStockAvailability(
                  combo.comboComponents,
                  stockMap
                );
                return (
                  <button
                    key={combo.id}
                    type="button"
                    disabled={isEditingReadOnly}
                    onClick={() => addComboToQuote(combo)}
                    className="text-left rounded-xl border border-[#7A1C2E]/25 bg-[#FAF8F5] hover:bg-[#F5EFE6] p-3 flex items-center justify-between gap-2.5 transition-colors disabled:opacity-60"
                  >
                    <div className="min-w-0">
                      <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-[#7A1C2E]">
                        <Sparkles className="w-3 h-3" /> Combo
                      </span>
                      <p className="text-xs font-bold text-[#171412] truncate">
                        {combo.name}
                      </p>
                      <p className="text-[11px] text-[#6E655F] truncate">
                        {combo.comboComponents.length} componentes · Disp:{" "}
                        {avail.availableCombos}
                      </p>
                    </div>
                    <span className="text-sm font-bold text-[#7A1C2E] tabular-nums shrink-0">
                      {formatARS(combo.comboPrice)}
                    </span>
                  </button>
                );
              })}

              {filteredWines.slice(0, 60).map((wine) => {
                const img = getDisplayImage(wine);
                const price = getEffectiveWineQuotePrice(
                  wine,
                  undefined,
                  priceTier
                );
                const hasVariants = (wine.variants?.length ?? 0) > 1;
                const noStock =
                  Boolean(wine.outOfStock) || (wine.cantidad ?? 0) <= 0;

                return (
                  <button
                    key={wine.id}
                    type="button"
                    disabled={isEditingReadOnly}
                    onClick={() => addWineToQuote(wine)}
                    className="text-left rounded-xl border border-[#E6DFD5] bg-white hover:border-[#7A1C2E]/45 hover:bg-[#FAF8F5] p-2.5 flex items-center gap-2.5 transition-colors disabled:opacity-60"
                  >
                    <div className="w-11 h-11 rounded-lg bg-[#FAF8F5] border border-[#EDE7DF] flex items-center justify-center overflow-hidden shrink-0">
                      {img ? (
                        <img
                          src={img}
                          alt={wine.nombre}
                          className="w-full h-full object-contain"
                        />
                      ) : (
                        <Wine className="w-5 h-5 text-[#B4A99E]" />
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-bold text-[#171412] truncate">
                        {wine.nombre}
                      </p>
                      <p className="text-[11px] text-[#6E655F] truncate">
                        {[wine.bodega, wine.varietal].filter(Boolean).join(" · ") ||
                          wine.tipo}
                      </p>
                      <div className="flex items-center gap-2 mt-0.5 text-[10.5px]">
                        <span
                          className={`font-semibold tabular-nums ${
                            noStock ? "text-amber-700" : "text-[#1E6B43]"
                          }`}
                        >
                          {noStock
                            ? "Sin stock actual"
                            : `Disp: ${wine.cantidad} u.`}
                        </span>
                        {hasVariants && (
                          <span className="text-[#7A1C2E] font-medium">
                            · {wine.variants!.length} opciones
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <p className="text-xs font-bold text-[#171412] tabular-nums">
                        {formatARS(price)}
                      </p>
                      <span className="text-[10px] text-[#7A1C2E] font-semibold">
                        + Agregar
                      </span>
                    </div>
                  </button>
                );
              })}

              {filteredWines.length === 0 && filteredCombos.length === 0 && (
                <div className="col-span-full py-8 text-center text-xs text-[#6E655F]">
                  No se encontraron artículos para "{catalogSearch}".
                </div>
              )}
            </div>
          </div>

          {/* Right: Quote Builder & Customer / Conditions / Actions (5 cols) */}
          <div className="lg:col-span-5 bg-white border border-[#E6DFD5] rounded-2xl p-4 flex flex-col gap-3.5">
            <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-[#EDE7DF]">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wider text-[#7A1C2E]">
                  {editingQuoteNumber
                    ? formatQuoteNumber(editingQuoteNumber)
                    : `Próximo ${formatQuoteNumber(
                        ticketTemplate.nextQuoteNumber || 1
                      )}`}
                </p>
                <p className="text-xs text-[#6E655F]">
                  {isEditingReadOnly
                    ? `Estado: ${STATUS_BADGE_MAP[editingOriginalStatus].label} (solo lectura)`
                    : "Configurá destinatario, vigencia e ítems"}
                </p>
              </div>
              <span
                className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-md border ${
                  STATUS_BADGE_MAP[editingOriginalStatus].badgeClass
                }`}
              >
                {STATUS_BADGE_MAP[editingOriginalStatus].label}
              </span>
            </div>

            {/* Recipient Type Switch */}
            <div className="space-y-2.5">
              <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-[#FAF8F5] border border-[#E6DFD5]">
                <button
                  type="button"
                  disabled={isEditingReadOnly}
                  onClick={() => {
                    setCustomerType("final_consumer");
                    setCustomerId("");
                    if (!customerName.trim() || customerId) {
                      setCustomerName("Consumidor Final");
                    }
                  }}
                  className={`min-h-[34px] rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors ${
                    customerType === "final_consumer"
                      ? "bg-[#7A1C2E] text-white"
                      : "text-[#5C534C] hover:text-[#171412]"
                  }`}
                >
                  <Users className="w-3.5 h-3.5" />
                  <span>Consumidor Final</span>
                </button>
                <button
                  type="button"
                  disabled={isEditingReadOnly}
                  onClick={() => {
                    setCustomerType("registered_customer");
                    if (customerName === "Consumidor Final") {
                      setCustomerName("");
                    }
                  }}
                  className={`min-h-[34px] rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors ${
                    customerType === "registered_customer"
                      ? "bg-[#171412] text-white"
                      : "text-[#5C534C] hover:text-[#171412]"
                  }`}
                >
                  <UserCheck className="w-3.5 h-3.5" />
                  <span>Cliente Registrado</span>
                </button>
              </div>

              {customerType === "registered_customer" && (
                <div className="space-y-1.5">
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      disabled={isEditingReadOnly}
                      value={customerPickerSearch}
                      onChange={(e) => setCustomerPickerSearch(e.target.value)}
                      placeholder="Filtrar clientes por nombre o CUIT..."
                      className="flex-1 min-h-[32px] px-2.5 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-xs text-[#171412]"
                    />
                    {onSaveCustomer && !isEditingReadOnly && (
                      <button
                        type="button"
                        onClick={() => setShowNewCustomerModal(true)}
                        className="min-h-[32px] px-2.5 rounded-lg border border-[#7A1C2E]/35 bg-[#7A1C2E]/8 text-[#7A1C2E] text-xs font-semibold inline-flex items-center gap-1 hover:bg-[#7A1C2E]/15"
                      >
                        <UserPlus className="w-3.5 h-3.5" />
                        <span>Nuevo</span>
                      </button>
                    )}
                  </div>
                  <select
                    disabled={isEditingReadOnly}
                    value={customerId}
                    onChange={(e) => handleSelectCustomer(e.target.value)}
                    className="w-full min-h-[36px] px-2.5 rounded-xl border border-[#E6DFD5] bg-white text-xs text-[#171412]"
                  >
                    <option value="">
                      — Elegí un cliente registrado ({filteredCustomers.length}) —
                    </option>
                    {filteredCustomers.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                        {c.taxId ? ` (${c.taxId})` : ""}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input
                  type="text"
                  disabled={isEditingReadOnly}
                  maxLength={150}
                  value={customerName}
                  onChange={(e) => setCustomerName(e.target.value)}
                  placeholder={
                    customerType === "final_consumer"
                      ? "Nombre opcional (ej: Consumidor Final)"
                      : "Nombre / Razón social *"
                  }
                  className="min-h-[34px] px-2.5 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-xs text-[#171412]"
                />
                <input
                  type="text"
                  disabled={isEditingReadOnly}
                  maxLength={40}
                  value={customerTaxId}
                  onChange={(e) => setCustomerTaxId(e.target.value)}
                  placeholder="DNI / CUIT (opcional)"
                  className="min-h-[34px] px-2.5 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-xs text-[#171412]"
                />
                <input
                  type="text"
                  disabled={isEditingReadOnly}
                  maxLength={60}
                  value={customerPhone}
                  onChange={(e) => setCustomerPhone(e.target.value)}
                  placeholder="Teléfono / WhatsApp"
                  className="min-h-[34px] px-2.5 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-xs text-[#171412]"
                />
                <input
                  type="email"
                  disabled={isEditingReadOnly}
                  maxLength={200}
                  value={customerEmail}
                  onChange={(e) => setCustomerEmail(e.target.value)}
                  placeholder="Email (opcional)"
                  className="min-h-[34px] px-2.5 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-xs text-[#171412]"
                />
              </div>
            </div>

            {/* Issue date & validity */}
            <div className="rounded-xl border border-[#EDE7DF] bg-[#FAF8F5] p-2.5 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-[#5C534C] inline-flex items-center gap-1">
                  <Calendar className="w-3.5 h-3.5 text-[#7A1C2E]" />
                  <span>Vigencia del presupuesto</span>
                </span>
                {!isEditingReadOnly && (
                  <div className="flex items-center gap-1">
                    {[7, 15, 30].map((days) => (
                      <button
                        key={days}
                        type="button"
                        onClick={() =>
                          setValidUntil(addDaysToIsoDate(issueDate, days))
                        }
                        className="px-2 py-0.5 rounded-md border border-[#E6DFD5] bg-white hover:bg-[#EFEBE4] text-[10.5px] font-semibold text-[#171412]"
                      >
                        +{days}d
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[10px] text-[#6E655F] mb-0.5">
                    Emisión
                  </label>
                  <input
                    type="date"
                    disabled={isEditingReadOnly}
                    value={issueDate}
                    onChange={(e) => setIssueDate(e.target.value)}
                    className="w-full min-h-[32px] px-2 rounded-lg border border-[#E6DFD5] bg-white text-xs tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-[10px] text-[#6E655F] mb-0.5">
                    Válido hasta
                  </label>
                  <input
                    type="date"
                    disabled={isEditingReadOnly}
                    value={validUntil}
                    onChange={(e) => setValidUntil(e.target.value)}
                    className="w-full min-h-[32px] px-2 rounded-lg border border-[#E6DFD5] bg-white text-xs tabular-nums"
                  />
                </div>
              </div>
            </div>

            {/* Quoted Lines */}
            <div className="space-y-2 max-h-[290px] overflow-y-auto pr-1">
              {lines.length === 0 ? (
                <div className="rounded-xl border border-dashed border-[#D9CFC3] py-6 px-3 text-center text-xs text-[#6E655F]">
                  Seleccioná artículos de la izquierda para armar el presupuesto.
                </div>
              ) : (
                lines.map((line) => (
                  <div
                    key={line.key}
                    className="rounded-xl border border-[#EDE7DF] bg-[#FAF8F5] p-2.5 space-y-1.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-[#171412] leading-tight">
                          {line.nombre}
                          {line.variantLabel ? ` (${line.variantLabel})` : ""}
                        </p>
                        {line.comboComponents && line.comboComponents.length > 0 && (
                          <p className="text-[10.5px] text-[#6E655F]">
                            {line.comboComponents
                              .map((c) => `${c.qty * line.qty}x ${c.nombre}`)
                              .join(", ")}
                          </p>
                        )}
                      </div>
                      {!isEditingReadOnly && (
                        <button
                          type="button"
                          onClick={() => removeLine(line.key)}
                          className="p-1 rounded text-[#B91C1C] hover:bg-red-50"
                          aria-label="Quitar línea"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          disabled={isEditingReadOnly || line.qty <= 1}
                          onClick={() =>
                            updateLine(line.key, { qty: line.qty - 1 })
                          }
                          className="w-6 h-6 rounded border border-[#E6DFD5] bg-white flex items-center justify-center disabled:opacity-40"
                        >
                          <Minus className="w-3 h-3" />
                        </button>
                        <input
                          type="number"
                          min={1}
                          max={10000}
                          disabled={isEditingReadOnly}
                          value={line.qty}
                          onChange={(e) =>
                            updateLine(line.key, {
                              qty: Number(e.target.value) || 1,
                            })
                          }
                          className="w-11 h-6 text-center rounded border border-[#E6DFD5] bg-white text-xs font-semibold tabular-nums"
                        />
                        <button
                          type="button"
                          disabled={isEditingReadOnly}
                          onClick={() =>
                            updateLine(line.key, { qty: line.qty + 1 })
                          }
                          className="w-6 h-6 rounded border border-[#E6DFD5] bg-white flex items-center justify-center disabled:opacity-40"
                        >
                          <Plus className="w-3 h-3" />
                        </button>
                      </div>

                      <div className="flex items-center gap-1.5">
                        <span className="text-[10.5px] text-[#6E655F]">$</span>
                        <input
                          type="number"
                          min={0}
                          step="0.01"
                          disabled={isEditingReadOnly}
                          value={line.unitPrice}
                          onChange={(e) =>
                            updateLine(line.key, {
                              unitPrice: Math.max(0, Number(e.target.value) || 0),
                              manualPriceEdited: true,
                            })
                          }
                          className="w-24 h-6 px-1.5 text-right rounded border border-[#E6DFD5] bg-white text-xs tabular-nums"
                        />
                        <select
                          disabled={isEditingReadOnly}
                          value={line.discountType || ""}
                          onChange={(e) => {
                            const nextType = e.target.value as
                              | PosItemDiscountType
                              | "";
                            updateLine(line.key, {
                              discountType: nextType || undefined,
                              discountValue: nextType
                                ? line.discountValue ?? 0
                                : undefined,
                            });
                          }}
                          className="h-6 px-1 rounded border border-[#E6DFD5] bg-white text-[10.5px]"
                        >
                          <option value="">Sin dto</option>
                          <option value="percent">% Dto</option>
                          <option value="amount">$ Dto</option>
                        </select>
                        {line.discountType && (
                          <input
                            type="number"
                            min={0}
                            step="0.01"
                            disabled={isEditingReadOnly}
                            value={line.discountValue ?? 0}
                            onChange={(e) =>
                              updateLine(line.key, {
                                discountValue: Math.max(
                                  0,
                                  Number(e.target.value) || 0
                                ),
                              })
                            }
                            className="w-14 h-6 px-1 text-right rounded border border-[#E6DFD5] bg-white text-xs tabular-nums"
                          />
                        )}
                      </div>

                      <span className="text-xs font-bold text-[#171412] tabular-nums">
                        {formatARS(line.lineTotal)}
                      </span>
                    </div>
                  </div>
                ))
              )}
            </div>

            {/* Global adjustment */}
            {!isEditingReadOnly && lines.length > 0 && (
              <div className="rounded-xl border border-[#EDE7DF] bg-[#FAF8F5] p-2.5 space-y-1.5">
                <div className="flex flex-wrap items-center gap-1.5">
                  <select
                    value={adjMode}
                    onChange={(e) =>
                      setAdjMode(
                        e.target.value as "none" | "discount" | "surcharge"
                      )
                    }
                    className="h-7 px-2 rounded-lg border border-[#E6DFD5] bg-white text-[11px] font-semibold"
                  >
                    <option value="none">Sin ajuste general</option>
                    <option value="discount">Descuento general</option>
                    <option value="surcharge">Recargo general</option>
                  </select>
                  {adjMode !== "none" && (
                    <>
                      <select
                        value={adjUnit}
                        onChange={(e) =>
                          setAdjUnit(e.target.value as "percent" | "amount")
                        }
                        className="h-7 px-2 rounded-lg border border-[#E6DFD5] bg-white text-[11px]"
                      >
                        <option value="percent">%</option>
                        <option value="amount">$</option>
                      </select>
                      <input
                        type="number"
                        min={0}
                        step="0.01"
                        value={adjValue}
                        onChange={(e) => setAdjValue(e.target.value)}
                        placeholder="0"
                        className="w-20 h-7 px-2 rounded-lg border border-[#E6DFD5] bg-white text-xs tabular-nums"
                      />
                      <input
                        type="text"
                        maxLength={80}
                        value={adjLabel}
                        onChange={(e) => setAdjLabel(e.target.value)}
                        placeholder="Detalle (opcional)"
                        className="flex-1 min-w-[100px] h-7 px-2 rounded-lg border border-[#E6DFD5] bg-white text-xs"
                      />
                    </>
                  )}
                </div>
              </div>
            )}

            {/* Notes */}
            <div className="grid grid-cols-1 gap-2">
              <textarea
                rows={2}
                disabled={isEditingReadOnly}
                maxLength={500}
                value={customerNotes}
                onChange={(e) => setCustomerNotes(e.target.value)}
                placeholder="Observaciones para el cliente (se imprimen en PDF, A4 y 80mm)..."
                className="w-full px-2.5 py-2 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-xs text-[#171412] resize-none"
              />
              <input
                type="text"
                disabled={isEditingReadOnly}
                maxLength={500}
                value={internalNotes}
                onChange={(e) => setInternalNotes(e.target.value)}
                placeholder="Nota interna (no se imprime)"
                className="w-full min-h-[34px] px-2.5 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-xs text-[#171412]"
              />
            </div>

            {/* Totals */}
            <div className="rounded-xl bg-[#FAF8F5] border border-[#E6DFD5] px-3.5 py-2.5 space-y-1 tabular-nums">
              {adjustmentAmount !== 0 && (
                <>
                  <div className="flex justify-between text-xs text-[#5C534C]">
                    <span>Subtotal</span>
                    <span className="font-semibold">{formatARS(subtotal)}</span>
                  </div>
                  <div className="flex justify-between text-xs text-[#5C534C]">
                    <span>
                      {adjLabel.trim() ||
                        (adjustmentAmount < 0 ? "Descuento" : "Recargo")}
                    </span>
                    <span className="font-semibold">
                      {adjustmentAmount > 0 ? "+" : "-"}
                      {formatARS(Math.abs(adjustmentAmount))}
                    </span>
                  </div>
                </>
              )}
              <div className="flex items-baseline justify-between pt-1">
                <span className="text-xs font-bold uppercase tracking-wider text-[#7A1C2E]">
                  Total Presupuesto
                </span>
                <span className="text-xl font-bold text-[#171412]">
                  {formatARS(total)}
                </span>
              </div>
            </div>

            {/* Action buttons */}
            {!isEditingReadOnly && (
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={savingQuote || lines.length === 0}
                  onClick={() => void handlePersistQuote("draft", false)}
                  className="min-h-[38px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] hover:bg-[#EFEBE4] text-xs font-semibold text-[#171412] disabled:opacity-50"
                >
                  Guardar Borrador
                </button>
                <button
                  type="button"
                  disabled={savingQuote || lines.length === 0}
                  onClick={() => void handlePersistQuote("pending", false)}
                  className="min-h-[38px] px-3 rounded-xl border border-amber-300 bg-amber-50 hover:bg-amber-100 text-xs font-semibold text-amber-900 disabled:opacity-50"
                >
                  Guardar Pendiente
                </button>
                <button
                  type="button"
                  disabled={savingQuote || lines.length === 0}
                  onClick={() => void handlePersistQuote("confirmed", false)}
                  className="min-h-[40px] px-3 rounded-xl border border-sky-300 bg-sky-50 hover:bg-sky-100 text-xs font-semibold text-sky-900 inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>Confirmar</span>
                </button>
                <button
                  type="button"
                  disabled={savingQuote || lines.length === 0}
                  onClick={() => void handlePersistQuote("confirmed", true)}
                  className="min-h-[40px] px-3 rounded-xl bg-[#7A1C2E] hover:bg-[#9E2A3F] text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 shadow-xs disabled:opacity-50"
                >
                  <ArrowRightCircle className="w-4 h-4" />
                  <span>Confirmar y Pasar a POS</span>
                </button>
              </div>
            )}

            {/* Export / Print bar inside editor */}
            {currentEditorSnapshotQuote && (
              <div className="pt-2 border-t border-[#EDE7DF] flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() =>
                    downloadQuoteA4Pdf(currentEditorSnapshotQuote, ticketTemplate)
                  }
                  className="flex-1 min-h-[34px] px-2.5 rounded-lg border border-[#E6DFD5] bg-white hover:bg-[#FAF8F5] text-[11px] font-semibold text-[#171412] inline-flex items-center justify-center gap-1"
                >
                  <Download className="w-3.5 h-3.5 text-[#7A1C2E]" />
                  <span>PDF A4</span>
                </button>
                <button
                  type="button"
                  onClick={() => onPrintA4(currentEditorSnapshotQuote)}
                  className="flex-1 min-h-[34px] px-2.5 rounded-lg border border-[#E6DFD5] bg-white hover:bg-[#FAF8F5] text-[11px] font-semibold text-[#171412] inline-flex items-center justify-center gap-1"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>Imprimir A4</span>
                </button>
                <button
                  type="button"
                  onClick={() => setThermalPreviewQuote(currentEditorSnapshotQuote)}
                  className="flex-1 min-h-[34px] px-2.5 rounded-lg border border-[#E6DFD5] bg-white hover:bg-[#FAF8F5] text-[11px] font-semibold text-[#171412] inline-flex items-center justify-center gap-1"
                >
                  <Receipt className="w-3.5 h-3.5" />
                  <span>Ticket 80mm</span>
                </button>
                <a
                  href={buildQuoteWhatsAppUrl(
                    currentEditorSnapshotQuote,
                    ticketTemplate
                  )}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="min-h-[34px] px-2.5 rounded-lg border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-[11px] font-semibold text-emerald-800 inline-flex items-center justify-center gap-1"
                >
                  <MessageCircle className="w-3.5 h-3.5" />
                  <span>WhatsApp</span>
                </a>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Variant Picker Modal */}
      {variantPickerWine && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-[#E6DFD5] max-w-md w-full p-5 shadow-xl space-y-3">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-base font-bold text-[#171412]">
                  {variantPickerWine.nombre}
                </h3>
                <p className="text-xs text-[#6E655F]">
                  Elegí la variante o presentación para presupuestar
                </p>
              </div>
              <button
                type="button"
                onClick={() => setVariantPickerWine(null)}
                className="p-1 rounded-lg hover:bg-[#FAF8F5]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-2 max-h-72 overflow-y-auto">
              {(variantPickerWine.variants ?? []).map((v) => {
                const vPrice = getEffectiveWineQuotePrice(
                  variantPickerWine,
                  v,
                  priceTier
                );
                const vImg = getWineVariantImage(
                  v,
                  getDisplayImage(variantPickerWine)
                );
                return (
                  <button
                    key={v.id}
                    type="button"
                    onClick={() => {
                      addWineToQuote(variantPickerWine, v);
                      setVariantPickerWine(null);
                    }}
                    className="w-full text-left p-2.5 rounded-xl border border-[#E6DFD5] hover:border-[#7A1C2E] bg-[#FAF8F5] flex items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      {vImg && (
                        <img
                          src={vImg}
                          alt={v.label}
                          className="w-9 h-9 rounded object-contain bg-white border border-[#EDE7DF]"
                        />
                      )}
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-[#171412] truncate">
                          {v.label}
                        </p>
                        {v.codigoBarra && (
                          <p className="text-[10.5px] font-mono text-[#6E655F]">
                            {v.codigoBarra}
                          </p>
                        )}
                      </div>
                    </div>
                    <span className="text-xs font-bold text-[#7A1C2E] tabular-nums shrink-0">
                      {formatARS(vPrice)}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Quick New Customer Modal */}
      {showNewCustomerModal && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-[#E6DFD5] max-w-md w-full p-5 shadow-xl space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-[#171412]">
                Nuevo Cliente Rápido
              </h3>
              <button
                type="button"
                onClick={() => setShowNewCustomerModal(false)}
                className="p-1 rounded-lg hover:bg-[#FAF8F5]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-2.5">
              <input
                type="text"
                maxLength={150}
                value={newCustName}
                onChange={(e) => setNewCustName(e.target.value)}
                placeholder="Nombre / Razón social *"
                className="w-full min-h-[38px] px-3 rounded-xl border border-[#E6DFD5] text-xs"
              />
              <input
                type="text"
                maxLength={32}
                value={newCustTaxId}
                onChange={(e) => setNewCustTaxId(e.target.value)}
                placeholder="CUIT / DNI"
                className="w-full min-h-[38px] px-3 rounded-xl border border-[#E6DFD5] text-xs"
              />
              <input
                type="text"
                maxLength={40}
                value={newCustPhone}
                onChange={(e) => setNewCustPhone(e.target.value)}
                placeholder="Teléfono / WhatsApp"
                className="w-full min-h-[38px] px-3 rounded-xl border border-[#E6DFD5] text-xs"
              />
              <input
                type="email"
                maxLength={150}
                value={newCustEmail}
                onChange={(e) => setNewCustEmail(e.target.value)}
                placeholder="Email"
                className="w-full min-h-[38px] px-3 rounded-xl border border-[#E6DFD5] text-xs"
              />
              <input
                type="text"
                maxLength={200}
                value={newCustAddress}
                onChange={(e) => setNewCustAddress(e.target.value)}
                placeholder="Domicilio"
                className="w-full min-h-[38px] px-3 rounded-xl border border-[#E6DFD5] text-xs"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowNewCustomerModal(false)}
                className="min-h-[36px] px-3 rounded-xl border border-[#E6DFD5] text-xs font-semibold"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={savingNewCustomer || !newCustName.trim()}
                onClick={() => void handleSaveNewCustomerSubmit()}
                className="min-h-[36px] px-4 rounded-xl bg-[#7A1C2E] text-white text-xs font-semibold disabled:opacity-50"
              >
                {savingNewCustomer ? "Guardando..." : "Guardar Cliente"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Thermal 80mm Preview & Print Modal */}
      {thermalPreviewQuote && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-[#FAF8F5] rounded-2xl border border-[#E6DFD5] max-w-md w-full p-5 shadow-xl flex flex-col gap-3 max-h-[90vh]">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-[#171412]">
                Vista Térmica {ticketTemplate.paperWidthMm}mm ·{" "}
                {formatQuoteNumber(thermalPreviewQuote.quoteNumber)}
              </h3>
              <button
                type="button"
                onClick={() => setThermalPreviewQuote(null)}
                className="p-1 rounded-lg hover:bg-black/5"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="overflow-y-auto py-2">
              <ThermalReceiptPreview
                quote={thermalPreviewQuote}
                template={ticketTemplate}
              />
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-[#E6DFD5]">
              <button
                type="button"
                onClick={() =>
                  downloadQuoteA4Pdf(thermalPreviewQuote, ticketTemplate)
                }
                className="min-h-[36px] px-3 rounded-xl border border-[#E6DFD5] bg-white text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <Download className="w-3.5 h-3.5 text-[#7A1C2E]" />
                <span>PDF A4</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  const target = thermalPreviewQuote;
                  setThermalPreviewQuote(null);
                  void onPrintThermal80mm(target);
                }}
                className="min-h-[36px] px-4 rounded-xl bg-[#7A1C2E] hover:bg-[#9E2A3F] text-white text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>Imprimir {ticketTemplate.paperWidthMm}mm</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirm Cancel / Delete Modal */}
      {confirmAction && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-[#E6DFD5] max-w-sm w-full p-5 shadow-xl space-y-3">
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
              <div>
                <h3 className="text-sm font-bold text-[#171412]">
                  {confirmAction.kind === "cancel"
                    ? "Anular presupuesto"
                    : "Eliminar presupuesto"}
                </h3>
                <p className="text-xs text-[#5C534C] mt-1">
                  {confirmAction.kind === "cancel"
                    ? `¿Confirmás anular el presupuesto ${formatQuoteNumber(
                        confirmAction.quote.quoteNumber
                      )}? Quedará registrado como anulado.`
                    : `¿Confirmás eliminar definitivamente el presupuesto ${formatQuoteNumber(
                        confirmAction.quote.quoteNumber
                      )}?`}
                </p>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setConfirmAction(null)}
                className="min-h-[36px] px-3 rounded-xl border border-[#E6DFD5] text-xs font-semibold"
              >
                Volver
              </button>
              <button
                type="button"
                onClick={() => void handleExecuteConfirmModal()}
                className="min-h-[36px] px-4 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-semibold"
              >
                {confirmAction.kind === "cancel" ? "Sí, anular" : "Sí, eliminar"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Camera Barcode Modal */}
      {showCameraScanner && (
        <BarcodeCameraModal
          onDetected={(code) => {
            setShowCameraScanner(false);
            const ok = handleBarcodeLookup(code);
            if (!ok) {
              setCatalogSearch(code);
              showTimedNotice(
                "warn",
                `Código ${code} no encontrado; se aplicó como filtro.`
              );
            }
          }}
          onClose={() => setShowCameraScanner(false)}
        />
      )}
    </div>
  );
}
