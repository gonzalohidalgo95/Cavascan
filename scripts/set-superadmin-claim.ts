/**
 * Script administrativo local para asignar o revocar el Custom Claim `role: 'superadmin'`.
 *
 * Requisitos previos (se ejecuta fuera del navegador, con credenciales del operador):
 * 1. gcloud auth application-default login
 * 2. El operador debe contar con `roles/firebaseauth.admin` en el proyecto Firebase.
 *
 * Uso:
 *   npx tsx scripts/set-superadmin-claim.ts --email admin@tudominio.com
 *   npx tsx scripts/set-superadmin-claim.ts --uid <FIREBASE_UID>
 *   npx tsx scripts/set-superadmin-claim.ts --email admin@tudominio.com --revoke
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { getApp, getApps, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";

interface FirebaseAppletConfig {
  projectId: string;
}

function loadProjectId(): string {
  const fromEnv = process.env.FIREBASE_PROJECT_ID || process.env.VITE_FIREBASE_PROJECT_ID;
  if (fromEnv && fromEnv !== "remixed-project-id") {
    return fromEnv;
  }
  const configPath = resolve(process.cwd(), "firebase-applet-config.json");
  const parsed = JSON.parse(readFileSync(configPath, "utf8")) as FirebaseAppletConfig;
  if (!parsed.projectId || parsed.projectId === "remixed-project-id") {
    throw new Error("firebase-applet-config.json no contiene un projectId válido.");
  }
  return parsed.projectId;
}

function parseArgs(argv: string[]): { email?: string; uid?: string; revoke: boolean } {
  let email: string | undefined;
  let uid: string | undefined;
  let revoke = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--email" && argv[i + 1]) {
      email = argv[++i].trim();
    } else if (arg === "--uid" && argv[i + 1]) {
      uid = argv[++i].trim();
    } else if (arg === "--revoke") {
      revoke = true;
    }
  }
  return { email, uid, revoke };
}

async function main() {
  const { email, uid, revoke } = parseArgs(process.argv.slice(2));
  if (!email && !uid) {
    console.error(
      "Uso: npx tsx scripts/set-superadmin-claim.ts --email <correo> | --uid <uid> [--revoke]"
    );
    process.exit(1);
  }

  const projectId = loadProjectId();
  const app = getApps().length ? getApp() : initializeApp({ projectId });
  const auth = getAuth(app);

  const user = uid ? await auth.getUser(uid) : await auth.getUserByEmail(email!);
  const existingClaims = user.customClaims ?? {};
  const nextClaims: Record<string, unknown> = { ...existingClaims };

  if (revoke) {
    delete nextClaims.role;
  } else {
    nextClaims.role = "superadmin";
  }

  await auth.setCustomUserClaims(user.uid, nextClaims);
  await auth.revokeRefreshTokens(user.uid);

  console.log(
    revoke
      ? `Claim superadmin revocado para uid=${user.uid} (${user.email || "sin email"}).`
      : `Claim role='superadmin' asignado a uid=${user.uid} (${user.email || "sin email"}).`
  );
  console.log(
    "Importante: el usuario debe cerrar sesión y volver a iniciarla para renovar el ID Token."
  );
}

main().catch((err) => {
  console.error("Error al actualizar custom claims:", err instanceof Error ? err.message : err);
  process.exit(1);
});
