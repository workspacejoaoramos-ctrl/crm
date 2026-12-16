import type { NodeCatalog, SegmentFields, SegmentSummary } from "../lib/api";
import { eventLabel, fmtNum, nodeDescription, nodeLabel } from "../lib/labels";
import { t } from "../i18n";
import { ConditionBuilder, emptyGroup, type Group } from "./ConditionBuilder";
import { Glyph } from "./Glyph";

interface Props {
  type: string;
  config: Record<string, unknown>;
  onChange: (config: Record<string, unknown>) => void;
  onDelete?: () => void;
  /** Inside the step dialog: the dialog shows the title and the delete action. */
  inModal?: boolean;
  catalog: NodeCatalog;
  fields: SegmentFields;
  segments: SegmentSummary[];
  errors: string[];
  readOnlyNote?: string;
}

/** Approximate length of the short legal footer the dispatcher appends to marketing SMS. */
const SMS_FOOTER_CHARS = 80;

export function Inspector({ type, config: c, onChange, onDelete, inModal = false, catalog, fields, segments, errors }: Props) {
  const set = (patch: Record<string, unknown>) => onChange({ ...c, ...patch });
  const meta = catalog[type];
  const str = (k: string) => String(c[k] ?? "");
  const isSend = type.startsWith("send_");

  return (
    <div>
      {!inModal && (
        <div className={`inspector-head g-${meta?.group}`}>
          <Glyph type={type} />
          <div>
            <h2>{nodeLabel(type)}</h2>
            <p>{nodeDescription(type)}</p>
          </div>
        </div>
      )}
      {errors.length > 0 && (
        <div className="notice notice-danger" style={{ marginBottom: 12 }}>
          {errors.map((e) => <div key={e}>{e}</div>)}
        </div>
      )}

      {type === "trigger_event" && (
        <>
          <label className="field">
            <span>{t("inspector.whenHappens")}</span>
            <select value={str("eventType")} onChange={(e) => set({ eventType: e.target.value })}>
              <option value="">{t("inspector.chooseEvent")}</option>
              {fields.eventTypes.map((t) => <option key={t} value={t}>{eventLabel(t)}</option>)}
            </select>
          </label>
          <MinAmount config={c} onChange={onChange} />
          <label className="field">
            <span>{t("inspector.onlySegment")}</span>
            <select value={Number(c.segmentId ?? 0)} onChange={(e) => set({ segmentId: Number(e.target.value) || undefined })}>
              <option value={0}>{t("inspector.allPlayers")}</option>
              {segments.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </label>
        </>
      )}

      {(type === "trigger_segment_entry" || type === "trigger_schedule") && (
        <label className="field">
          <span>{t("inspector.segment")}</span>
          <select value={Number(c.segmentId ?? 0)} onChange={(e) => set({ segmentId: Number(e.target.value) || undefined })}>
            <option value={0}>{t("inspector.chooseSegment")}</option>
            {segments.map((s) => <option key={s.id} value={s.id}>{s.name} ({fmtNum(s.memberCount)})</option>)}
          </select>
          {type === "trigger_segment_entry" && <small>{t("inspector.segmentEntryHelp")}</small>}
        </label>
      )}
      {type === "trigger_schedule" && <ScheduleFields cron={str("cron")} onChange={(cron) => set({ cron })} />}

      {isSend && (
        <>
          <div className="field">
            <span>{t("inspector.messageType")}</span>
            <div className="segmented" role="group">
              <button type="button" aria-pressed={c.category !== "operational"} onClick={() => set({ category: "marketing" })}>{t("inspector.marketing")}</button>
              <button type="button" aria-pressed={c.category === "operational"} onClick={() => set({ category: "operational" })}>{t("inspector.operational")}</button>
            </div>
            <small>
              {c.category === "operational"
                ? t("inspector.operationalHelp")
                : t("inspector.marketingHelp")}
            </small>
          </div>
          {type === "send_email" ? (
            <label className="field">
              <span>{t("inspector.subject")}</span>
              <input value={str("subject")} onChange={(e) => set({ subject: e.target.value })} placeholder="¡Hola {{ player.firstName }}!" />
            </label>
          ) : type !== "send_sms" ? (
            <label className="field">
              <span>{t("inspector.title")}</span>
              <input value={str("title")} onChange={(e) => set({ title: e.target.value })} />
            </label>
          ) : null}
          <label className="field">
            <span>{type === "send_email" ? t("inspector.text") : t("inspector.message")}</span>
            <textarea value={str("text")} onChange={(e) => set({ text: e.target.value })} rows={type === "send_email" ? 6 : 4} />
            {type === "send_sms" && <SmsCounter text={str("text")} marketing={c.category !== "operational"} />}
            <small>{t("inspector.variables")}: {"{{ player.firstName }}"}, {"{{ player.depositTotal }}"}, {"{{ event.amount }}"}</small>
            <small>{t("inspector.playerLanguage")}</small>
          </label>
          {type === "send_email" && (
            <label className="field">
              <span>{t("inspector.html")}</span>
              <textarea value={str("html")} onChange={(e) => set({ html: e.target.value || undefined })} rows={4} placeholder={t("inspector.htmlPlaceholder")} />
            </label>
          )}
          {c.category !== "operational" && (
            <div className="footer-preview">{t("inspector.footerNote")}</div>
          )}
        </>
      )}

      {type === "delay" && (
        <div className="field">
          <span>{t("inspector.wait")}</span>
          <div className="row">
            <input type="number" min={1} value={Number(c.amount ?? 1)} onChange={(e) => set({ amount: Number(e.target.value) })} style={{ width: 90 }} />
            <select value={str("unit")} onChange={(e) => set({ unit: e.target.value })}>
              <option value="minutes">{t("inspector.minutes")}</option>
              <option value="hours">{t("inspector.hours")}</option>
              <option value="days">{t("inspector.days")}</option>
            </select>
          </div>
        </div>
      )}

      {type === "wait_until" && (
        <label className="field">
          <span>{t("inspector.playerTime")}</span>
          <input type="time" value={str("time")} onChange={(e) => set({ time: e.target.value })} style={{ width: 130 }} />
          <small>{t("inspector.playerTimeHelp")}</small>
        </label>
      )}

      {type === "wait_event" && (
        <>
          <label className="field">
            <span>{t("inspector.waitFor")}</span>
            <select value={str("eventType")} onChange={(e) => set({ eventType: e.target.value })}>
              {fields.eventTypes.map((t) => <option key={t} value={t}>{eventLabel(t)}</option>)}
            </select>
          </label>
          <label className="field">
            <span>{t("inspector.maxHours")}</span>
            <input type="number" min={1} value={Number(c.timeoutHours ?? 24)} onChange={(e) => set({ timeoutHours: Number(e.target.value) })} style={{ width: 110 }} />
            <small>{t("inspector.timeoutHelp")}</small>
          </label>
        </>
      )}

      {type === "split" && <SplitFields config={c} onChange={onChange} />}

      {type === "check_profile" && (
        <div className="field">
          <span>{t("inspector.ifMatches")}</span>
          <ConditionBuilder value={(c.definition as Group) ?? emptyGroup()} onChange={(definition) => set({ definition })} fields={fields} segments={segments} />
        </div>
      )}

      {(type === "add_tag" || type === "remove_tag") && (
        <label className="field">
          <span>{t("inspector.tag")}</span>
          <input value={str("tag")} onChange={(e) => set({ tag: e.target.value })} placeholder="bienvenida_completa" />
        </label>
      )}

      {type === "webhook" && (
        <label className="field">
          <span>URL</span>
          <input type="url" value={str("url")} onChange={(e) => set({ url: e.target.value })} placeholder="https://" />
          <small>{t("inspector.webhookHelp")}</small>
        </label>
      )}

      {type === "grant_bonus" && (
        <>
          <label className="field">
            <span>{t("inspector.bonusId")}</span>
            <input value={str("bonusTemplateId")} onChange={(e) => set({ bonusTemplateId: e.target.value })} placeholder="giros-gratis-50" />
            <small>{t("inspector.bonusHelp")}</small>
          </label>
          <div className="row">
            <label className="field grow">
              <span>{t("inspector.bonusCost")}</span>
              <input type="number" min={1} value={Number(c.cost ?? 0)} onChange={(e) => set({ cost: Number(e.target.value) })} />
            </label>
            <label className="field grow">
              <span>{t("inspector.bonusBudget")}</span>
              <input type="number" min={1} value={Number(c.dailyBudget ?? 0)} onChange={(e) => set({ dailyBudget: Number(e.target.value) })} />
            </label>
          </div>
          <small className="muted">{t("inspector.bonusLimitHelp")}</small>
        </>
      )}

      {type === "goal" && (
        <label className="field">
          <span>{t("inspector.goalName")}</span>
          <input value={str("name")} onChange={(e) => set({ name: e.target.value })} placeholder="primer_deposito" />
        </label>
      )}

      {type === "stop" && <p className="muted">{t("inspector.stopHelp")}</p>}

      {!inModal && onDelete && (
        <>
          <hr />
          <button className="btn btn-danger btn-sm" onClick={onDelete}>
            {t("inspector.deleteStep")}
          </button>
        </>
      )}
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
      <span>{t("inspector.minAmount")}</span>
      <input
        type="number"
        min={0}
        value={min?.value ?? ""}
        placeholder={t("inspector.anyAmount")}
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
      {t(marketing ? "inspector.smsCountFooter" : "inspector.smsCount", { total, parts })}
      {unicode ? ` ${t("inspector.smsUnicode")}` : ""}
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
      <span>{t("inspector.when")}</span>
      <div className="row">
        <select value={days} onChange={(e) => build(hour, minute, e.target.value)}>
          <option value="*">{t("inspector.everyDay")}</option>
          <option value="1-5">{t("inspector.weekdays")}</option>
          <option value="1">{t("inspector.mondays")}</option>
          <option value="2">{t("inspector.tuesdays")}</option>
          <option value="3">{t("inspector.wednesdays")}</option>
          <option value="4">{t("inspector.thursdays")}</option>
          <option value="5">{t("inspector.fridays")}</option>
          <option value="6">{t("inspector.saturdays")}</option>
          <option value="0">{t("inspector.sundays")}</option>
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
      <small>{t("inspector.scheduleHelp")}</small>
    </div>
  );
}

function SplitFields({ config: c, onChange }: { config: Record<string, unknown>; onChange: (c: Record<string, unknown>) => void }) {
  const branches = (c.branches as { id: string; label: string; percent: number; control?: boolean }[] | undefined) ?? [];
  const total = branches.reduce((s, b) => s + b.percent, 0);
  const update = (i: number, patch: Partial<(typeof branches)[number]>) => onChange({ ...c, branches: branches.map((b, j) => (j === i ? { ...b, ...patch } : b)) });
  return (
    <div className="field">
      <span>{t("inspector.branches")}</span>
      {branches.map((b, i) => (
        <div className="branch-row" key={b.id}>
          <input value={b.label} onChange={(e) => update(i, { label: e.target.value })} aria-label={t("inspector.branchName")} />
          <input type="number" min={0} max={100} value={b.percent} onChange={(e) => update(i, { percent: Number(e.target.value) })} aria-label={t("inspector.percent")} />
          <span className="muted">%</span>
          <label className="muted" title={t("inspector.controlTitle")}>
            <input type="checkbox" checked={!!b.control} onChange={(e) => update(i, { control: e.target.checked })} />
            {t("inspector.control")}
          </label>
          {branches.length > 2 ? (
            <button type="button" className="btn btn-quiet btn-sm" onClick={() => onChange({ ...c, branches: branches.filter((_, j) => j !== i) })} aria-label={t("inspector.removeBranch")}>✕</button>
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
          {t("inspector.addBranch")}
        </button>
        <span className={total === 100 ? "muted" : "err-text"}>{t("inspector.sum", { n: total })}</span>
      </div>
      <small>{t("inspector.controlHelp")}</small>
    </div>
  );
}
