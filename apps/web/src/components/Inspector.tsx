import type { NodeCatalog, SegmentFields, SegmentSummary } from "../lib/api";
import { eventLabel } from "../lib/labels";
import { ConditionBuilder, emptyGroup, type Group } from "./ConditionBuilder";
import { Glyph } from "./Glyph";

interface Props {
  type: string;
  config: Record<string, unknown>;
  onChange: (config: Record<string, unknown>) => void;
  onDelete: () => void;
  catalog: NodeCatalog;
  fields: SegmentFields;
  segments: SegmentSummary[];
  errors: string[];
  readOnlyNote?: string;
}

/** Approximate length of the short legal footer the dispatcher appends to marketing SMS. */
const SMS_FOOTER_CHARS = 80;

export function Inspector({ type, config: c, onChange, onDelete, catalog, fields, segments, errors }: Props) {
  const set = (patch: Record<string, unknown>) => onChange({ ...c, ...patch });
  const meta = catalog[type];
  const str = (k: string) => String(c[k] ?? "");
  const isSend = type.startsWith("send_");

  return (
    <div>
      <div className={`inspector-head g-${meta?.group}`}>
        <Glyph type={type} />
        <div>
          <h2>{meta?.label}</h2>
          <p>{meta?.description}</p>
        </div>
      </div>
      {errors.length > 0 && (
        <div className="notice notice-danger" style={{ marginBottom: 12 }}>
          {errors.map((e) => <div key={e}>{e}</div>)}
        </div>
      )}

      {type === "trigger_event" && (
        <>
          <label className="field">
            <span>Cuando ocurre</span>
            <select value={str("eventType")} onChange={(e) => set({ eventType: e.target.value })}>
              <option value="">Elige un evento…</option>
              {fields.eventTypes.map((t) => <option key={t} value={t}>{eventLabel(t)}</option>)}
            </select>
          </label>
          <MinAmount config={c} onChange={onChange} />
          <label className="field">
            <span>Solo jugadores del segmento</span>
            <select value={Number(c.segmentId ?? 0)} onChange={(e) => set({ segmentId: Number(e.target.value) || undefined })}>
              <option value={0}>Todos los jugadores</option>
              {segments.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </label>
        </>
      )}

      {(type === "trigger_segment_entry" || type === "trigger_schedule") && (
        <label className="field">
          <span>Segmento</span>
          <select value={Number(c.segmentId ?? 0)} onChange={(e) => set({ segmentId: Number(e.target.value) || undefined })}>
            <option value={0}>Elige un segmento…</option>
            {segments.map((s) => <option key={s.id} value={s.id}>{s.name} ({s.memberCount.toLocaleString("es-MX")})</option>)}
          </select>
          {type === "trigger_segment_entry" && <small>Entra cada jugador que pase a cumplir el segmento. Se revisa cada 15 minutos.</small>}
        </label>
      )}
      {type === "trigger_schedule" && <ScheduleFields cron={str("cron")} onChange={(cron) => set({ cron })} />}

      {isSend && (
        <>
          <div className="field">
            <span>Tipo de mensaje</span>
            <div className="segmented" role="group">
              <button type="button" aria-pressed={c.category !== "operational"} onClick={() => set({ category: "marketing" })}>Promocional</button>
              <button type="button" aria-pressed={c.category === "operational"} onClick={() => set({ category: "operational" })}>Operativo</button>
            </div>
            <small>
              {c.category === "operational"
                ? "Solo para avisos de servicio (seguridad, verificación). No aplica consentimiento ni horario, pero sí bloqueos por contacto inválido."
                : "Requiere consentimiento, respeta REPEP, juego responsable, horario de envío de la marca y límites de frecuencia."}
            </small>
          </div>
          {type === "send_email" ? (
            <label className="field">
              <span>Asunto</span>
              <input value={str("subject")} onChange={(e) => set({ subject: e.target.value })} placeholder="¡Hola {{ player.firstName }}!" />
            </label>
          ) : type !== "send_sms" ? (
            <label className="field">
              <span>Título</span>
              <input value={str("title")} onChange={(e) => set({ title: e.target.value })} />
            </label>
          ) : null}
          <label className="field">
            <span>{type === "send_email" ? "Texto" : "Mensaje"}</span>
            <textarea value={str("text")} onChange={(e) => set({ text: e.target.value })} rows={type === "send_email" ? 6 : 4} />
            {type === "send_sms" && <SmsCounter text={str("text")} marketing={c.category !== "operational"} />}
            <small>Variables: {"{{ player.firstName }}"}, {"{{ player.depositTotal }}"}, {"{{ event.amount }}"}</small>
          </label>
          {type === "send_email" && (
            <label className="field">
              <span>HTML (opcional)</span>
              <textarea value={str("html")} onChange={(e) => set({ html: e.target.value || undefined })} rows={4} placeholder="<p>Versión con diseño del correo</p>" />
            </label>
          )}
          {c.category !== "operational" && (
            <div className="footer-preview">El aviso legal con el permiso SEGOB, la prohibición a menores y el mensaje de juego responsable se agrega solo, junto con el enlace de baja.</div>
          )}
        </>
      )}

      {type === "delay" && (
        <div className="field">
          <span>Esperar</span>
          <div className="row">
            <input type="number" min={1} value={Number(c.amount ?? 1)} onChange={(e) => set({ amount: Number(e.target.value) })} style={{ width: 90 }} />
            <select value={str("unit")} onChange={(e) => set({ unit: e.target.value })}>
              <option value="minutes">minutos</option>
              <option value="hours">horas</option>
              <option value="days">días</option>
            </select>
          </div>
        </div>
      )}

      {type === "wait_until" && (
        <label className="field">
          <span>Hora del día del jugador</span>
          <input type="time" value={str("time")} onChange={(e) => set({ time: e.target.value })} style={{ width: 130 }} />
          <small>Se usa la zona horaria de cada jugador. México tiene cuatro.</small>
        </label>
      )}

      {type === "wait_event" && (
        <>
          <label className="field">
            <span>Esperar a que ocurra</span>
            <select value={str("eventType")} onChange={(e) => set({ eventType: e.target.value })}>
              {fields.eventTypes.map((t) => <option key={t} value={t}>{eventLabel(t)}</option>)}
            </select>
          </label>
          <label className="field">
            <span>Plazo máximo (horas)</span>
            <input type="number" min={1} value={Number(c.timeoutHours ?? 24)} onChange={(e) => set({ timeoutHours: Number(e.target.value) })} style={{ width: 110 }} />
            <small>Si el plazo vence, el jugador sigue por la salida «Venció el plazo».</small>
          </label>
        </>
      )}

      {type === "split" && <SplitFields config={c} onChange={onChange} />}

      {type === "check_profile" && (
        <div className="field">
          <span>Sigue por «Sí» si el jugador cumple</span>
          <ConditionBuilder value={(c.definition as Group) ?? emptyGroup()} onChange={(definition) => set({ definition })} fields={fields} segments={segments} />
        </div>
      )}

      {(type === "add_tag" || type === "remove_tag") && (
        <label className="field">
          <span>Etiqueta</span>
          <input value={str("tag")} onChange={(e) => set({ tag: e.target.value })} placeholder="bienvenida_completa" />
        </label>
      )}

      {type === "webhook" && (
        <label className="field">
          <span>URL</span>
          <input type="url" value={str("url")} onChange={(e) => set({ url: e.target.value })} placeholder="https://" />
          <small>Recibe un POST con la jornada, el jugador y el evento. Si falla, la jornada sigue.</small>
        </label>
      )}

      {type === "grant_bonus" && (
        <>
          <label className="field">
            <span>Bono configurado en la plataforma</span>
            <input value={str("bonusTemplateId")} onChange={(e) => set({ bonusTemplateId: e.target.value })} placeholder="giros-gratis-50" />
            <small>Por ahora la plataforma está simulada: todos los bonos se aprueban.</small>
          </label>
          <div className="row">
            <label className="field grow">
              <span>Costo estimado (MXN)</span>
              <input type="number" min={1} value={Number(c.cost ?? 0)} onChange={(e) => set({ cost: Number(e.target.value) })} />
            </label>
            <label className="field grow">
              <span>Tope diario (MXN)</span>
              <input type="number" min={1} value={Number(c.dailyBudget ?? 0)} onChange={(e) => set({ dailyBudget: Number(e.target.value) })} />
            </label>
          </div>
          <small className="muted">Al llegar al tope, los jugadores siguen por «Rechazado». Nunca se otorga a jugadores con autoexclusión o pausa.</small>
        </>
      )}

      {type === "goal" && (
        <label className="field">
          <span>Nombre de la conversión</span>
          <input value={str("name")} onChange={(e) => set({ name: e.target.value })} placeholder="Primer depósito" />
        </label>
      )}

      {type === "stop" && <p className="muted">El jugador sale de la jornada aquí.</p>}

      <hr />
      <button className="btn btn-danger btn-sm" onClick={onDelete}>
        Eliminar paso
      </button>
    </div>
  );
}

function MinAmount({ config: c, onChange }: { config: Record<string, unknown>; onChange: (c: Record<string, unknown>) => void }) {
  const filters = (c.filters as { key: string; op: string; value: number }[] | undefined) ?? [];
  const min = filters.find((f) => f.key === "amount" && f.op === "gte");
  const monetary = ["deposit", "withdrawal", "casino_bet", "casino_win", "sports_bet", "sports_settlement"].includes(String(c.eventType));
  if (!monetary) return null;
  return (
    <label className="field">
      <span>Monto mínimo (MXN)</span>
      <input
        type="number"
        min={0}
        value={min?.value ?? ""}
        placeholder="Cualquier monto"
        onChange={(e) => {
          const rest = filters.filter((f) => !(f.key === "amount" && f.op === "gte"));
          onChange({ ...c, filters: e.target.value ? [...rest, { key: "amount", op: "gte", value: Number(e.target.value) }] : rest });
        }}
      />
    </label>
  );
}

function SmsCounter({ text, marketing }: { text: string; marketing: boolean }) {
  const total = text.length + (marketing ? SMS_FOOTER_CHARS : 0);
  // GSM-7 covers ñ, ü, é and ¡¿ but not á, í, ó, ú: one of those turns the whole SMS into UCS-2.
  const unicode = [...text].some((ch) => ch.charCodeAt(0) > 127 && !"¡¿ñÑüÜéèùìòÇÉÄÖäöàÅåØøÆæß".includes(ch));
  const per = unicode ? 67 : 153;
  const parts = total <= (unicode ? 70 : 160) ? 1 : Math.ceil(total / per);
  return (
    <small className={parts > 2 ? "err-text" : undefined}>
      {total} caracteres{marketing ? " con el aviso legal" : ""}, {parts} SMS por jugador{unicode ? " (á, í, ó y ú reducen cada SMS a 70 caracteres)" : ""}.
    </small>
  );
}

function ScheduleFields({ cron, onChange }: { cron: string; onChange: (c: string) => void }) {
  const m = cron.match(/^(\d+) (\d+) \* \* (\S+)$/);
  const minute = m?.[1] ?? "0";
  const hour = m?.[2] ?? "10";
  const days = m?.[3] ?? "1";
  const build = (h: string, mi: string, d: string) => onChange(`${Number(mi)} ${Number(h)} * * ${d}`);
  return (
    <div className="field">
      <span>Cuándo</span>
      <div className="row">
        <select value={days} onChange={(e) => build(hour, minute, e.target.value)}>
          <option value="*">Todos los días</option>
          <option value="1-5">Entre semana</option>
          <option value="1">Lunes</option>
          <option value="2">Martes</option>
          <option value="3">Miércoles</option>
          <option value="4">Jueves</option>
          <option value="5">Viernes</option>
          <option value="6">Sábados</option>
          <option value="0">Domingos</option>
        </select>
        <input
          type="time"
          value={`${hour.padStart(2, "0")}:${minute.padStart(2, "0")}`}
          onChange={(e) => {
            const [h, mi] = e.target.value.split(":");
            build(h ?? "10", mi ?? "0", days);
          }}
          style={{ width: 120 }}
        />
      </div>
      <small>En la zona horaria de la marca. Los mensajes promocionales igual respetan la ventana de cada jugador.</small>
    </div>
  );
}

function SplitFields({ config: c, onChange }: { config: Record<string, unknown>; onChange: (c: Record<string, unknown>) => void }) {
  const branches = (c.branches as { id: string; label: string; percent: number; control?: boolean }[] | undefined) ?? [];
  const total = branches.reduce((s, b) => s + b.percent, 0);
  const update = (i: number, patch: Partial<(typeof branches)[number]>) => onChange({ ...c, branches: branches.map((b, j) => (j === i ? { ...b, ...patch } : b)) });
  return (
    <div className="field">
      <span>Ramas</span>
      {branches.map((b, i) => (
        <div className="branch-row" key={b.id}>
          <input value={b.label} onChange={(e) => update(i, { label: e.target.value })} aria-label="Nombre de la rama" />
          <input type="number" min={0} max={100} value={b.percent} onChange={(e) => update(i, { percent: Number(e.target.value) })} aria-label="Porcentaje" />
          <span className="muted">%</span>
          <label className="muted" title="Grupo de control: no recibe mensajes">
            <input type="checkbox" checked={!!b.control} onChange={(e) => update(i, { control: e.target.checked })} />
            ctrl
          </label>
          {branches.length > 2 ? (
            <button type="button" className="btn btn-quiet btn-sm" onClick={() => onChange({ ...c, branches: branches.filter((_, j) => j !== i) })} aria-label="Quitar rama">✕</button>
          ) : <span />}
        </div>
      ))}
      <div className="row">
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => {
            const id = `r${Date.now().toString(36)}`;
            onChange({ ...c, branches: [...branches, { id, label: String.fromCharCode(65 + branches.length), percent: 0 }] });
          }}
        >
          + Rama
        </button>
        <span className={total === 100 ? "muted" : "err-text"}>Suma: {total}%</span>
      </div>
      <small>El grupo de control no recibe mensajes y sirve para medir el efecto real de la jornada.</small>
    </div>
  );
}
