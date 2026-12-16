import { useNavigate } from "react-router";
import type { SegmentSummary } from "../lib/api";
import { useApi, useBrand } from "../lib/hooks";
import { fmtAgo, fmtNum } from "../lib/labels";
import { t } from "../i18n";

export function SegmentsPage() {
  const brand = useBrand();
  const navigate = useNavigate();
  const { data, loading, error } = useApi<SegmentSummary[]>(`/brands/${brand}/segments`);

  return (
    <div className="page page-wide">
      <div className="page-head">
        <div>
          <h1>{t("segments.title")}</h1>
          <p>{t("segments.intro")}</p>
        </div>
        <button className="btn btn-primary" onClick={() => navigate("/segmentos/nuevo")}>{t("segments.new")}</button>
      </div>
      {error && <div className="notice notice-danger">{error.message}</div>}
      <div className="panel">
        {loading && !data ? (
          <div className="empty">{t("segments.loading")}</div>
        ) : !data?.length ? (
          <div className="empty">
            <h3>{t("segments.emptyTitle")}</h3>
            <p>{t("segments.emptyText")}</p>
            <button className="btn btn-primary" onClick={() => navigate("/segmentos/nuevo")}>{t("segments.create")}</button>
          </div>
        ) : (
          <table className="data">
            <thead>
              <tr>
                <th className="col-id">{t("common.id")}</th>
                <th>{t("segments.colSegment")}</th>
                <th className="num">{t("segments.colPlayers")}</th>
                <th className="num">{t("segments.colComputed")}</th>
              </tr>
            </thead>
            <tbody>
              {data.map((s) => (
                <tr key={s.id} className="link" onClick={() => navigate(`/segmentos/${s.id}`)}>
                  <td className="col-id">{s.id}</td>
                  <td className="title-cell">
                    <span className="link-strong">{s.name}</span>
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
