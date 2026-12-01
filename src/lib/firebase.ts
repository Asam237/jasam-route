import { initializeApp, type FirebaseApp } from "firebase/app";
import { connectAuthEmulator, getAuth, type Auth } from "firebase/auth";
import {
  connectFirestoreEmulator,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  memoryLocalCache,
  type Firestore,
} from "firebase/firestore";
import { connectStorageEmulator, getStorage, type FirebaseStorage } from "firebase/storage";
import { connectFunctionsEmulator, getFunctions, type Functions } from "firebase/functions";
import { initializeAppCheck, ReCaptchaEnterpriseProvider } from "firebase/app-check";
import { appCheckSiteKey, firebaseConfig, firebaseConfigured, functionsRegion, useEmulators } from "./config";

export class FirebaseNotConfiguredError extends Error {
  constructor() {
    super("Firebase n'est pas configuré (variables VITE_FIREBASE_* manquantes).");
    this.name = "FirebaseNotConfiguredError";
  }
}

interface Services {
  app: FirebaseApp;
  auth: Auth;
  db: Firestore;
  storage: FirebaseStorage;
  functions: Functions;
}

let services: Services | null = null;

function supportsPersistence(): boolean {
  try {
    return typeof indexedDB !== "undefined";
  } catch {
    return false;
  }
}

export function fb(): Services {
  if (services) return services;
  if (!firebaseConfigured) throw new FirebaseNotConfiguredError();

  const app = initializeApp(firebaseConfig);

  if (appCheckSiteKey && !useEmulators) {
    initializeAppCheck(app, {
      provider: new ReCaptchaEnterpriseProvider(appCheckSiteKey),
      isTokenAutoRefreshEnabled: true,
    });
  }

  const auth = getAuth(app);
  auth.languageCode = "fr";

  const db = initializeFirestore(app, {
    localCache: supportsPersistence()
      ? persistentLocalCache({ tabManager: persistentMultipleTabManager() })
      : memoryLocalCache(),
  });
  const storage = getStorage(app);
  const functions = getFunctions(app, functionsRegion);

  if (useEmulators) {
    connectAuthEmulator(auth, "http://127.0.0.1:9099", { disableWarnings: true });
    connectFirestoreEmulator(db, "127.0.0.1", 8080);
    connectStorageEmulator(storage, "127.0.0.1", 9199);
    connectFunctionsEmulator(functions, "127.0.0.1", 5001);
  }

  services = { app, auth, db, storage, functions };
  return services;
}
