// Aucun import Firebase ici : ce module est chargé par l'écran d'accueil, qui doit rester léger.

const env = import.meta.env;

export const firebaseConfig = {
  apiKey: env.VITE_FIREBASE_API_KEY as string | undefined,
  authDomain: env.VITE_FIREBASE_AUTH_DOMAIN as string | undefined,
  projectId: env.VITE_FIREBASE_PROJECT_ID as string | undefined,
  storageBucket: env.VITE_FIREBASE_STORAGE_BUCKET as string | undefined,
  messagingSenderId: env.VITE_FIREBASE_MESSAGING_SENDER_ID as string | undefined,
  appId: env.VITE_FIREBASE_APP_ID as string | undefined,
};

export const useEmulators = env.VITE_USE_EMULATORS === "true";

export const firebaseConfigured = Boolean(
  firebaseConfig.apiKey && firebaseConfig.projectId && firebaseConfig.storageBucket && firebaseConfig.appId,
);

export const functionsRegion = (env.VITE_FUNCTIONS_REGION as string | undefined) || "europe-west1";
export const appCheckSiteKey = env.VITE_APPCHECK_SITE_KEY as string | undefined;

/** URL publique de la base d'infractions publiée par l'admin. */
export function publishedInfractionsUrl(): string | null {
  if (!firebaseConfigured) return null;
  const path = encodeURIComponent("public/infractions.json");
  const base = useEmulators
    ? `http://127.0.0.1:9199/v0/b/${firebaseConfig.storageBucket}/o/`
    : `https://firebasestorage.googleapis.com/v0/b/${firebaseConfig.storageBucket}/o/`;
  return `${base}${path}?alt=media`;
}
