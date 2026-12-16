import { useState } from "react";
import { useNavigate } from "react-router";
import { api, type JourneySummary } from "../lib/api";
import { useApi, useBrand } from "../lib/hooks";
import { fmtAgo, fmtNum, journeyStatusLabel } from "../lib/labels";
import { intlLocale, t, tMaybe } from "../i18n";

/**
 * Starting points so a new journey never opens on an empty canvas. Message texts stay in es-MX:
 * they go to players in Mexico, whatever language the analyst uses.
 */
const TEMPLATES = {
  blank: { name: () => t("journeys.untitled"), graph: { nodes: [{ id: "trigger", type: "trigger_event", position: { x: 0, y: 0 }, config: { eventType: "" } }], edges: [] } },
  welcome: {
    name: () => t("journeys.welcomeName"),
    graph: {
      nodes: [
        { id: "trigger", type: "trigger_event", position: { x: 0, y: 0 }, config: { eventType: "player_registered" } },
        { id: "email", type: "send_email", position: { x: 0, y: 150 }, config: { category: "marketing", subject: "¡Bienvenido, {{ player.firstName }}!", text: "Gracias por registrarte. Tu primer depósito tiene un regalo esperándote." } },
        { id: "wait", type: "wait_event", position: { x: 0, y: 300 }, config: { eventType: "deposit", timeoutHours: 48 } },
        { id: "goal", type: "goal", position: { x: -170, y: 460 }, config: { name: "primer_deposito" } },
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
      const tpl = TEMPLATES[kind];
      const name = `${tpl.name()} ${new Date().toLocaleDateString(intlLocale(), { day: "numeric", month: "short" })}`;
      const { id } = await api<{ id: number }>(`/brands/${brand}/journeys`, { method: "POST", body: { name, graph: tpl.graph, settings: "settings" in tpl ? tpl.settings : undefined } });
      navigate(`/jornadas/${id}`);
    } finally {
      setCreating(false);
    }
  }

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>{t("journeys.title")}</h1>
          <p>{t("journeys.intro")}</p>
        </div>
        <div className="row">
          <button className="btn" disabled={creating} onClick={() => create("welcome")}>
            {t("journeys.useTemplate")}
          </button>
          <button className="btn btn-primary" disabled={creating} onClick={() => create("blank")}>
            {t("journeys.new")}
          </button>
        </div>
      </div>

      {error && <div className="notice notice-danger">{error.message}</div>}
      <div className="panel">
        {loading && !data ? (
          <div className="empty">{t("journeys.loading")}</div>
        ) : !data?.length ? (
          <div className="empty">
            <h3>{t("journeys.emptyTitle")}</h3>
            <p>{t("journeys.emptyText")}</p>
            <button className="btn btn-primary" onClick={() => create("welcome")}>
              {t("journeys.createFromTemplate")}
            </button>
          </div>
        ) : (
          <table className="data">
            <thead>
              <tr>
                <th>{t("journeys.colJourney")}</th>
                <th>{t("journeys.colStatus")}</th>
                <th>{t("journeys.colTrigger")}</th>
                <th className="num">{t("journeys.colEntered")}</th>
                <th className="num">{t("journeys.colRunning")}</th>
                <th className="num">{t("journeys.colConverted")}</th>
                <th className="num">{t("journeys.colUpdated")}</th>
              </tr>
            </thead>
            <tbody>
              {data.map((j) => (
                <tr key={j.id} className="link" onClick={() => navigate(`/jornadas/${j.id}`)}>
                  <td className="title-cell">
                    <strong>{j.name}</strong>
                    <span>{j.activeVersion ? t("journeys.versionPublished", { v: j.activeVersion }) : t("journeys.neverPublished")}</span>
                  </td>
                  <td>
                    <span className={`badge badge-${j.status}`}>{journeyStatusLabel(j.status)}</span>
                  </td>
                  <td>{(j.triggerType && tMaybe(`journeys.${j.triggerType}`)) || "—"}</td>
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
