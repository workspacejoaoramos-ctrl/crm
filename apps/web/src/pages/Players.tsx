import { useState } from "react";
import { useNavigate } from "react-router";
import type { PlayerRow } from "../lib/api";
import { useApi, useBrand } from "../lib/hooks";
import { RG_LABELS, fmtAgo, fmtMoney, fmtNum, tzLabel } from "../lib/labels";

export function PlayersPage() {
  const brand = useBrand();
  const navigate = useNavigate();
  const [q, setQ] = useState("");
  const [query, setQuery] = useState("");
  const { data, loading } = useApi<PlayerRow[]>(`/brands/${brand}/players?q=${encodeURIComponent(query)}&limit=100`);

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Jugadores</h1>
          <p>Perfil, consentimientos, segmentos y cada mensaje enviado o bloqueado. Los datos de contacto se muestran enmascarados.</p>
        </div>
      </div>
      <form
        className="row"
        style={{ marginBottom: 14 }}
        onSubmit={(e) => {
          e.preventDefault();
          setQuery(q.trim());
        }}
      >
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar por ID del jugador, por ejemplo sim-000123" style={{ width: 380 }} aria-label="Buscar jugador" />
        <button className="btn" type="submit">Buscar</button>
      </form>
      <div className="panel">
        {loading && !data ? (
          <div className="empty">Cargando…</div>
        ) : !data?.length ? (
          <div className="empty">
            <h3>Ningún jugador coincide</h3>
            <p>Busca por el ID que usa la plataforma de la operación. Sin datos reales, genera jugadores con el simulador.</p>
          </div>
        ) : (
          <table className="data">
            <thead>
              <tr>
                <th>Jugador</th>
                <th>Juego responsable</th>
                <th className="num">Depósitos</th>
                <th className="num">Total depositado</th>
                <th className="num">Última sesión</th>
              </tr>
            </thead>
            <tbody>
              {data.map((p) => (
                <tr key={p.id} className="link" onClick={() => navigate(`/jugadores/${encodeURIComponent(p.externalId)}`)}>
                  <td className="title-cell">
                    <strong>{p.externalId}</strong>
                    <span>{[tzLabel(p.timezone) && `Zona ${tzLabel(p.timezone)}`, p.tags.join(", ")].filter(Boolean).join(", ")}</span>
                  </td>
                  <td>{p.rgStatus === "none" ? <span className="muted">{RG_LABELS.none}</span> : <span className="badge badge-danger">{RG_LABELS[p.rgStatus]}</span>}</td>
                  <td className="num">{fmtNum(p.depositCount)}</td>
                  <td className="num">{fmtMoney(p.depositTotal)}</td>
                  <td className="num muted">{fmtAgo(p.lastLoginAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
