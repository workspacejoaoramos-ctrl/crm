import "@fontsource-variable/schibsted-grotesk";
import "@xyflow/react/dist/style.css";
import "./styles.css";
import { StrictMode, Suspense, lazy, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { createBrowserRouter, NavLink, Navigate, Outlet, RouterProvider } from "react-router";
import { api, type Brand } from "./lib/api";
import { BrandContext } from "./lib/hooks";
import { LOCALES, LOCALE_EVENT, getLocale, setLocale, t, type Locale } from "./i18n";
import { JourneysPage } from "./pages/Journeys";
import { SegmentsPage } from "./pages/Segments";
import { SegmentEditor } from "./pages/SegmentEditor";
import { PlayersPage } from "./pages/Players";
import { PlayerPage } from "./pages/Player";
import { SettingsPage } from "./pages/Settings";
import { ActivityPage } from "./pages/Activity";

// The flow editor (React Flow) is the heaviest screen; load it only when opened.
const JourneyEditor = lazy(() => import("./pages/JourneyEditor").then((m) => ({ default: m.JourneyEditor })));

function Shell({ fullBleed = false }: { fullBleed?: boolean }) {
  const [brands, setBrands] = useState<Brand[]>([]);
  const [brand, setBrandState] = useState(() => localStorage.getItem("crm.brand") ?? "");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<Brand[]>("/brands")
      .then((b) => {
        setBrands(b);
        if (!b.some((x) => x.id === brand) && b[0]) setBrand(b[0].id);
      })
      .catch((e: Error) => setError(e.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const setBrand = (b: string) => {
    localStorage.setItem("crm.brand", b);
    setBrandState(b);
  };

  const content = error ? (
    <div className="page">
      <div className="notice notice-danger">{t("nav.apiError", { error })}</div>
    </div>
  ) : brand ? (
    <Outlet />
  ) : (
    <div className="page muted">{t("common.loading")}</div>
  );

  return (
    <BrandContext.Provider value={{ brand, setBrand }}>
      {fullBleed ? (
        content
      ) : (
        <div className="shell">
          <aside className="rail">
            <div className="wordmark">
              <span className="wordmark-mark" aria-hidden="true" />
              CRM
            </div>
            <div className="brand-picker">
              <label htmlFor="brand">{t("nav.brandPicker")}</label>
              <select id="brand" value={brand} onChange={(e) => setBrand(e.target.value)}>
                {brands.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </div>
            <nav aria-label={t("nav.main")}>
              <NavLink to="/jornadas">{t("nav.journeys")}</NavLink>
              <NavLink to="/segmentos">{t("nav.segments")}</NavLink>
              <NavLink to="/jugadores">{t("nav.players")}</NavLink>
              <NavLink to="/actividad">{t("nav.sends")}</NavLink>
              <NavLink to="/configuracion">{t("nav.brand")}</NavLink>
            </nav>
            <div className="rail-foot">
              <label className="lang-picker">
                <span>{t("nav.language")}</span>
                <select value={getLocale()} onChange={(e) => setLocale(e.target.value as Locale)}>
                  {LOCALES.map((l) => (
                    <option key={l.id} value={l.id}>{l.label}</option>
                  ))}
                </select>
              </label>
              {t("nav.foot")}
            </div>
          </aside>
          <main className="main">{content}</main>
        </div>
      )}
    </BrandContext.Provider>
  );
}

const router = createBrowserRouter([
  {
    element: <Shell />,
    children: [
      { index: true, element: <Navigate to="/jornadas" replace /> },
      { path: "jornadas", element: <JourneysPage /> },
      { path: "segmentos", element: <SegmentsPage /> },
      { path: "segmentos/:id", element: <SegmentEditor /> },
      { path: "jugadores", element: <PlayersPage /> },
      { path: "jugadores/:externalId", element: <PlayerPage /> },
      { path: "actividad", element: <ActivityPage /> },
      { path: "configuracion", element: <SettingsPage /> },
    ],
  },
  { element: <Shell fullBleed />, children: [{ path: "jornadas/:id", element: <Suspense fallback={<div className="page muted">{t("editor.loadingEditor")}</div>}><JourneyEditor /></Suspense> }] },
]);

/** Changing the language remounts the app so every screen re-renders in the new one. */
function Root() {
  const [locale, setLoc] = useState(getLocale());
  useEffect(() => {
    const on = () => setLoc(getLocale());
    window.addEventListener(LOCALE_EVENT, on);
    return () => window.removeEventListener(LOCALE_EVENT, on);
  }, []);
  return <RouterProvider key={locale} router={router} />;
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Root />
  </StrictMode>,
);
