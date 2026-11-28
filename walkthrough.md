# Security Summary

## Hardened Controls Implemented
1. **Backend Authentication, Rate Limiting, SSRF Protection & Headers (`server/security.ts`, `server.ts`, `src/lib/authFetch.ts`)**:
   - All `/api/*` endpoints (except `/api/health`) require a verified Firebase ID token (`Authorization: Bearer <token>`) checked via Google public RS256 certificates (`verifyFirebaseIdToken`, verified `email_verified == true`), plus sliding-window per-UID and per-IP rate limiting.
   - Server-side external fetches (`image-proxy`, URL shorteners) validate public DNS/IPs to block private/loopback/link-local SSRF targets, validate redirect hops (`safePublicFetch`), and enforce a 5 MB response buffer cap (`readResponseBufferWithLimit`).
   - Disabled `x-powered-by`, added HTTP security headers (`X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`), and capped incoming base64 image payloads.
2. **Account Approval Gate & Live Employee Access Control (`src/types/saas.ts`, `src/lib/saasStore.ts`, `src/App.tsx`, `src/components/SuperAdminView.tsx`)**:
   - New non-Super-Admin owner registrations default to `status: "pending"` with `0` quotas and disabled module flags, showing a calm **"Cuenta pendiente de aprobación"** screen with an inline plan/activation request form (`createPlanRequest`) until approved by the Super-Admin in `SuperAdminView`.
   - Active employee sessions subscribe in real time (`subscribeCurrentEmployeeLink`) so pausing or removing an employee takes effect immediately across open sessions.
   - Removed the synthetic `vis_demo_1` seed entry from `SuperAdminView`.
3. **Database Rules Hardening & Immutable Audit Logs (`firestore.rules`, `firebase-blueprint.json`, `src/lib/auditLogStore.ts`)**:
   - Enforced `isTenantActive(ownerId)` across operational tenant collections (`get`/`create`/`update`/`delete`) and `/pedidos_web` (never inside `allow list` queries).
   - Locked non-Super-Admin `/saasTenants/{ownerUid}` self-registration to `status == 'pending'`, zero quotas, and `false` module flags; enforced ±1 ARS arithmetic consistency (`total` vs `subtotal + shippingCost`) on `/pedidos_web`.
   - Added append-only `/auditLogs/{logId}` (`allow update, delete: if false`) with owner/super-admin visibility inside the **"Auditoría y Seguridad"** tab of `BackupRecoveryModal`.
4. **Public Checkout Anti-Spam, Safe Excel Migration, App Check & Performance (`src/components/PublicCatalogView.tsx`, `src/lib/exportUtils.ts`, `src/hooks/useListImport.ts`, `src/lib/firebase.ts`, `src/App.tsx`)**:
   - Replaced vulnerable `xlsx` dependency with `exceljs` (`package.json`, `exportUtils.ts`, `useListImport.ts`) with bounded 12 MB / 2,500-row limits.
   - Added silent honeypot field, 1,200 ms checkout dwell check, and 15 s per-catalog `localStorage` cooldown in `PublicCatalogView.tsx`.
   - Wired optional Firebase App Check (`VITE_FIREBASE_APPCHECK_SITE_KEY`), silent daily & pre-import automatic cloud backups (`createCloudBackupSnapshot`), and `React.lazy` + `<Suspense>` code splitting across heavy admin tabs.

## PoC Verification
- **Firestore Security Rules ESLint (`npx eslint firestore.rules`)**: Exited with code `0` and zero warnings/errors.
- **Firestore Rules Deployment (`fax.DeployRules`)**: Succeeded and deployed updated `firestore.rules` to project `registro-diario-512021` (`ai-studio-cavascanescnerei-c766f288-1f2f-40e4-8fa8-26b8b6eaacc5`).
- **Production Build (`compile_applet`)**: Succeeded (`npm run build`).
- **TypeScript Verification (`lint_applet`)**: Exited with code `0` (`tsc --noEmit`).
- **Dependency Audit (`bun audit`)**: Verified `xlsx` removed from `package.json` and replaced by `exceljs`; remaining reported transitive advisories reside inside upstream `firebase`/`vite-plugin-pwa`/`eslint`/`exceljs` tooling chains.
- **Security Spec & Rules Test Vectors (`security_spec.md`, `firestore.rules.test.ts`)**: Documented invariants 13–17 and Dirty Dozen payloads 25–28 / vectors 37–40 (pending/suspended write denial, self-activation block, immutable audit log deletion block, and web order total tampering denial).
