/**
 * Firebase Configuration Service (`src/services/firebaseConfig.ts`)
 * Re-exports the single shared Firebase app/Firestore/Auth instances from `../lib/firebase`
 * so background sync and UI never instantiate conflicting Firestore clients.
 */

export { db, auth, googleProvider } from "../lib/firebase";
