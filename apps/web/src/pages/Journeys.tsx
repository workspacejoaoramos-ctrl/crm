import { useState } from "react";
import { useNavigate } from "react-router";
import { api, type JourneySummary } from "../lib/api";
import { useApi, useBrand } from "../lib/hooks";
import { JOURNEY_STATUS, fmtAgo, fmtNum } from "../lib/labels";

const TRIGGER_LABEL: Record<string, string> = {
  trigger_event: "Por evento",
  trigger_segment_entry: "Entrada a segmento",
  trigger_schedule: "Programada",
};

/** Starting points so a new journey never opens on an empty canvas. */
const TEMPLATES = {
  blank: { name: "Jornada sin título", graph: { nodes: [{ id: "trigger", type: "trigger_event", position: { x: 0, y: 0 }, config: { eventType: "" } }], edges: [] } },
  welcome: {
    name: "Bienvenida: primer depósito",
    graph: {
      nodes: [
        { id: "trigger", type: "trigger_event", position: { x: 0, y: 0 }, config: { eventType: "player_registered" } },
        { id: "email", type: "send_email", position: { x: 0, y: 150 }, config: { category: "marketing", subject: "¡Bienvenido, {{ player.firstName }}!", text: "Gracias por registrarte. Tu primer depósito tiene un regalo esperándote." } },
        { id: "wait", type: "wait_event", position: { x: 0, y: 300 }, config: { eventType: "deposit", timeoutHours: 48 } },
        { id: "goal", type: "goal", position: { x: -170, y: 460 }, config: { name: "Primer depósito" } },
        { id: "sms", type: "send_sms", position: { x: 170, y: 460 }, config: { category: "marketing", text: "{{ player.firstName }}, tu regalo de bienvenida vence pronto." } },
      ],
      edges: [
        { id: "e1", source: "trigger", sourcePort: "next", target: "email" },
        { id: "e2", source: "email", sourcePort: "next", target: "wait" },
        { id: "e3", source: "wait", sourcePort: "event", target: "goal" },
        { id: "e4", source: "wait", sourcePort: "timeout", target: "sms" },
      ],
    },
    settings: { reentry: "once", goal: { eventType: "deposit", windowDays: 7 } },
  },
};

export function JourneysPage() {
  const brand = useBrand();
  const navigate = useNavigate();
  const { data, error, loading } = useApi<JourneySummary[]>(`/brands/${brand}/journeys`, { pollMs: 10_000 });
  const [creating, setCreating] = useState(false);

  async function create(kind: keyof typeof TEMPLATES) {
    setCreating(true);
    try {
      const t = TEMPLATES[kind];
      const name = `${t.name} ${new Date().toLocaleDateString("es-MX", { day: "numeric", month: "short" })}`;
      const { id } = await api<{ id: number }>(`/brands/${brand}/journeys`, { method: "POST", body: { name, graph: t.graph, settings: "settings" in t ? t.settings : undefined } });
      navigate(`/jornadas/${id}`);
    } finally {
      setCreating(false);
    }
  }

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Jornadas</h1>
          <p>Flujos automáticos que reaccionan a lo que hace cada jugador. Todo envío pasa por las reglas de cumplimiento de la marca.</p>
        </div>
        <div className="row">
          <button className="btn" disabled={creating} onClick={() => create("welcome")}>
            Usar plantilla de bienvenida
          </button>
          <button className="btn btn-primary" disabled={creating} onClick={() => create("blank")}>
            Nueva jornada
          </button>
        </div>
      </div>

      {error && <div className="notice notice-danger">{error.message}</div>}
      <div className="panel">
        {loading && !data ? (
          <div className="empty">Cargando jornadas…</div>
        ) : !data?.length ? (
          <div className="empty">
            <h3>Todavía no hay jornadas</h3>
            <p>Empieza con la plantilla de bienvenida: un email al registrarse, espera del primer depósito y un SMS de recordatorio.</p>
            <button className="btn btn-primary" onClick={() => create("welcome")}>
              Crear desde la plantilla
            </button>
          </div>
        ) : (
          <table className="data">
            <thead>
              <tr>
                <th>Jornada</th>
                <th>Estado</th>
                <th>Disparador</th>
                <th className="num">Entraron</th>
                <th className="num">En curso</th>
                <th className="num">Convirtieron</th>
                <th className="num">Modificada</th>
              </tr>
            </thead>
            <tbody>
              {data.map((j) => (
                <tr key={j.id} className="link" onClick={() => navigate(`/jornadas/${j.id}`)}>
                  <td className="title-cell">
                    <strong>{j.name}</strong>
                    <span>{j.activeVersion ? `Versión ${j.activeVersion} publicada` : "Nunca publicada"}</span>
                  </td>
                  <td>
                    <span className={`badge badge-${j.status}`}>{JOURNEY_STATUS[j.status]}</span>
                  </td>
                  <td>{j.triggerType ? TRIGGER_LABEL[j.triggerType] : "—"}</td>
                  <td className="num">{fmtNum(j.entered)}</td>
                  <td className="num">{fmtNum(j.running)}</td>
                  <td className="num">
                    {fmtNum(j.converted)}
                    {j.entered > 0 && <span className="muted"> ({Math.round((j.converted / j.entered) * 100)}%)</span>}
                  </td>
                  <td className="num muted">{fmtAgo(j.updatedAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
