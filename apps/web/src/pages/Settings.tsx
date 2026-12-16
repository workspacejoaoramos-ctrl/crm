import { useEffect, useState } from "react";
import { api, type Brand, type Limit } from "../lib/api";
import { useApi, useBrand, useToast } from "../lib/hooks";
import { CHANNELS, channelLabel, weekdayLabel } from "../lib/labels";
import { t, type Key } from "../i18n";

const TIMEZONES = [
  ["America/Mexico_City", "settings.tzCenter"],
  ["America/Cancun", "settings.tzSoutheast"],
  ["America/Chihuahua", "settings.tzPacificCenter"],
  ["America/Mazatlan", "settings.tzPacific"],
  ["America/Hermosillo", "settings.tzSonora"],
  ["America/Tijuana", "settings.tzNorthwest"],
] as const satisfies readonly (readonly [string, Key])[];

// The legal footer goes to players in Mexico: always es-MX, whatever the back-office language.

const DEFAULT_FOOTER_LONG =
  "{{brand}} opera bajo el permiso SEGOB {{permit}}. Prohibidos los juegos con apuesta para menores de edad. " +
  "Juega con responsabilidad: el juego es entretenimiento, no una fuente de ingresos.";
const DEFAULT_FOOTER_SHORT = "Permiso SEGOB {{permit}}. Prohibido para menores. Juega con responsabilidad.";

const WINDOWS: [number, Key][] = [
  [3600, "settings.perHour"],
  [86_400, "settings.perDay"],
  [604_800, "settings.perWeek"],
];

function fillFooter(template: string, b: Brand) {
  return template.replaceAll("{{permit}}", b.segobPermit || t("settings.noPermit")).replaceAll("{{brand}}", b.name);
}

export function SettingsPage() {
  const brand = useBrand();
  const { data, error, setData } = useApi<Brand>(`/brands/${brand}`);
  const [draft, setDraft] = useState<Brand | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const toast = useToast();

  // Seed the draft once per brand. Later server updates (the kill switch) must not wipe unsaved edits.
  useEffect(() => {
    if (data && (!draft || draft.id !== data.id)) setDraft(structuredClone(data));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);

  if (error) return <div className="page"><div className="notice notice-danger">{error.message}</div></div>;
  if (!draft || !data) return <div className="page muted">{t("common.loading")}</div>;

  const dirty = JSON.stringify(draft) !== JSON.stringify(data);
  const set = <K extends keyof Brand>(k: K, v: Brand[K]) => setDraft({ ...draft, [k]: v });

  const save = async () => {
    setSaving(true);
    setSaveError(null);
    try {
      const { id: _id, ...body } = draft;
      const updated = await api<Brand>(`/brands/${brand}`, { method: "PATCH", body });
      setData(updated);
      setDraft(structuredClone(updated));
      toast.show(t("settings.saved"));
    } catch (e) {
      setSaveError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const toggleChannelPause = async (channel: string) => {
    // The kill switch saves immediately: it is an emergency control, not a draft setting.
    const paused = data.pausedChannels.includes(channel)
      ? data.pausedChannels.filter((c) => c !== channel)
      : [...data.pausedChannels, channel];
    try {
      const updated = await api<Brand>(`/brands/${brand}`, { method: "PATCH", body: { pausedChannels: paused } });
      setData(updated);
      setDraft((d) => d && { ...d, pausedChannels: updated.pausedChannels });
      toast.show(t(paused.includes(channel) ? "settings.channelStopped" : "settings.channelResumed", { channel: channelLabel(channel) }));
    } catch (e) {
      toast.show((e as Error).message);
    }
  };

  const toggleDay = (d: number) => {
    const days = draft.sendWindow.days.includes(d)
      ? draft.sendWindow.days.filter((x) => x !== d)
      : [...draft.sendWindow.days, d].sort();
    if (days.length) set("sendWindow", { ...draft.sendWindow, days });
  };

  const setLimit = (i: number, patch: Partial<Limit>) => {
    const player = draft.sendLimits.player.map((l, j) => (j === i ? { ...l, ...patch } : l));
    set("sendLimits", { ...draft.sendLimits, player });
  };

  const windowInvalid = draft.sendWindow.endHour <= draft.sendWindow.startHour;

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>{t("settings.title")}</h1>
          <p>{t("settings.intro", { brand: data.name })}</p>
        </div>
        <button className="btn btn-primary" disabled={!dirty || saving || windowInvalid} onClick={save}>
          {saving ? t("common.saving") : t("common.saveChanges")}
        </button>
      </div>

      {!data.segobPermit && (
        <div className="notice notice-danger" style={{ marginBottom: 16 }}>
          {t("settings.missingPermit")}
        </div>
      )}
      {saveError && <div className="notice notice-danger" style={{ marginBottom: 16 }}>{saveError}</div>}

      <div className="settings-grid">
        <section className="panel panel-pad">
          <h2>{t("settings.stopTitle")}</h2>
          <p className="muted small">{t("settings.stopHelp")}</p>
          {CHANNELS.map((c) => {
            const paused = data.pausedChannels.includes(c);
            return (
              <div className="kill" key={c}>
                <div>
                  <strong>{channelLabel(c)}</strong>
                  <div className={paused ? "danger small" : "muted small"}>{paused ? t("settings.stopped") : t("settings.sending")}</div>
                </div>
                <button
                  className="switch"
                  role="switch"
                  aria-checked={!paused}
                  aria-label={`${channelLabel(c)}: ${paused ? t("settings.stopped") : t("settings.sending")}`}
                  onClick={() => toggleChannelPause(c)}
                />
              </div>
            );
          })}
        </section>

        <section className="panel panel-pad">
          <h2>{t("settings.legalTitle")}</h2>
          <label className="field">
            <span>{t("settings.tradeName")}</span>
            <input value={draft.name} onChange={(e) => set("name", e.target.value)} />
          </label>
          <label className="field">
            <span>{t("settings.permit")}</span>
            <input
              value={draft.segobPermit ?? ""}
              placeholder="DGJS/SCEVF/P-00/0000"
              onChange={(e) => set("segobPermit", e.target.value || null)}
            />
            <small>{t("settings.permitHelp")}</small>
          </label>
          <label className="field">
            <span>{t("settings.consent")}</span>
            <select value={draft.consentMode} onChange={(e) => set("consentMode", e.target.value as Brand["consentMode"])}>
              <option value="opt_in">{t("settings.consentOptIn")}</option>
              <option value="opt_out">{t("settings.consentOptOut")}</option>
            </select>
            <small>{t("settings.consentHelp")}</small>
          </label>
        </section>

        <section className="panel panel-pad">
          <h2>{t("settings.windowTitle")}</h2>
          <p className="muted small">{t("settings.windowHelp")}</p>
          <div style={{ display: "flex", gap: 12 }}>
            <label className="field" style={{ flex: 1 }}>
              <span>{t("settings.from")}</span>
              <select
                value={draft.sendWindow.startHour}
                onChange={(e) => set("sendWindow", { ...draft.sendWindow, startHour: Number(e.target.value) })}
              >
                {Array.from({ length: 24 }, (_, h) => (
                  <option key={h} value={h}>{String(h).padStart(2, "0")}:00</option>
                ))}
              </select>
            </label>
            <label className="field" style={{ flex: 1 }}>
              <span>{t("settings.to")}</span>
              <select
                value={draft.sendWindow.endHour}
                onChange={(e) => set("sendWindow", { ...draft.sendWindow, endHour: Number(e.target.value) })}
              >
                {Array.from({ length: 24 }, (_, h) => h + 1).map((h) => (
                  <option key={h} value={h}>{String(h).padStart(2, "0")}:00</option>
                ))}
              </select>
            </label>
          </div>
          {windowInvalid && <div className="danger small" style={{ marginBottom: 8 }}>{t("settings.windowInvalid")}</div>}
          {!windowInvalid && (draft.sendWindow.startHour < 8 || draft.sendWindow.endHour > 21) && (
            <div className="notice" style={{ marginBottom: 12 }}>
              {t("settings.windowWarning")}
            </div>
          )}
          <div className="field">
            <span>{t("settings.days")}</span>
            <div className="day-toggle" role="group" aria-label={t("settings.sendDays")}>
              {[1, 2, 3, 4, 5, 6, 7].map((d) => (
                <button key={d} aria-pressed={draft.sendWindow.days.includes(d)} onClick={() => toggleDay(d)}>
                  {weekdayLabel(d)}
                </button>
              ))}
            </div>
          </div>
          <label className="field">
            <span>{t("settings.defaultTz")}</span>
            <select value={draft.defaultTimezone} onChange={(e) => set("defaultTimezone", e.target.value)}>
              {TIMEZONES.map(([tz, label]) => (
                <option key={tz} value={tz}>{t(label)}</option>
              ))}
            </select>
          </label>
        </section>

        <section className="panel panel-pad">
          <h2>{t("settings.limitsTitle")}</h2>
          <p className="muted small">{t("settings.limitsHelp")}</p>
          <table className="data compact">
            <thead>
              <tr>
                <th>{t("settings.channel")}</th>
                <th className="num">{t("settings.max")}</th>
                <th>{t("settings.period")}</th>
              </tr>
            </thead>
            <tbody>
              {draft.sendLimits.player.map((l, i) => (
                <tr key={`${l.channel}-${i}`}>
                  <td>{l.channel === "*" ? t("settings.allChannels") : channelLabel(l.channel)}</td>
                  <td className="num">
                    <input
                      type="number"
                      min={1}
                      className="input-num"
                      aria-label={t("settings.maxOf", { channel: l.channel === "*" ? t("settings.allChannels") : channelLabel(l.channel) })}
                      value={l.max}
                      onChange={(e) => setLimit(i, { max: Math.max(1, Number(e.target.value)) })}
                    />
                  </td>
                  <td>
                    <select value={l.windowSeconds} onChange={(e) => setLimit(i, { windowSeconds: Number(e.target.value) })}>
                      {WINDOWS.some(([s]) => s === l.windowSeconds) ? null : <option value={l.windowSeconds}>{t("settings.seconds", { n: l.windowSeconds })}</option>}
                      {WINDOWS.map(([s, label]) => (
                        <option key={s} value={s}>{t(label)}</option>
                      ))}
                    </select>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <label className="field" style={{ marginTop: 12 }}>
            <span>{t("settings.minInterval")}</span>
            <select
              value={draft.sendLimits.minIntervalSeconds}
              onChange={(e) => set("sendLimits", { ...draft.sendLimits, minIntervalSeconds: Number(e.target.value) })}
            >
              {[0, 300, 900, 1800, 3600, 7200, 14_400].map((s) => (
                <option key={s} value={s}>{s === 0 ? t("settings.noInterval") : s < 3600 ? t("settings.minutesN", { n: s / 60 }) : t("settings.hoursN", { n: s / 3600 })}</option>
              ))}
            </select>
          </label>
        </section>

        <section className="panel panel-pad span">
          <h2>{t("settings.footerTitle")}</h2>
          <p className="muted small">
            {t("settings.footerHelp", { brandToken: "{{brand}}", permitToken: "{{permit}}" })} {t("settings.footerPlayerNote")}
          </p>
          <div className="settings-grid">
            <div>
              <label className="field">
                <span>{t("settings.footerLong")}</span>
                <textarea
                  rows={4}
                  value={draft.footerLong ?? ""}
                  placeholder={DEFAULT_FOOTER_LONG}
                  onChange={(e) => set("footerLong", e.target.value || null)}
                />
              </label>
              <div className="footer-preview">{fillFooter(draft.footerLong ?? DEFAULT_FOOTER_LONG, draft)}</div>
            </div>
            <div>
              <label className="field">
                <span>{t("settings.footerShort")}</span>
                <textarea
                  rows={4}
                  value={draft.footerShort ?? ""}
                  placeholder={DEFAULT_FOOTER_SHORT}
                  onChange={(e) => set("footerShort", e.target.value || null)}
                />
              </label>
              <div className="footer-preview">
                {fillFooter(draft.footerShort ?? DEFAULT_FOOTER_SHORT, draft)}
                <div className="muted" style={{ marginTop: 6 }}>
                  {t("settings.footerChars", { n: fillFooter(draft.footerShort ?? DEFAULT_FOOTER_SHORT, draft).length })}
                </div>
              </div>
            </div>
          </div>
        </section>
      </div>
      {toast.message && <div className="toast" role="status">{toast.message}</div>}
    </div>
  );
}
