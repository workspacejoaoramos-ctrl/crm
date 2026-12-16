import "@fontsource-variable/roboto";
import "@xyflow/react/dist/style.css";
import "./styles.css";
import { StrictMode, Suspense, lazy, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { createBrowserRouter, NavLink, Navigate, Outlet, RouterProvider } from "react-router";
import { api, type Brand } from "./lib/api";
import { BrandContext } from "./lib/hooks";
import { LOCALES, LOCALE_EVENT, getLocale, setLocale, t, type Key, type Locale } from "./i18n";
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

  const [collapsed, setCollapsed] = useState(() => localStorage.getItem("crm.menu") === "collapsed");
  const toggle = () => {
    localStorage.setItem("crm.menu", collapsed ? "open" : "collapsed");
    setCollapsed(!collapsed);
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
      <div className={`shell${collapsed ? " collapsed" : ""}`}>
        <header className="topbar">
          <button className="topbar-burger" onClick={toggle} aria-label={t("nav.toggleMenu")} aria-pressed={!collapsed}>
            <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2 4h12M2 8h12M2 12h12" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>
          </button>
          <div className="wordmark">
            <span className="wordmark-mark" aria-hidden="true" />
            CRM
          </div>
          <label className="topbar-select">
            <span>{t("nav.brandPicker")}</span>
            <select value={brand} onChange={(e) => setBrand(e.target.value)}>
              {brands.map((b) => (
                <option key={b.id} value={b.id}>{b.name}</option>
              ))}
            </select>
          </label>
          <span className="grow" />
          <span className="topbar-note">{t("nav.foot")}</span>
          <label className="topbar-select">
            <span>{t("nav.language")}</span>
            <select value={getLocale()} onChange={(e) => setLocale(e.target.value as Locale)}>
              {LOCALES.map((l) => (
                <option key={l.id} value={l.id}>{l.label}</option>
              ))}
            </select>
          </label>
          <span className="avatar" title={t("nav.user")}>AD</span>
        </header>
        <aside className="rail">
          <nav aria-label={t("nav.main")}>
            {MENU.map((section) => (
              <div key={section.title} className="rail-section">
                <div className="rail-title">{t(section.title)}</div>
                {section.items.map((item) => (
                  <NavLink key={item.to} to={item.to} title={t(item.label)}>
                    <svg viewBox="0 0 16 16" aria-hidden="true"><path d={item.icon} /></svg>
                    <span>{t(item.label)}</span>
                  </NavLink>
                ))}
              </div>
            ))}
          </nav>
        </aside>
        <main className={`main${fullBleed ? " main-bleed" : ""}`}>{content}</main>
      </div>
    </BrandContext.Provider>
  );
}

/** Side menu, grouped the way campaign tools usually are: engagement, players, reports, settings. */
const MENU: { title: Key; items: { to: string; label: Key; icon: string }[] }[] = [
  {
    title: "nav.sectionEngagement",
    items: [
      { to: "/jornadas", label: "nav.journeys", icon: "M2 3h4v3H2zM10 10h4v3h-4zM4 6v3h8v1M10 3h4v3h-4zM12 6v1" },
      { to: "/segmentos", label: "nav.segments", icon: "M8 2a6 6 0 1 0 6 6H8z M10 1.5A5 5 0 0 1 14.5 6H10z" },
    ],
  },
  { title: "nav.sectionPlayers", items: [{ to: "/jugadores", label: "nav.players", icon: "M8 8a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm-5 6c0-3 2.2-4.5 5-4.5s5 1.5 5 4.5" }] },
  { title: "nav.sectionReports", items: [{ to: "/actividad", label: "nav.sends", icon: "M2 14V2m0 12h12M5 11V8m3 3V5m3 6V7" }] },
  { title: "nav.sectionSettings", items: [{ to: "/configuracion", label: "nav.brand", icon: "M8 1.5 13.5 4v4c0 3.2-2.4 5.6-5.5 6.5C4.9 13.6 2.5 11.2 2.5 8V4z M5.5 8l2 2 3-3.5" }] },
];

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
