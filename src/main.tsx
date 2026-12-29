import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { App } from "./App";
import { AuthProvider } from "./lib/auth";
import { ToastProvider } from "./components/toast";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { recoverControlOnBoot, resumeUploadsOnBoot } from "./sos/vigilance";
import "./index.css";

// Un contrôle interrompu est recherché tout de suite, sans attendre le serveur.
void recoverControlOnBoot();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ErrorBoundary>
      <BrowserRouter>
        <ToastProvider>
          <AuthProvider>
            <App />
          </AuthProvider>
        </ToastProvider>
      </BrowserRouter>
    </ErrorBoundary>
  </StrictMode>,
);

// Des segments audio d'un SOS précédent attendent peut-être le réseau.
if ("requestIdleCallback" in window) requestIdleCallback(() => resumeUploadsOnBoot());
else setTimeout(resumeUploadsOnBoot, 1500);
