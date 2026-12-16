import { Link, useParams } from "react-router";
import { useApi, useBrand } from "../lib/hooks";
import { BLOCK_REASONS, CHANNEL_LABELS, MESSAGE_STATUS, RG_LABELS, fmtDate, fmtMoney, fmtNum, tzLabel } from "../lib/labels";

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

const CONTACT_STATUS: Record<string, string> = { unknown: "sin verificar", valid: "válido", bounced: "rebotó", complained: "marcó como spam", invalid: "inválido" };

export function PlayerPage() {
  const { externalId } = useParams();
  const brand = useBrand();
  const { data: p, error } = useApi<PlayerDetail>(`/brands/${brand}/players/${encodeURIComponent(externalId ?? "")}`);

  if (error) return <div className="page"><div className="notice notice-danger">No encontramos al jugador {externalId}.</div></div>;
  if (!p) return <div className="page muted">Cargando…</div>;
  const name = [p.attributes.firstName, p.attributes.lastName].filter(Boolean).join(" ");
  const s = p.stats;

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <Link to="/jugadores" className="muted">Jugadores</Link>
          <h1>{name || p.externalId}</h1>
          <p>
            {p.externalId}, {p.timezone ? `zona ${tzLabel(p.timezone)}` : "sin zona horaria"}
          </p>
        </div>
        {p.rg.status !== "none" && (
          <span className="badge badge-danger">
            {RG_LABELS[p.rg.status]}
            {p.rg.until ? ` hasta ${fmtDate(p.rg.until)}` : ""}: no recibe promociones
          </span>
        )}
      </div>

      <div className="player-grid">
        <section className="panel panel-pad">
          <h2>Actividad</h2>
          <dl className="kv">
            <dt>Registro</dt><dd>{fmtDate(s.registeredAt as string)}</dd>
            <dt>Última sesión</dt><dd>{fmtDate(s.lastLoginAt as string)}</dd>
            <dt>Depósitos</dt><dd>{fmtNum(Number(s.depositCount))}, {fmtMoney(Number(s.depositTotal))}</dd>
            <dt>Último depósito</dt><dd>{fmtDate(s.lastDepositAt as string)}</dd>
            <dt>Apuestas</dt><dd>{fmtNum(Number(s.betCount))}, {fmtMoney(Number(s.betTotal))}</dd>
            <dt>Ganancias</dt><dd>{fmtMoney(Number(s.winTotal))}</dd>
            <dt>Retiros</dt><dd>{fmtMoney(Number(s.withdrawalTotal))}</dd>
          </dl>
        </section>
        <section className="panel panel-pad">
          <h2>Contacto y consentimiento</h2>
          <dl className="kv">
            <dt>Email</dt><dd>{p.contacts.email ?? "—"} <span className="muted">{p.contacts.email && CONTACT_STATUS[p.contacts.emailStatus]}</span></dd>
            <dt>Teléfono</dt><dd>{p.contacts.phone ?? "—"} <span className="muted">{p.contacts.phone && CONTACT_STATUS[p.contacts.phoneStatus]}</span></dd>
            {p.consents.map((c) => (
              <div key={c.channel} style={{ display: "contents" }}>
                <dt>Promociones por {(CHANNEL_LABELS[c.channel] ?? c.channel).toLowerCase()}</dt>
                <dd>
                  {c.granted ? "Acepta" : <span className="danger">No acepta</span>}
                  <span className="muted">, vía {c.source}, {fmtDate(c.changedAt)}</span>
                </dd>
              </div>
            ))}
          </dl>
        </section>
        <section className="panel panel-pad">
          <h2>Segmentos</h2>
          {p.segments.length ? (
            <div className="row">
              {p.segments.map((g) => <Link key={g.id} to={`/segmentos/${g.id}`} className="badge">{g.name}</Link>)}
            </div>
          ) : (
            <p className="muted">No pertenece a ningún segmento.</p>
          )}
          <h2 style={{ marginTop: 18 }}>Etiquetas y atributos</h2>
          <dl className="kv">
            <dt>Etiquetas</dt><dd>{p.tags.length ? p.tags.join(", ") : "—"}</dd>
            {Object.entries(p.attributes).map(([k, v]) => (
              <div key={k} style={{ display: "contents" }}>
                <dt>{k}</dt>
                <dd>{String(v)}</dd>
              </div>
            ))}
          </dl>
        </section>
        <section className="panel panel-pad">
          <h2>Mensajes</h2>
          {p.messages.length ? (
            <ul className="timeline">
              {p.messages.map((m) => (
                <li key={m.id}>
                  <span className="muted">{CHANNEL_LABELS[m.channel]}</span>
                  <span>
                    {m.subject ?? (m.category === "marketing" ? "Promoción" : "Aviso")}
                    {m.blockReasons.length > 0 && <div className="err-text">{m.blockReasons.map((r) => BLOCK_REASONS[r] ?? r).join(", ")}</div>}
                    {m.status === "deferred" && m.sendAfter && <div className="muted" style={{ fontSize: 12.5 }}>Sale el {fmtDate(m.sendAfter)} por el horario permitido</div>}
                  </span>
                  <span className={`badge ${m.status === "sent" ? "badge-active" : m.status === "blocked" || m.status === "failed" ? "badge-danger" : "badge-paused"}`}>
                    {MESSAGE_STATUS[m.status]}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted">Todavía no se le ha enviado nada.</p>
          )}
        </section>
      </div>
    </div>
  );
}
