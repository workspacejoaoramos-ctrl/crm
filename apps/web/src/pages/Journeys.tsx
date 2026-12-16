import { useMemo, useState } from "react";
import { Link, useNavigate } from "react-router";
import { api, type JourneySummary, type SegmentSummary } from "../lib/api";
import { useApi, useBrand } from "../lib/hooks";
import { fmtDate, fmtNum, journeyStatusLabel } from "../lib/labels";
import { TRIGGER_TYPES, pct, triggerLine } from "../lib/graph";
import { intlLocale, t } from "../i18n";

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

type ExecFilter = "" | "running" | "stopped" | "inactive";
const execState = (j: JourneySummary): Exclude<ExecFilter, ""> => (j.status === "active" ? "running" : j.status === "paused" ? "stopped" : "inactive");

export function JourneysPage() {
  const brand = useBrand();
  const navigate = useNavigate();
  const { data, error, loading, reload } = useApi<JourneySummary[]>(`/brands/${brand}/journeys`, { pollMs: 10_000 });
  const { data: segments } = useApi<SegmentSummary[]>(`/brands/${brand}/segments`);
  const [creating, setCreating] = useState(false);
  const [menu, setMenu] = useState(false);
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("");
  const [exec, setExec] = useState<ExecFilter>("");
  const [trigger, setTrigger] = useState("");

  async function create(kind: keyof typeof TEMPLATES) {
    setCreating(true);
    setMenu(false);
    try {
      const tpl = TEMPLATES[kind];
      const name = `${tpl.name()} ${new Date().toLocaleDateString(intlLocale(), { day: "numeric", month: "short" })}`;
      const { id } = await api<{ id: number }>(`/brands/${brand}/journeys`, { method: "POST", body: { name, graph: tpl.graph, settings: "settings" in tpl ? tpl.settings : undefined } });
      navigate(`/jornadas/${id}`);
    } finally {
      setCreating(false);
    }
  }

  const rows = useMemo(() => {
    const term = q.trim().toLowerCase();
    return (data ?? []).filter((j) => {
      if (term) {
        const byId = term.startsWith("@") ? String(j.id) === term.slice(1) : false;
        if (!byId && !j.name.toLowerCase().includes(term) && String(j.id) !== term) return false;
      }
      if (status && j.status !== status) return false;
      if (exec && execState(j) !== exec) return false;
      if (trigger && j.triggerType !== trigger) return false;
      return true;
    });
  }, [data, q, status, exec, trigger]);

  const segmentOf = (j: JourneySummary) => {
    const id = Number(j.triggerConfig?.segmentId ?? 0);
    return id ? segments?.find((s) => s.id === id) : undefined;
  };

  return (
    <div className="page page-wide">
      <div className="page-head">
        <h1>{t("journeys.title")}</h1>
        <div className="row">
          <div className="dropdown">
            <button className="btn btn-primary" disabled={creating} onClick={() => setMenu((m) => !m)} aria-expanded={menu}>
              <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><circle cx="8" cy="8" r="7" fill="currentColor" opacity=".25" /><path d="M8 4.5v7M4.5 8h7" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>
              {t("journeys.create")}
            </button>
            {menu && (
              <div className="dropdown-menu" role="menu" onMouseLeave={() => setMenu(false)}>
                <button role="menuitem" onClick={() => create("blank")}>
                  <strong>{t("journeys.fromScratch")}</strong>
                  <span>{t("journeys.fromScratchHelp")}</span>
                </button>
                <button role="menuitem" onClick={() => create("welcome")}>
                  <strong>{t("journeys.fromTemplate")}</strong>
                  <span>{t("journeys.fromTemplateHelp")}</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="filters">
        <label className="float search">
          <span>{t("journeys.filterName")}</span>
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} />
        </label>
        <label className="float">
          <span>{t("journeys.colStatus")}</span>
          <select value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">{t("journeys.all")}</option>
            {(["active", "paused", "draft"] as const).map((s) => <option key={s} value={s}>{journeyStatusLabel(s)}</option>)}
          </select>
        </label>
        <label className="float">
          <span>{t("journeys.colExecution")}</span>
          <select value={exec} onChange={(e) => setExec(e.target.value as ExecFilter)}>
            <option value="">{t("journeys.all")}</option>
            {(["running", "stopped", "inactive"] as const).map((s) => <option key={s} value={s}>{t(`journeys.exec_${s}`)}</option>)}
          </select>
        </label>
        <label className="float">
          <span>{t("journeys.colTrigger")}</span>
          <select value={trigger} onChange={(e) => setTrigger(e.target.value)}>
            <option value="">{t("journeys.all")}</option>
            {TRIGGER_TYPES.map((tt) => <option key={tt} value={tt}>{t(`journeys.${tt}`)}</option>)}
          </select>
        </label>
        <span className="grow" />
        <button className="icon-btn" onClick={() => void reload()} aria-label={t("journeys.refresh")} title={t("journeys.refresh")}>
          <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M13.5 8A5.5 5.5 0 1 1 11.8 4M12 1.5V4.5H9" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>
        </button>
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
                <th className="col-id">{t("common.id")}</th>
                <th>{t("journeys.colName")}</th>
                <th>{t("journeys.colStatus")}</th>
                <th>{t("journeys.colExecution")}</th>
                <th>{t("journeys.colSegment")}</th>
                <th className="num" title={t("journeys.cgHelp")}>{t("journeys.colCg")}</th>
                <th title={t("journeys.convHelp")}>{t("journeys.colConvTotal")}</th>
                <th>{t("journeys.colConv7")}</th>
                <th className="num">{t("journeys.colRunning")}</th>
                <th>{t("journeys.colCreated")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((j) => {
                const seg = segmentOf(j);
                const ex = execState(j);
                return (
                  <tr key={j.id} className="link" onClick={() => navigate(`/jornadas/${j.id}`)}>
                    <td className="col-id">{j.id}</td>
                    <td className="title-cell">
                      <Link to={`/jornadas/${j.id}`} className="link-strong" onClick={(e) => e.stopPropagation()}>{j.name}</Link>
                      <span>{t("journeys.triggerPrefix")}: {triggerLine(j.triggerType, j.triggerConfig, segments)}</span>
                    </td>
                    <td><span className={`status-text st-${j.status}`}>{journeyStatusLabel(j.status)}</span></td>
                    <td><span className={`pill pill-${ex}`}>{t(`journeys.exec_${ex}`)}</span></td>
                    <td>
                      {seg ? (
                        <Link to={`/segmentos/${seg.id}`} onClick={(e) => e.stopPropagation()}>{seg.name}</Link>
                      ) : j.triggerType === "trigger_event" ? (
                        <span className="link-muted">{t("journeys.allPlayers")}</span>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td className="num">{j.controlPercent ? `${j.controlPercent}%` : "0"}</td>
                    <td className="conv"><b>{pct(j.converted, j.entered)}</b> {fmtNum(j.converted)}/{fmtNum(j.entered)}</td>
                    <td className="conv"><b>{pct(j.converted7d, j.entered7d)}</b> {fmtNum(j.converted7d)}/{fmtNum(j.entered7d)}</td>
                    <td className="num">{fmtNum(j.running)}</td>
                    <td className="muted nowrap">{fmtDate(j.createdAt)}</td>
                  </tr>
                );
              })}
              {!rows.length && (
                <tr><td colSpan={10} className="muted" style={{ textAlign: "center", padding: 28 }}>{t("journeys.noMatches")}</td></tr>
              )}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
