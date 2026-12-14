# Security Summary

## Reviewed Files
- `firestore.rules`
- `storage.rules`
- `firestore.indexes.json`
- `firebase-blueprint.json`
- `src/lib/saasStore.ts`
- `src/lib/firestoreStore.ts`
- `src/lib/importer/batchWriter.ts`

## Issues Resolved
1. **Cross-Tenant Overwrite & Missing Schema Validation on `/purchases/{purchaseId}`**:
   - The previous rule checked only `incoming().ownerId` on `create` and `update`, omitted `existing().ownerId` verification on `update`, and left `isValidPurchaseRecord` unused. An authenticated active tenant could overwrite another tenant's purchase document by supplying their own `ownerId`, or persist unvalidated fields.
   - Enforced `isValidPurchaseRecord` on `create` and locked `existing().ownerId` + `incoming().ownerId == existing().ownerId` + `incoming().id == existing().id` on `update`, allowing either a strictly typed partial payment-sync diff (`paidAmount`, `paymentStatus`, `paymentSchedule`, `updatedAt`) or a full validated record update with server-timestamp preservation/healing.

2. **Pending-Tenant Authorization Bypass in `isTenantActive(ownerId)`**:
   - `isTenantActive` previously allowed `status in ['active', 'pending']`, allowing newly registered unapproved accounts to read/write operational business collections directly through Firestore requests.
   - Restricted `isTenantActive` strictly to `status == 'active'`, keeping pre-activation self-provisioning (`saasTenants`, `comercios`, `users`, `planRequests`) independent.

3. **Broken Super-Admin & Owner Sync on `/saasTenants/{ownerUid}`**:
   - `compartirEnGlobal`, `maxArticulosImportacion`, and `maxEscriturasDia` were written by the application (`updateSaasTenantBySuperAdmin`, `updateComercioCompartirGlobal`) but missing from `isValidSaasTenant` and owner `affectedKeys()` allowlists, causing permission failures on tenant saves and global sharing toggles.
   - Added bounded validation for all three fields in `isValidSaasTenant`, disallowed non-zero import/write quota self-provisioning on initial `create`, and permitted `compartirEnGlobal` in active owner updates.

4. **Unvalidated Pricing & Supplier Fields in `/wines/{wineId}` Partial Updates**:
   - The secondary partial-update branch allowed modifying `costo`, `precioMayorista`, `markupMode`, `markupValue`, `wholesaleMarkupMode`, `wholesaleMarkupValue`, `supplierIds`, `supplierNames`, and `priceHistory` without type, range, or list-size enforcement.
   - Added explicit type, numeric-bound, enum, and list-size checks matching `isValidWineRecord`.

5. **Overlapping Wildcard Match Rule (`/{shiftCol}/{shiftId}` vs `/{tenantCol}/{docId}`)**:
   - Consolidated `cashShifts` and `arcaCashShifts` `create`/`update` rules inside `match /{tenantCol}/{docId}` and removed the redundant root wildcard block, resolving the rules linter error and reducing compiled bytecode size.

6. **Schema Blueprint Sync (`firebase-blueprint.json`)**:
   - Added `compartirEnGlobal`, `maxArticulosImportacion`, and `maxEscriturasDia` to `SaasTenant` and documented `SuperadminAuditLog` / `/superadminAuditLogs/{logId}`.

## Safeguards Verified
- Global default-deny fallback (`allow read, write: if false`) at database root and Storage root.
- Non-anonymous, verified-email gates on tenant operations and `superadmin` JWT custom-claim enforcement for platform/global moderation paths.
- Tenant isolation across legacy V1 collections and `comercios/{comercioId}` V2 subcollections (with Super-Admin blocked from private business subcollections).
- Storage limits enforcing `<= 2 MB` and `image/(jpeg|png|webp)` MIME restriction across `/catalogo/`, `/propuestas/{uid}/`, and `/comercios/{cid}/`.

## PoC Verification

### 1. Cross-Tenant Purchase Overwrite Blocked
- **Pre-fix Attack Vector**: User B (active verified tenant `uid_B`) calls `updateDoc(doc(db, 'purchases', 'pur_tenant_A'), { ownerId: 'uid_B', id: 'pur_tenant_A', total: 0 })`. Because the old rule only evaluated `canAccessTenant(incoming().ownerId)`, Firestore evaluated `canAccessTenant('uid_B') == true` and allowed overwriting Tenant A's invoice.
- **Post-fix Result**: Denied. `allow update` now requires `canAccessTenant(existing().ownerId)` and `incoming().ownerId == existing().ownerId`, causing evaluation against `existing().ownerId == 'uid_A'` to return `false` for User B.

### 2. Unapproved `pending` Tenant Operational Access Blocked
- **Pre-fix Attack Vector**: Newly signed-up verified user (`saasTenants/{uid}.status == 'pending'`) bypasses UI gates and directly writes to `/wines/{wineId}` or `/posSales/{saleId}`. Because `isTenantActive` accepted `'pending'`, writes succeeded before Super-Admin activation.
- **Post-fix Result**: Denied. `isTenantActive(ownerId)` requires `status == 'active'`, so direct reads/writes to operational collections fail with `PERMISSION_DENIED` until Super-Admin activates the tenant, while initial self-registration (`saasTenants`, `users`, `comercios`, `planRequests`) still succeeds.

### 3. Partial Wine Price Update Payload Injection Blocked
- **Pre-fix Attack Vector**: Active tenant member sends partial `updateDoc` on `/wines/{wineId}` modifying `costo: -500`, `markupMode: 'invalid'`, or an oversized `priceHistory` array (> 60 elements). Because the secondary partial-update branch only constrained `affectedKeys().hasOnly(...)` without checking types/bounds on those 9 keys, invalid records persisted.
- **Post-fix Result**: Denied. Every field in the partial-update allowlist now enforces numeric bounds (`0..1000000000`), valid enums (`['percent', 'fixed']`), list length caps (`<= 50` / `<= 60`), and `isValidWinePriceHistoryEntry` structure.

### 4. Overlapping Wildcard AST Lint & Bytecode Consolidation
- **Pre-fix Issue**: Running `npx eslint firestore.rules` exited with code `1` due to `@firebase/security-rules/no-redundant-matches` at `/{shiftCol}/{shiftId}` overlapping `/{tenantCol}/{docId}`.
- **Post-fix Result**: Consolidated into `/{tenantCol}/{docId}`; `npx eslint firestore.rules` passes with `0` errors and `0` warnings, and compiled rules deploy cleanly within the 256 KB bytecode limit.

---

# Feature & Persistence Context
- **Automated & Manual Local JSON Backups (`src/lib/localBackupSync.ts`, `BackupRecoveryModal.tsx`)**: Bundles inventory, ERP records, customers, and sales into structured daily and on-demand JSON snapshots.
- **PWA Desktop Installation for Public Catalog (`src/components/PublicCatalogView.tsx`, `usePWAInstall.ts`)**: Automatic `beforeinstallprompt` installability banner and responsive install button.
- **Dynamic Bodega / Marca Labeling (`src/types/wine.ts`, `ManualArticleView.tsx`, `WineDetailModal.tsx`)**: Switches dynamically between **Bodega** (wines) and **Marca** (other categories).
