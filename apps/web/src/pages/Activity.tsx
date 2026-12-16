import { useState } from "react";
import { useApi, useBrand } from "../lib/hooks";
import { blockReasonLabel, channelLabel, fmtNum, messageStatusLabel } from "../lib/labels";
import { t } from "../i18n";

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
          <h1>{t("activity.title")}</h1>
          <p>{t("activity.intro")}</p>
        </div>
        <div className="segmented" role="group" aria-label={t("activity.period")}>
          {[1, 7, 30].map((d) => (
            <button key={d} aria-pressed={days === d} onClick={() => setDays(d)}>
              {d === 1 ? t("activity.today") : t("activity.lastDays", { n: d })}
            </button>
          ))}
        </div>
      </div>
      <div className="player-grid">
        <section className="panel">
          {channels.length === 0 ? (
            <div className="empty">
              <h3>{t("activity.emptyTitle")}</h3>
              <p>{t("activity.emptyText")}</p>
            </div>
          ) : (
            <table className="data">
              <thead>
                <tr>
                  <th>{t("activity.channel")}</th>
                  {statuses.map((st) => <th key={st} className="num">{messageStatusLabel(st)}</th>)}
                </tr>
              </thead>
              <tbody>
                {channels.map((ch) => (
                  <tr key={ch}>
                    <td>{channelLabel(ch)}</td>
                    {statuses.map((st) => <td key={st} className="num">{fmtNum(cell(ch, st))}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
        <section className="panel panel-pad">
          <h2>{t("activity.reasons")}</h2>
          {data?.byReason.length ? (
            <div>
              {data.byReason.map((r) => (
                <div key={r.reason} style={{ marginBottom: 10 }}>
                  <div className="row">
                    <span className="grow">{blockReasonLabel(r.reason)}</span>
                    <strong>{fmtNum(r.n)}</strong>
                  </div>
                  <div style={{ height: 6, borderRadius: 3, background: "var(--line-soft)", marginTop: 4 }}>
                    <div style={{ height: 6, borderRadius: 3, width: `${(r.n / maxReason) * 100}%`, background: r.reason === "responsible_gaming" || r.reason === "suppressed" ? "var(--rosa)" : "var(--ink-3)" }} />
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="muted">{t("activity.noBlocked")}</p>
          )}
        </section>
      </div>
    </div>
  );
}
