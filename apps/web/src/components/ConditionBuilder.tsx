import type { SegmentFields, SegmentSummary } from "../lib/api";
import { CHANNEL_LABELS, eventLabel } from "../lib/labels";

/* Mirrors packages/segments/src/definition.ts */
export type Condition =
  | { kind: "number"; field: string; op: string; value: number }
  | { kind: "date"; field: string; op: string; value?: number | string }
  | { kind: "text"; field: string; op: string; value: string | string[] }
  | { kind: "tag"; op: "has" | "not_has"; value: string }
  | { kind: "attribute"; key: string; op: string; value?: string | number | boolean }
  | { kind: "consent"; channel: string; granted: boolean }
  | { kind: "activity"; eventType: string; metric: "count" | "sum"; windowDays: number; op: string; value: number }
  | { kind: "segment"; op: "in" | "not_in"; segmentId: number };
export interface Group {
  kind: "group";
  combinator: "and" | "or";
  negate?: boolean;
  conditions: (Condition | Group)[];
}

export const emptyGroup = (): Group => ({ kind: "group", combinator: "and", conditions: [] });

const NUMBER_OPS = [
  ["gte", "es al menos"],
  ["gt", "es mayor que"],
  ["eq", "es igual a"],
  ["neq", "es distinto de"],
  ["lte", "es como máximo"],
  ["lt", "es menor que"],
] as const;
const DATE_OPS = [
  ["within_last_days", "en los últimos"],
  ["not_within_last_days", "no en los últimos"],
  ["after", "después del"],
  ["before", "antes del"],
  ["is_empty", "nunca"],
  ["is_not_empty", "alguna vez"],
] as const;

const KINDS: [Condition["kind"], string][] = [
  ["number", "Dato numérico"],
  ["date", "Fecha"],
  ["activity", "Actividad en un periodo"],
  ["text", "País, idioma o estado"],
  ["tag", "Etiqueta"],
  ["attribute", "Atributo personalizado"],
  ["consent", "Consentimiento"],
  ["segment", "Otro segmento"],
];

function defaultCondition(kind: Condition["kind"], fields: SegmentFields): Condition {
  switch (kind) {
    case "number": return { kind, field: fields.number[0]?.id ?? "deposit_count", op: "gte", value: 1 };
    case "date": return { kind, field: fields.date[0]?.id ?? "last_login_at", op: "within_last_days", value: 7 };
    case "text": return { kind, field: "country", op: "eq", value: "MX" };
    case "tag": return { kind, op: "has", value: "" };
    case "attribute": return { kind, key: "", op: "eq", value: "" };
    case "consent": return { kind, channel: "email", granted: true };
    case "activity": return { kind, eventType: "deposit", metric: "count", windowDays: 30, op: "gte", value: 1 };
    case "segment": return { kind, op: "in", segmentId: 0 };
  }
}

interface Props {
  value: Group;
  onChange: (g: Group) => void;
  fields: SegmentFields;
  segments?: SegmentSummary[];
  depth?: number;
}

export function ConditionBuilder({ value, onChange, fields, segments = [], depth = 0 }: Props) {
  const update = (i: number, c: Condition | Group) => onChange({ ...value, conditions: value.conditions.map((x, j) => (j === i ? c : x)) });
  const remove = (i: number) => onChange({ ...value, conditions: value.conditions.filter((_, j) => j !== i) });
  const joiner = value.combinator === "and" ? "Y" : "O";

  return (
    <div className="group">
      <div className="group-head">
        <span className="muted">{depth === 0 ? "Jugadores que cumplen" : "Grupo:"}</span>
        <div className="segmented" role="group" aria-label="Combinar condiciones">
          <button type="button" aria-pressed={value.combinator === "and"} onClick={() => onChange({ ...value, combinator: "and" })}>
            todas
          </button>
          <button type="button" aria-pressed={value.combinator === "or"} onClick={() => onChange({ ...value, combinator: "or" })}>
            alguna
          </button>
        </div>
        <label className="row muted" style={{ gap: 4 }}>
          <input type="checkbox" checked={!!value.negate} onChange={(e) => onChange({ ...value, negate: e.target.checked })} />
          excluir
        </label>
        <span className="grow" />
        {depth > 0 && <button type="button" className="btn btn-quiet btn-sm" onClick={() => onChange({ ...value, conditions: [] })} aria-label="Vaciar grupo">Vaciar</button>}
      </div>

      {value.conditions.length === 0 && <div className="muted" style={{ padding: "4px 0 8px" }}>Sin condiciones: incluye a todos los jugadores de la marca.</div>}

      {value.conditions.map((c, i) => (
        <div key={i}>
          {i > 0 && <div className="joiner">{joiner}</div>}
          {c.kind === "group" ? (
            <div className="row" style={{ alignItems: "flex-start" }}>
              <div className="grow">
                <ConditionBuilder value={c} onChange={(g) => update(i, g)} fields={fields} segments={segments} depth={depth + 1} />
              </div>
              <button type="button" className="btn btn-quiet btn-sm" onClick={() => remove(i)} aria-label="Quitar grupo">✕</button>
            </div>
          ) : (
            <ConditionRow value={c} onChange={(x) => update(i, x)} onRemove={() => remove(i)} fields={fields} segments={segments} />
          )}
        </div>
      ))}

      <div className="row" style={{ marginTop: 8 }}>
        <select
          aria-label="Agregar condición"
          value=""
          onChange={(e) => {
            if (!e.target.value) return;
            onChange({ ...value, conditions: [...value.conditions, defaultCondition(e.target.value as Condition["kind"], fields)] });
          }}
        >
          <option value="">+ Agregar condición…</option>
          {KINDS.map(([k, label]) => (
            <option key={k} value={k}>
              {label}
            </option>
          ))}
        </select>
        {depth < 3 && (
          <button type="button" className="btn btn-sm" onClick={() => onChange({ ...value, conditions: [...value.conditions, emptyGroup()] })}>
            + Grupo
          </button>
        )}
      </div>
    </div>
  );
}

function ConditionRow({ value: c, onChange, onRemove, fields, segments }: { value: Condition; onChange: (c: Condition) => void; onRemove: () => void; fields: SegmentFields; segments: SegmentSummary[] }) {
  const set = (patch: Partial<Condition>) => onChange({ ...c, ...patch } as Condition);
  const numberOps = NUMBER_OPS.map(([v, l]) => <option key={v} value={v}>{l}</option>);

  return (
    <div className="cond">
      {c.kind === "number" && (
        <>
          <select value={c.field} onChange={(e) => set({ field: e.target.value })}>
            {fields.number.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
          </select>
          <select value={c.op} onChange={(e) => set({ op: e.target.value })}>{numberOps}</select>
          <input type="number" value={c.value} onChange={(e) => set({ value: Number(e.target.value) })} style={{ width: 110 }} />
        </>
      )}
      {c.kind === "date" && (
        <>
          <select value={c.field} onChange={(e) => set({ field: e.target.value })}>
            {fields.date.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
          </select>
          <select value={c.op} onChange={(e) => set({ op: e.target.value, value: e.target.value.includes("within") ? 7 : e.target.value.includes("empty") ? undefined : new Date().toISOString().slice(0, 10) })}>
            {DATE_OPS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
          {c.op.includes("within") && (
            <>
              <input type="number" min={1} value={Number(c.value ?? 7)} onChange={(e) => set({ value: Number(e.target.value) })} style={{ width: 80 }} />
              <span className="muted">días</span>
            </>
          )}
          {(c.op === "before" || c.op === "after") && <input type="date" value={String(c.value ?? "")} onChange={(e) => set({ value: e.target.value })} />}
        </>
      )}
      {c.kind === "activity" && (
        <>
          <select value={c.metric} onChange={(e) => set({ metric: e.target.value as "count" | "sum" })}>
            <option value="count">Cantidad de</option>
            <option value="sum">Monto total de</option>
          </select>
          <select value={c.eventType} onChange={(e) => set({ eventType: e.target.value })}>
            {fields.eventTypes.map((t) => <option key={t} value={t}>{eventLabel(t)}</option>)}
          </select>
          <span className="muted">en</span>
          <input type="number" min={1} value={c.windowDays} onChange={(e) => set({ windowDays: Number(e.target.value) })} style={{ width: 70 }} />
          <span className="muted">días</span>
          <select value={c.op} onChange={(e) => set({ op: e.target.value })}>{numberOps}</select>
          <input type="number" value={c.value} onChange={(e) => set({ value: Number(e.target.value) })} style={{ width: 100 }} />
        </>
      )}
      {c.kind === "text" && (
        <>
          <select value={c.field} onChange={(e) => set({ field: e.target.value, value: e.target.value === "rg_status" ? "none" : "" })}>
            {fields.text.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
          </select>
          <select value={c.op} onChange={(e) => set({ op: e.target.value })}>
            <option value="eq">es</option>
            <option value="neq">no es</option>
          </select>
          {c.field === "rg_status" ? (
            <select value={String(c.value)} onChange={(e) => set({ value: e.target.value })}>
              <option value="none">sin restricción</option>
              <option value="self_exclusion">autoexclusión</option>
              <option value="cooling_off">pausa temporal</option>
            </select>
          ) : (
            <input value={String(c.value)} onChange={(e) => set({ value: e.target.value })} placeholder={c.field === "country" ? "MX" : ""} style={{ width: 160 }} />
          )}
        </>
      )}
      {c.kind === "tag" && (
        <>
          <span className="muted">Etiqueta</span>
          <select value={c.op} onChange={(e) => set({ op: e.target.value as "has" | "not_has" })}>
            <option value="has">tiene</option>
            <option value="not_has">no tiene</option>
          </select>
          <input value={c.value} onChange={(e) => set({ value: e.target.value })} placeholder="vip" />
        </>
      )}
      {c.kind === "attribute" && (
        <>
          <input value={c.key} onChange={(e) => set({ key: e.target.value })} placeholder="favoriteGame" aria-label="Atributo" />
          <select value={c.op} onChange={(e) => set({ op: e.target.value })}>
            <option value="eq">es</option>
            <option value="neq">no es</option>
            <option value="gt">es mayor que</option>
            <option value="lt">es menor que</option>
            <option value="exists">existe</option>
            <option value="not_exists">no existe</option>
          </select>
          {!c.op.includes("exists") && (
            <input
              value={String(c.value ?? "")}
              onChange={(e) => set({ value: c.op === "gt" || c.op === "lt" ? Number(e.target.value) : e.target.value })}
              placeholder="ruleta"
              aria-label="Valor"
            />
          )}
        </>
      )}
      {c.kind === "consent" && (
        <>
          <select value={String(c.granted)} onChange={(e) => set({ granted: e.target.value === "true" })}>
            <option value="true">Aceptó recibir</option>
            <option value="false">No aceptó recibir</option>
          </select>
          <select value={c.channel} onChange={(e) => set({ channel: e.target.value })}>
            {Object.entries(CHANNEL_LABELS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </>
      )}
      {c.kind === "segment" && (
        <>
          <select value={c.op} onChange={(e) => set({ op: e.target.value as "in" | "not_in" })}>
            <option value="in">Está en</option>
            <option value="not_in">No está en</option>
          </select>
          <select value={c.segmentId} onChange={(e) => set({ segmentId: Number(e.target.value) })}>
            <option value={0}>Elige un segmento…</option>
            {segments.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </>
      )}
      <span className="grow" />
      <button type="button" className="btn btn-quiet btn-sm" onClick={onRemove} aria-label="Quitar condición">✕</button>
    </div>
  );
}
