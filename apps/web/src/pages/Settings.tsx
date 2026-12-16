import { useEffect, useState } from "react";
import { api, type Brand, type Limit } from "../lib/api";
import { useApi, useBrand, useToast } from "../lib/hooks";
import { CHANNEL_LABELS, WEEKDAYS } from "../lib/labels";

const TIMEZONES = [
  ["America/Mexico_City", "Centro (CDMX, Guadalajara, Monterrey)"],
  ["America/Cancun", "Sureste (Quintana Roo)"],
  ["America/Chihuahua", "Pacífico-Centro (Chihuahua)"],
  ["America/Mazatlan", "Pacífico (Sinaloa, Nayarit, BCS)"],
  ["America/Hermosillo", "Sonora"],
  ["America/Tijuana", "Noroeste (Baja California)"],
] as const;

const DEFAULT_FOOTER_LONG =
  "{{brand}} opera bajo el permiso SEGOB {{permit}}. Prohibidos los juegos con apuesta para menores de edad. " +
  "Juega con responsabilidad: el juego es entretenimiento, no una fuente de ingresos.";
const DEFAULT_FOOTER_SHORT = "Permiso SEGOB {{permit}}. Prohibido para menores. Juega con responsabilidad.";

const WINDOWS: [number, string][] = [
  [3600, "por hora"],
  [86_400, "por día"],
  [604_800, "por semana"],
];

function fillFooter(template: string, b: Brand) {
  return template.replaceAll("{{permit}}", b.segobPermit || "[sin permiso]").replaceAll("{{brand}}", b.name);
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
  if (!draft || !data) return <div className="page muted">Cargando…</div>;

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
      toast.show("Cambios guardados");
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
      toast.show(paused.includes(channel) ? `${CHANNEL_LABELS[channel]} detenido` : `${CHANNEL_LABELS[channel]} reanudado`);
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
          <h1>Marca y cumplimiento</h1>
          <p>Reglas que el motor aplica a cada envío de {data.name}, sin importar qué jornada lo origine.</p>
        </div>
        <button className="btn btn-primary" disabled={!dirty || saving || windowInvalid} onClick={save}>
          {saving ? "Guardando…" : "Guardar cambios"}
        </button>
      </div>

      {!data.segobPermit && (
        <div className="notice notice-danger" style={{ marginBottom: 16 }}>
          Falta el número de permiso SEGOB. Sin él se bloquean todos los envíos de marketing.
        </div>
      )}
      {saveError && <div className="notice notice-danger" style={{ marginBottom: 16 }}>{saveError}</div>}

      <div className="settings-grid">
        <section className="panel panel-pad">
          <h2>Detener envíos</h2>
          <p className="muted small">Pausa un canal de inmediato para toda la marca. Los mensajes en curso quedan bloqueados, no se reprograman.</p>
          {["email", "sms", "push", "popup", "inbox"].map((c) => {
            const paused = data.pausedChannels.includes(c);
            return (
              <div className="kill" key={c}>
                <div>
                  <strong>{CHANNEL_LABELS[c]}</strong>
                  <div className={paused ? "danger small" : "muted small"}>{paused ? "Detenido" : "Enviando"}</div>
                </div>
                <button
                  className="switch"
                  role="switch"
                  aria-checked={!paused}
                  aria-label={`${CHANNEL_LABELS[c]}: ${paused ? "detenido" : "enviando"}`}
                  onClick={() => toggleChannelPause(c)}
                />
              </div>
            );
          })}
        </section>

        <section className="panel panel-pad">
          <h2>Identidad legal</h2>
          <label className="field">
            <span>Nombre comercial</span>
            <input value={draft.name} onChange={(e) => set("name", e.target.value)} />
          </label>
          <label className="field">
            <span>Permiso SEGOB</span>
            <input
              value={draft.segobPermit ?? ""}
              placeholder="DGJS/SCEVF/P-00/0000"
              onChange={(e) => set("segobPermit", e.target.value || null)}
            />
            <small>Aparece en el pie de cada mensaje (Reglamento de la Ley Federal de Juegos y Sorteos, art. 9).</small>
          </label>
          <label className="field">
            <span>Consentimiento de marketing</span>
            <select value={draft.consentMode} onChange={(e) => set("consentMode", e.target.value as Brand["consentMode"])}>
              <option value="opt_in">Solo con aceptación expresa (opt-in)</option>
              <option value="opt_out">Permitido salvo rechazo (opt-out)</option>
            </select>
            <small>Opt-in es el criterio más seguro bajo la LFPDPPP. Confírmalo con el área legal.</small>
          </label>
        </section>

        <section className="panel panel-pad">
          <h2>Horario de envío</h2>
          <p className="muted small">Se calcula en la zona horaria de cada jugador. Fuera de horario, el mensaje espera a la siguiente ventana.</p>
          <div style={{ display: "flex", gap: 12 }}>
            <label className="field" style={{ flex: 1 }}>
              <span>Desde</span>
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
              <span>Hasta</span>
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
          {windowInvalid && <div className="danger small" style={{ marginBottom: 8 }}>La hora final debe ser posterior a la inicial.</div>}
          {!windowInvalid && (draft.sendWindow.startHour < 8 || draft.sendWindow.endHour > 21) && (
            <div className="notice" style={{ marginBottom: 12 }}>
              El horario sale del rango de 08:00 a 21:00 que tomamos como referencia para México. Úsalo solo en pruebas.
            </div>
          )}
          <div className="field">
            <span>Días</span>
            <div className="day-toggle" role="group" aria-label="Días de envío">
              {WEEKDAYS.map((label, i) => (
                <button key={label} aria-pressed={draft.sendWindow.days.includes(i + 1)} onClick={() => toggleDay(i + 1)}>
                  {label}
                </button>
              ))}
            </div>
          </div>
          <label className="field">
            <span>Zona horaria si el jugador no tiene una</span>
            <select value={draft.defaultTimezone} onChange={(e) => set("defaultTimezone", e.target.value)}>
              {TIMEZONES.map(([tz, label]) => (
                <option key={tz} value={tz}>{label}</option>
              ))}
            </select>
          </label>
        </section>

        <section className="panel panel-pad">
          <h2>Límites por jugador</h2>
          <p className="muted small">Evitan la saturación aunque varias jornadas coincidan. Los mensajes operativos (por ejemplo, retiros) no cuentan.</p>
          <table className="data compact">
            <thead>
              <tr>
                <th>Canal</th>
                <th className="num">Máximo</th>
                <th>Periodo</th>
              </tr>
            </thead>
            <tbody>
              {draft.sendLimits.player.map((l, i) => (
                <tr key={`${l.channel}-${i}`}>
                  <td>{l.channel === "*" ? "Todos los canales" : CHANNEL_LABELS[l.channel] ?? l.channel}</td>
                  <td className="num">
                    <input
                      type="number"
                      min={1}
                      className="input-num"
                      aria-label={`Máximo de ${l.channel}`}
                      value={l.max}
                      onChange={(e) => setLimit(i, { max: Math.max(1, Number(e.target.value)) })}
                    />
                  </td>
                  <td>
                    <select value={l.windowSeconds} onChange={(e) => setLimit(i, { windowSeconds: Number(e.target.value) })}>
                      {WINDOWS.some(([s]) => s === l.windowSeconds) ? null : <option value={l.windowSeconds}>{l.windowSeconds} s</option>}
                      {WINDOWS.map(([s, label]) => (
                        <option key={s} value={s}>{label}</option>
                      ))}
                    </select>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <label className="field" style={{ marginTop: 12 }}>
            <span>Separación mínima entre mensajes al mismo jugador</span>
            <select
              value={draft.sendLimits.minIntervalSeconds}
              onChange={(e) => set("sendLimits", { ...draft.sendLimits, minIntervalSeconds: Number(e.target.value) })}
            >
              {[0, 300, 900, 1800, 3600, 7200, 14_400].map((s) => (
                <option key={s} value={s}>{s === 0 ? "Sin separación" : s < 3600 ? `${s / 60} minutos` : `${s / 3600} h`}</option>
              ))}
            </select>
          </label>
        </section>

        <section className="panel panel-pad span">
          <h2>Pie legal</h2>
          <p className="muted small">
            Se agrega solo al final de cada mensaje. Usa {"{{brand}}"} y {"{{permit}}"}. Vacío usa el texto predeterminado, que debe validar
            un asesor en juegos y sorteos.
          </p>
          <div className="settings-grid">
            <div>
              <label className="field">
                <span>Email y buzón</span>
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
                <span>SMS, push y popup</span>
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
                  {fillFooter(draft.footerShort ?? DEFAULT_FOOTER_SHORT, draft).length} caracteres que se restan de cada SMS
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
