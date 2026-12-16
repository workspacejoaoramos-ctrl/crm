import type { SegmentFields, SegmentSummary } from "../lib/api";
import { CHANNELS, channelLabel, eventLabel, fieldLabel } from "../lib/labels";
import { t, type Key } from "../i18n";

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

const NUMBER_OPS = ["gte", "gt", "eq", "neq", "lte", "lt"] as const;
const DATE_OPS = ["within_last_days", "not_within_last_days", "after", "before", "is_empty", "is_not_empty"] as const;

const KINDS: [Condition["kind"], Key][] = [
  ["number", "cond.kindNumber"],
  ["date", "cond.kindDate"],
  ["activity", "cond.kindActivity"],
  ["text", "cond.kindText"],
  ["tag", "cond.kindTag"],
  ["attribute", "cond.kindAttribute"],
  ["consent", "cond.kindConsent"],
  ["segment", "cond.kindSegment"],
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
  const joiner = value.combinator === "and" ? t("cond.and") : t("cond.or");

  return (
    <div className="group">
      <div className="group-head">
        <span className="muted">{t("cond.match")}</span>
        <div className="match-toggle" role="group" aria-label={t("cond.combine")}>
          <button type="button" aria-pressed={value.combinator === "and"} onClick={() => onChange({ ...value, combinator: "and" })}>
            {t("cond.all")}
          </button>
          <button type="button" aria-pressed={value.combinator === "or"} onClick={() => onChange({ ...value, combinator: "or" })}>
            {t("cond.any")}
          </button>
        </div>
        <span className="muted">{t("cond.ofFollowing")}</span>
        <label className="row muted" style={{ gap: 4 }}>
          <input type="checkbox" checked={!!value.negate} onChange={(e) => onChange({ ...value, negate: e.target.checked })} />
          {t("cond.exclude")}
        </label>
        <span className="grow" />
        {depth > 0 && <button type="button" className="btn btn-quiet btn-sm" onClick={() => onChange({ ...value, conditions: [] })} aria-label={t("cond.clearGroup")}>{t("cond.clear")}</button>}
      </div>

      {value.conditions.length === 0 && <div className="muted" style={{ padding: "4px 0 8px" }}>{t("cond.noConditions")}</div>}

      {value.conditions.map((c, i) => (
        <div key={i}>
          {i > 0 && <div className="joiner">{joiner}</div>}
          {c.kind === "group" ? (
            <div className="row" style={{ alignItems: "flex-start" }}>
              <div className="grow">
                <ConditionBuilder value={c} onChange={(g) => update(i, g)} fields={fields} segments={segments} depth={depth + 1} />
              </div>
              <button type="button" className="btn-remove" onClick={() => remove(i)} aria-label={t("cond.removeGroup")} />
            </div>
          ) : (
            <ConditionRow value={c} onChange={(x) => update(i, x)} onRemove={() => remove(i)} fields={fields} segments={segments} />
          )}
        </div>
      ))}

      <div className="row" style={{ marginTop: 8 }}>
        <select
          className="add-cond"
          aria-label={t("cond.addCondition")}
          value=""
          onChange={(e) => {
            if (!e.target.value) return;
            onChange({ ...value, conditions: [...value.conditions, defaultCondition(e.target.value as Condition["kind"], fields)] });
          }}
        >
          <option value="">{t("cond.addConditionOption")}</option>
          {KINDS.map(([k, label]) => (
            <option key={k} value={k}>
              {t(label)}
            </option>
          ))}
        </select>
        {depth < 3 && (
          <button type="button" className="btn btn-sm btn-outline-gold" onClick={() => onChange({ ...value, conditions: [...value.conditions, emptyGroup()] })}>
            {t("cond.addGroup")}
          </button>
        )}
      </div>
    </div>
  );
}

function ConditionRow({ value: c, onChange, onRemove, fields, segments }: { value: Condition; onChange: (c: Condition) => void; onRemove: () => void; fields: SegmentFields; segments: SegmentSummary[] }) {
  const set = (patch: Partial<Condition>) => onChange({ ...c, ...patch } as Condition);
  const numberOps = NUMBER_OPS.map((v) => <option key={v} value={v}>{t(`cond.${v}`)}</option>);

  return (
    <div className="cond">
      {c.kind === "number" && (
        <>
          <select value={c.field} onChange={(e) => set({ field: e.target.value })}>
            {fields.number.map((f) => <option key={f.id} value={f.id}>{fieldLabel(f.id)}</option>)}
          </select>
          <select value={c.op} onChange={(e) => set({ op: e.target.value })}>{numberOps}</select>
          <input type="number" value={c.value} onChange={(e) => set({ value: Number(e.target.value) })} style={{ width: 110 }} />
        </>
      )}
      {c.kind === "date" && (
        <>
          <select value={c.field} onChange={(e) => set({ field: e.target.value })}>
            {fields.date.map((f) => <option key={f.id} value={f.id}>{fieldLabel(f.id)}</option>)}
          </select>
          <select value={c.op} onChange={(e) => set({ op: e.target.value, value: e.target.value.includes("within") ? 7 : e.target.value.includes("empty") ? undefined : new Date().toISOString().slice(0, 10) })}>
            {DATE_OPS.map((v) => <option key={v} value={v}>{t(`cond.${v}`)}</option>)}
          </select>
          {c.op.includes("within") && (
            <>
              <input type="number" min={1} value={Number(c.value ?? 7)} onChange={(e) => set({ value: Number(e.target.value) })} style={{ width: 80 }} />
              <span className="muted">{t("common.days")}</span>
            </>
          )}
          {(c.op === "before" || c.op === "after") && <input type="date" value={String(c.value ?? "")} onChange={(e) => set({ value: e.target.value })} />}
        </>
      )}
      {c.kind === "activity" && (
        <>
          <select value={c.metric} onChange={(e) => set({ metric: e.target.value as "count" | "sum" })}>
            <option value="count">{t("cond.countOf")}</option>
            <option value="sum">{t("cond.sumOf")}</option>
          </select>
          <select value={c.eventType} onChange={(e) => set({ eventType: e.target.value })}>
            {fields.eventTypes.map((t) => <option key={t} value={t}>{eventLabel(t)}</option>)}
          </select>
          <span className="muted">{t("cond.in")}</span>
          <input type="number" min={1} value={c.windowDays} onChange={(e) => set({ windowDays: Number(e.target.value) })} style={{ width: 70 }} />
          <span className="muted">{t("common.days")}</span>
          <select value={c.op} onChange={(e) => set({ op: e.target.value })}>{numberOps}</select>
          <input type="number" value={c.value} onChange={(e) => set({ value: Number(e.target.value) })} style={{ width: 100 }} />
        </>
      )}
      {c.kind === "text" && (
        <>
          <select value={c.field} onChange={(e) => set({ field: e.target.value, value: e.target.value === "rg_status" ? "none" : "" })}>
            {fields.text.map((f) => <option key={f.id} value={f.id}>{fieldLabel(f.id)}</option>)}
          </select>
          <select value={c.op} onChange={(e) => set({ op: e.target.value })}>
            <option value="eq">{t("cond.is")}</option>
            <option value="neq">{t("cond.isNot")}</option>
          </select>
          {c.field === "rg_status" ? (
            <select value={String(c.value)} onChange={(e) => set({ value: e.target.value })}>
              <option value="none">{t("cond.rgNone")}</option>
              <option value="self_exclusion">{t("cond.rgSelfExclusion")}</option>
              <option value="cooling_off">{t("cond.rgCoolingOff")}</option>
            </select>
          ) : (
            <input value={String(c.value)} onChange={(e) => set({ value: e.target.value })} placeholder={c.field === "country" ? "MX" : ""} style={{ width: 160 }} />
          )}
        </>
      )}
      {c.kind === "tag" && (
        <>
          <span className="muted">{t("cond.kindTag")}</span>
          <select value={c.op} onChange={(e) => set({ op: e.target.value as "has" | "not_has" })}>
            <option value="has">{t("cond.has")}</option>
            <option value="not_has">{t("cond.notHas")}</option>
          </select>
          <input value={c.value} onChange={(e) => set({ value: e.target.value })} placeholder="vip" />
        </>
      )}
      {c.kind === "attribute" && (
        <>
          <input value={c.key} onChange={(e) => set({ key: e.target.value })} placeholder="favoriteGame" aria-label={t("cond.attribute")} />
          <select value={c.op} onChange={(e) => set({ op: e.target.value })}>
            <option value="eq">{t("cond.is")}</option>
            <option value="neq">{t("cond.isNot")}</option>
            <option value="gt">{t("cond.gt")}</option>
            <option value="lt">{t("cond.lt")}</option>
            <option value="exists">{t("cond.exists")}</option>
            <option value="not_exists">{t("cond.notExists")}</option>
          </select>
          {!c.op.includes("exists") && (
            <input
              value={String(c.value ?? "")}
              onChange={(e) => set({ value: c.op === "gt" || c.op === "lt" ? Number(e.target.value) : e.target.value })}
              placeholder="ruleta"
              aria-label={t("cond.value")}
            />
          )}
        </>
      )}
      {c.kind === "consent" && (
        <>
          <select value={String(c.granted)} onChange={(e) => set({ granted: e.target.value === "true" })}>
            <option value="true">{t("cond.consented")}</option>
            <option value="false">{t("cond.notConsented")}</option>
          </select>
          <select value={c.channel} onChange={(e) => set({ channel: e.target.value })}>
            {CHANNELS.map((k) => <option key={k} value={k}>{channelLabel(k)}</option>)}
          </select>
        </>
      )}
      {c.kind === "segment" && (
        <>
          <select value={c.op} onChange={(e) => set({ op: e.target.value as "in" | "not_in" })}>
            <option value="in">{t("cond.inSegment")}</option>
            <option value="not_in">{t("cond.notInSegment")}</option>
          </select>
          <select value={c.segmentId} onChange={(e) => set({ segmentId: Number(e.target.value) })}>
            <option value={0}>{t("cond.chooseSegment")}</option>
            {segments.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </>
      )}
      <span className="grow" />
      <button type="button" className="btn-remove" onClick={onRemove} aria-label={t("cond.removeCondition")} />
    </div>
  );
}
