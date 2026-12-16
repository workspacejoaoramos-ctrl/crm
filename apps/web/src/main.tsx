import "@fontsource-variable/schibsted-grotesk";
import "@xyflow/react/dist/style.css";
import "./styles.css";
import { StrictMode, Suspense, lazy, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { createBrowserRouter, NavLink, Navigate, Outlet, RouterProvider } from "react-router";
import { api, type Brand } from "./lib/api";
import { BrandContext } from "./lib/hooks";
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
      <div className="notice notice-danger">No se pudo conectar con la API: {error}. Revisa que el servicio esté en marcha.</div>
    </div>
  ) : brand ? (
    <Outlet />
  ) : (
    <div className="page muted">Cargando…</div>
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
              <label htmlFor="brand">Marca</label>
              <select id="brand" value={brand} onChange={(e) => setBrand(e.target.value)}>
                {brands.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </div>
            <nav aria-label="Principal">
              <NavLink to="/jornadas">Jornadas</NavLink>
              <NavLink to="/segmentos">Segmentos</NavLink>
              <NavLink to="/jugadores">Jugadores</NavLink>
              <NavLink to="/actividad">Envíos</NavLink>
              <NavLink to="/configuracion">Marca y cumplimiento</NavLink>
            </nav>
            <div className="rail-foot">Datos simulados. Sin conexión con la plataforma de la operación.</div>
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
  { element: <Shell fullBleed />, children: [{ path: "jornadas/:id", element: <Suspense fallback={<div className="page muted">Cargando editor…</div>}><JourneyEditor /></Suspense> }] },
]);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <RouterProvider router={router} />
  </StrictMode>,
);
