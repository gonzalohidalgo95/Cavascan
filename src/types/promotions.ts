export type PromotionType = 'combo' | 'product_qty' | 'winery_qty' | 'category_qty';

export type PromotionBenefitMode = 'percent' | 'fixed_unit_price';

export interface PromotionComboComponent {
  wineId: string;
  variantId: string;
  nombre: string;
  variantLabel: string;
  qty: number;
}

export interface PromotionTier {
  minQty: number;
  benefitMode: PromotionBenefitMode;
  value: number;
}

export interface PromotionRule {
  id: string;
  ownerId?: string;
  name: string;
  description: string;
  type: PromotionType;
  active: boolean;
  applyInPos: boolean;
  applyInCatalog: boolean;
  startsAt: string; // "" or YYYY-MM-DD
  endsAt: string;   // "" or YYYY-MM-DD
  comboBarcode: string;
  comboPrice: number;
  imageDataUrl: string;
  imageUrl: string;
  comboComponents: PromotionComboComponent[];
  targetWineIds: string[];
  targetWineries: string[];
  targetCategories: string[];
  tiers: PromotionTier[];
  createdAt: string;
  updatedAt: string;
}

export interface PublicCatalogPromotion {
  id: string;
  catalogId: string;
  ownerId: string;
  name: string;
  description: string;
  type: PromotionType;
  active: boolean;
  published: boolean;
  startsAt: string;
  endsAt: string;
  comboPrice: number;
  imageDataUrl: string;
  imageUrl: string;
  comboComponents: PromotionComboComponent[];
  targetWineIds: string[];
  targetWineries: string[];
  targetCategories: string[];
  tiers: PromotionTier[];
  updatedAt: string;
}
