import { useState } from "react";
import { useApi, useBrand } from "../lib/hooks";
import { BLOCK_REASONS, CHANNEL_LABELS, MESSAGE_STATUS, fmtNum } from "../lib/labels";

interface Summary {
  days: number;
  byStatus: { channel: string; status: string; n: number }[];
  byReason: { reason: string; n: number }[];
}

const STATUS_ORDER = ["sent", "deferred", "blocked", "failed", "unknown", "pending", "processing", "sending"];

export function ActivityPage() {
  const brand = useBrand();
  const [days, setDays] = useState(7);
  const { data } = useApi<Summary>(`/brands/${brand}/messages/summary?days=${days}`, { pollMs: 15_000 });
  const channels = [...new Set(data?.byStatus.map((r) => r.channel))];
  const cell = (ch: string, st: string) => data?.byStatus.find((r) => r.channel === ch && r.status === st)?.n ?? 0;
  const statuses = STATUS_ORDER.filter((st) => data?.byStatus.some((r) => r.status === st));
  const maxReason = Math.max(1, ...(data?.byReason.map((r) => r.n) ?? [1]));

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Envíos</h1>
          <p>Qué salió, qué quedó programado para el horario permitido y qué bloquearon las reglas de cumplimiento.</p>
        </div>
        <div className="segmented" role="group" aria-label="Periodo">
          {[1, 7, 30].map((d) => (
            <button key={d} aria-pressed={days === d} onClick={() => setDays(d)}>
              {d === 1 ? "Hoy" : `${d} días`}
            </button>
          ))}
        </div>
      </div>
      <div className="player-grid">
        <section className="panel">
          {channels.length === 0 ? (
            <div className="empty">
              <h3>Sin envíos en este periodo</h3>
              <p>Publica una jornada o envía un mensaje por la API para verlos aquí.</p>
            </div>
          ) : (
            <table className="data">
              <thead>
                <tr>
                  <th>Canal</th>
                  {statuses.map((st) => <th key={st} className="num">{MESSAGE_STATUS[st]}</th>)}
                </tr>
              </thead>
              <tbody>
                {channels.map((ch) => (
                  <tr key={ch}>
                    <td>{CHANNEL_LABELS[ch] ?? ch}</td>
                    {statuses.map((st) => <td key={st} className="num">{fmtNum(cell(ch, st))}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
        <section className="panel panel-pad">
          <h2>Motivos de bloqueo</h2>
          {data?.byReason.length ? (
            <div>
              {data.byReason.map((r) => (
                <div key={r.reason} style={{ marginBottom: 10 }}>
                  <div className="row">
                    <span className="grow">{BLOCK_REASONS[r.reason] ?? r.reason}</span>
                    <strong>{fmtNum(r.n)}</strong>
                  </div>
                  <div style={{ height: 6, borderRadius: 3, background: "var(--line-soft)", marginTop: 4 }}>
                    <div style={{ height: 6, borderRadius: 3, width: `${(r.n / maxReason) * 100}%`, background: r.reason === "responsible_gaming" || r.reason === "suppressed" ? "var(--rosa)" : "var(--ink-3)" }} />
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="muted">Ningún mensaje bloqueado en este periodo.</p>
          )}
        </section>
      </div>
    </div>
  );
}
