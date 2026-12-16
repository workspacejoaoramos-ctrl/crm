import { Link, useParams } from "react-router";
import { useApi, useBrand } from "../lib/hooks";
import { blockReasonLabel, channelLabel, fmtDate, fmtMoney, fmtNum, messageStatusLabel, rgLabel, tzLabel } from "../lib/labels";
import { t, tMaybe } from "../i18n";

interface PlayerDetail {
  externalId: string;
  country: string | null;
  locale: string | null;
  timezone: string | null;
  tags: string[];
  attributes: Record<string, unknown>;
  rg: { status: string; until: string | null };
  contacts: { email: string | null; emailStatus: string; phone: string | null; phoneStatus: string };
  stats: Record<string, number | string | null>;
  consents: { channel: string; granted: boolean; source: string; changedAt: string }[];
  segments: { id: number; name: string; joinedAt: string }[];
  messages: { id: number; channel: string; category: string; status: string; blockReasons: string[]; sendAfter: string | null; createdAt: string; subject: string | null; source: { kind: string } }[];
}

const contactStatus = (s: string) => tMaybe(`player.contactStatus.${s}`) ?? s;

export function PlayerPage() {
  const { externalId } = useParams();
  const brand = useBrand();
  const { data: p, error } = useApi<PlayerDetail>(`/brands/${brand}/players/${encodeURIComponent(externalId ?? "")}`);

  if (error) return <div className="page"><div className="notice notice-danger">{t("player.notFound", { id: externalId ?? "" })}</div></div>;
  if (!p) return <div className="page muted">{t("common.loading")}</div>;
  const name = [p.attributes.firstName, p.attributes.lastName].filter(Boolean).join(" ");
  const s = p.stats;

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <Link to="/jugadores" className="muted">{t("players.title")}</Link>
          <h1>{name || p.externalId}</h1>
          <p>
            {p.externalId}, {p.timezone ? t("tz.zone", { name: tzLabel(p.timezone)! }) : t("tz.none")}
          </p>
        </div>
        {p.rg.status !== "none" && (
          <span className="badge badge-danger">
            {p.rg.until
              ? t("player.rgUntil", { status: rgLabel(p.rg.status), date: fmtDate(p.rg.until) })
              : t("player.rgNoPromos", { status: rgLabel(p.rg.status) })}
          </span>
        )}
      </div>

      <div className="player-grid">
        <section className="panel panel-pad">
          <h2>{t("player.activity")}</h2>
          <dl className="kv">
            <dt>{t("player.registered")}</dt><dd>{fmtDate(s.registeredAt as string)}</dd>
            <dt>{t("player.lastSession")}</dt><dd>{fmtDate(s.lastLoginAt as string)}</dd>
            <dt>{t("player.deposits")}</dt><dd>{fmtNum(Number(s.depositCount))}, {fmtMoney(Number(s.depositTotal))}</dd>
            <dt>{t("player.lastDeposit")}</dt><dd>{fmtDate(s.lastDepositAt as string)}</dd>
            <dt>{t("player.bets")}</dt><dd>{fmtNum(Number(s.betCount))}, {fmtMoney(Number(s.betTotal))}</dd>
            <dt>{t("player.wins")}</dt><dd>{fmtMoney(Number(s.winTotal))}</dd>
            <dt>{t("player.withdrawals")}</dt><dd>{fmtMoney(Number(s.withdrawalTotal))}</dd>
          </dl>
        </section>
        <section className="panel panel-pad">
          <h2>{t("player.contact")}</h2>
          <dl className="kv">
            <dt>{t("player.email")}</dt><dd>{p.contacts.email ?? "—"} <span className="muted">{p.contacts.email && contactStatus(p.contacts.emailStatus)}</span></dd>
            <dt>{t("player.phone")}</dt><dd>{p.contacts.phone ?? "—"} <span className="muted">{p.contacts.phone && contactStatus(p.contacts.phoneStatus)}</span></dd>
            {p.consents.map((c) => (
              <div key={c.channel} style={{ display: "contents" }}>
                <dt>{t("player.promosBy", { channel: channelLabel(c.channel).toLowerCase() })}</dt>
                <dd>
                  {c.granted ? t("player.accepts") : <span className="danger">{t("player.declines")}</span>}
                  <span className="muted">, {t("player.via", { source: c.source, date: fmtDate(c.changedAt) })}</span>
                </dd>
              </div>
            ))}
          </dl>
        </section>
        <section className="panel panel-pad">
          <h2>{t("player.segments")}</h2>
          {p.segments.length ? (
            <div className="row">
              {p.segments.map((g) => <Link key={g.id} to={`/segmentos/${g.id}`} className="badge">{g.name}</Link>)}
            </div>
          ) : (
            <p className="muted">{t("player.noSegments")}</p>
          )}
          <h2 style={{ marginTop: 18 }}>{t("player.tagsAttrs")}</h2>
          <dl className="kv">
            <dt>{t("player.tags")}</dt><dd>{p.tags.length ? p.tags.join(", ") : "—"}</dd>
            {Object.entries(p.attributes).map(([k, v]) => (
              <div key={k} style={{ display: "contents" }}>
                <dt>{k}</dt>
                <dd>{String(v)}</dd>
              </div>
            ))}
          </dl>
        </section>
        <section className="panel panel-pad">
          <h2>{t("player.messages")}</h2>
          {p.messages.length ? (
            <ul className="timeline">
              {p.messages.map((m) => (
                <li key={m.id}>
                  <span className="muted">{channelLabel(m.channel)}</span>
                  <span>
                    {m.subject ?? (m.category === "marketing" ? t("player.promotion") : t("player.notice"))}
                    {m.blockReasons.length > 0 && <div className="err-text">{m.blockReasons.map(blockReasonLabel).join(", ")}</div>}
                    {m.status === "deferred" && m.sendAfter && <div className="muted" style={{ fontSize: 12.5 }}>{t("player.sendsAt", { date: fmtDate(m.sendAfter) })}</div>}
                  </span>
                  <span className={`badge ${m.status === "sent" ? "badge-active" : m.status === "blocked" || m.status === "failed" ? "badge-danger" : "badge-paused"}`}>
                    {messageStatusLabel(m.status)}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted">{t("player.noMessages")}</p>
          )}
        </section>
      </div>
    </div>
  );
}
