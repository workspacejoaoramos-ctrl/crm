import { useState } from "react";
import { useNavigate } from "react-router";
import type { PlayerRow } from "../lib/api";
import { useApi, useBrand } from "../lib/hooks";
import { fmtAgo, fmtMoney, fmtNum, rgLabel, tzLabel } from "../lib/labels";
import { t } from "../i18n";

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
          <h1>{t("players.title")}</h1>
          <p>{t("players.intro")}</p>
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
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("players.searchPlaceholder")} style={{ width: 380 }} aria-label={t("players.searchLabel")} />
        <button className="btn" type="submit">{t("players.search")}</button>
      </form>
      <div className="panel">
        {loading && !data ? (
          <div className="empty">{t("common.loading")}</div>
        ) : !data?.length ? (
          <div className="empty">
            <h3>{t("players.emptyTitle")}</h3>
            <p>{t("players.emptyText")}</p>
          </div>
        ) : (
          <table className="data">
            <thead>
              <tr>
                <th>{t("players.colPlayer")}</th>
                <th>{t("players.colRg")}</th>
                <th className="num">{t("players.colDeposits")}</th>
                <th className="num">{t("players.colDepositTotal")}</th>
                <th className="num">{t("players.colLastSession")}</th>
              </tr>
            </thead>
            <tbody>
              {data.map((p) => (
                <tr key={p.id} className="link" onClick={() => navigate(`/jugadores/${encodeURIComponent(p.externalId)}`)}>
                  <td className="title-cell">
                    <strong>{p.externalId}</strong>
                    <span>{[tzLabel(p.timezone) && t("tz.zone", { name: tzLabel(p.timezone)! }), p.tags.join(", ")].filter(Boolean).join(", ")}</span>
                  </td>
                  <td>{p.rgStatus === "none" ? <span className="muted">{rgLabel("none")}</span> : <span className="badge badge-danger">{rgLabel(p.rgStatus)}</span>}</td>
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
