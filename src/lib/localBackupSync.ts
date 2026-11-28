import { formatARS } from "./storage";
import type { WineItem, CustomWineList, PosSale } from "../types/wine";
import type { Supplier, PurchaseRecord, Customer, CustomerDebtMovement } from "../types/erp";

export interface LocalTenantSnapshot {
  version: number;
  exportedAt: string;
  tenantUid: string;
  storeName: string;
  stats: {
    winesCount: number;
    listsCount: number;
    salesCount: number;
    suppliersCount: number;
    purchasesCount: number;
    customersCount: number;
    debtMovementsCount: number;
  };
  data: {
    wines: WineItem[];
    customLists: CustomWineList[];
    posSales: PosSale[];
    suppliers: Supplier[];
    purchases: PurchaseRecord[];
    customers: Customer[];
    customerDebtMovements: CustomerDebtMovement[];
  };
}

export function generateLocalTenantJsonSnapshot(input: {
  tenantUid: string;
  storeName: string;
  wines: WineItem[];
  customLists: CustomWineList[];
  posSales: PosSale[];
  suppliers: Supplier[];
  purchases: PurchaseRecord[];
  customers: Customer[];
  customerDebtMovements: CustomerDebtMovement[];
}): string {
  const snapshot: LocalTenantSnapshot = {
    version: 1,
    exportedAt: new Date().toISOString(),
    tenantUid: input.tenantUid,
    storeName: input.storeName || "Mi Comercio",
    stats: {
      winesCount: input.wines.length,
      listsCount: input.customLists.length,
      salesCount: input.posSales.length,
      suppliersCount: input.suppliers.length,
      purchasesCount: input.purchases.length,
      customersCount: input.customers.length,
      debtMovementsCount: input.customerDebtMovements.length,
    },
    data: {
      wines: input.wines,
      customLists: input.customLists,
      posSales: input.posSales,
      suppliers: input.suppliers,
      purchases: input.purchases,
      customers: input.customers,
      customerDebtMovements: input.customerDebtMovements,
    },
  };
  return JSON.stringify(snapshot, null, 2);
}

export function downloadLocalTenantBackupFile(input: {
  tenantUid: string;
  storeName: string;
  wines: WineItem[];
  customLists: CustomWineList[];
  posSales: PosSale[];
  suppliers: Supplier[];
  purchases: PurchaseRecord[];
  customers: Customer[];
  customerDebtMovements: CustomerDebtMovement[];
  mode?: "manual" | "auto_end_of_day";
}): boolean {
  if (typeof window === "undefined" || typeof document === "undefined") return false;
  try {
    const jsonStr = generateLocalTenantJsonSnapshot(input);
    const blob = new Blob([jsonStr], { type: "application/json;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const dateTag = new Date().toISOString().slice(0, 10);
    const safeStore = (input.storeName || "comercio").toLowerCase().replace(/[^a-z0-9_-]/g, "_");
    a.href = url;
    a.download = `cavascan_backup_${safeStore}_${dateTag}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    return true;
  } catch (err) {
    console.warn("Error downloading local backup file:", err);
    return false;
  }
}
