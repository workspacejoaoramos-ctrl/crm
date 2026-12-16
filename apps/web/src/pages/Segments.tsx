import { useNavigate } from "react-router";
import type { SegmentSummary } from "../lib/api";
import { useApi, useBrand } from "../lib/hooks";
import { fmtAgo, fmtNum } from "../lib/labels";

export function SegmentsPage() {
  const brand = useBrand();
  const navigate = useNavigate();
  const { data, loading, error } = useApi<SegmentSummary[]>(`/brands/${brand}/segments`);

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Segmentos</h1>
          <p>Grupos de jugadores definidos por perfil y actividad. Se recalculan solos y pueden disparar jornadas.</p>
        </div>
        <button className="btn btn-primary" onClick={() => navigate("/segmentos/nuevo")}>Nuevo segmento</button>
      </div>
      {error && <div className="notice notice-danger">{error.message}</div>}
      <div className="panel">
        {loading && !data ? (
          <div className="empty">Cargando segmentos…</div>
        ) : !data?.length ? (
          <div className="empty">
            <h3>Todavía no hay segmentos</h3>
            <p>Por ejemplo: jugadores que depositaron en los últimos 30 días pero no apostaron en la última semana.</p>
            <button className="btn btn-primary" onClick={() => navigate("/segmentos/nuevo")}>Crear segmento</button>
          </div>
        ) : (
          <table className="data">
            <thead>
              <tr>
                <th>Segmento</th>
                <th className="num">Jugadores</th>
                <th className="num">Calculado</th>
              </tr>
            </thead>
            <tbody>
              {data.map((s) => (
                <tr key={s.id} className="link" onClick={() => navigate(`/segmentos/${s.id}`)}>
                  <td className="title-cell">
                    <strong>{s.name}</strong>
                    {s.description && <span>{s.description}</span>}
                  </td>
                  <td className="num">{fmtNum(s.memberCount)}</td>
                  <td className="num muted">{fmtAgo(s.lastComputedAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
