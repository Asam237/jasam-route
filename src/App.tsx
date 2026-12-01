import { lazy, Suspense, useEffect } from "react";
import { Route, Routes, useLocation } from "react-router-dom";
import { Layout } from "./components/Layout";
import { RequireRole } from "./components/RequireRole";
import Home from "./routes/Home";
import InfractionPage from "./routes/Infraction";

const Vigilance = lazy(() => import("./routes/Vigilance"));
const SosStatus = lazy(() => import("./routes/SosStatus"));
const HistoryPage = lazy(() => import("./routes/History"));
const Login = lazy(() => import("./routes/Login"));
const FinishLogin = lazy(() => import("./routes/FinishLogin"));
const Profile = lazy(() => import("./routes/Profile"));
const InstallGuide = lazy(() => import("./routes/InstallGuide"));
const LawyerDashboard = lazy(() => import("./routes/lawyer/Dashboard"));
const LawyerCase = lazy(() => import("./routes/lawyer/Case"));
const Admin = lazy(() => import("./routes/admin/Admin"));
const NotFound = lazy(() => import("./routes/NotFound"));

function ScrollToTop() {
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [pathname]);
  return null;
}

export function App() {
  return (
    <>
      <ScrollToTop />
      <Routes>
        <Route
          path="/vigilance"
          element={
            <Suspense fallback={<div className="min-h-dvh bg-black" />}>
              <Vigilance />
            </Suspense>
          }
        />
        <Route element={<Layout />}>
          <Route index element={<Home />} />
          <Route path="infraction/:slug" element={<InfractionPage />} />
          <Route path="sos/:id" element={<SosStatus />} />
          <Route path="historique" element={<HistoryPage />} />
          <Route path="connexion" element={<Login />} />
          <Route path="connexion/fin" element={<FinishLogin />} />
          <Route path="profil" element={<Profile />} />
          <Route path="installer" element={<InstallGuide />} />
          <Route
            path="avocat"
            element={
              <RequireRole roles={["lawyer", "admin"]}>
                <LawyerDashboard />
              </RequireRole>
            }
          />
          <Route
            path="avocat/dossier/:id"
            element={
              <RequireRole roles={["lawyer", "admin"]}>
                <LawyerCase />
              </RequireRole>
            }
          />
          <Route
            path="admin"
            element={
              <RequireRole roles={["admin"]}>
                <Admin />
              </RequireRole>
            }
          />
          <Route path="*" element={<NotFound />} />
        </Route>
      </Routes>
    </>
  );
}
