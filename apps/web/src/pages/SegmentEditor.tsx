import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { api, type SegmentFields, type SegmentSummary } from "../lib/api";
import { useApi, useBrand, useToast } from "../lib/hooks";
import { fmtNum } from "../lib/labels";
import { t } from "../i18n";
import { ConditionBuilder, emptyGroup, type Group } from "../components/ConditionBuilder";

interface Preview {
  count: number;
  sample: { id: number; externalId: string }[];
}

export function SegmentEditor() {
  const { id } = useParams();
  const isNew = id === "nuevo";
  const brand = useBrand();
  const navigate = useNavigate();
  const toast = useToast();
  const { data: fields } = useApi<SegmentFields>("/segment-fields");
  const { data: segments } = useApi<SegmentSummary[]>(`/brands/${brand}/segments`);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [definition, setDefinition] = useState<Group>(emptyGroup());
  const [preview, setPreview] = useState<Preview | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [counting, setCounting] = useState(false);
  const [saving, setSaving] = useState(false);
  const seq = useRef(0);

  useEffect(() => {
    if (isNew) return;
    api<{ name: string; description: string; definition: Group }>(`/brands/${brand}/segments/${id}`).then((s) => {
      setName(s.name);
      setDescription(s.description);
      setDefinition(s.definition ?? emptyGroup());
    });
  }, [brand, id, isNew]);

  // Live audience size, debounced: the analyst sees the effect of each condition as they build it.
  useEffect(() => {
    const mine = ++seq.current;
    setCounting(true);
    const timer = setTimeout(async () => {
      try {
        const p = await api<Preview>(`/brands/${brand}/segments/preview`, { method: "POST", body: { definition } });
        if (mine === seq.current) {
          setPreview(p);
          setPreviewError(null);
        }
      } catch (e) {
        if (mine === seq.current) setPreviewError((e as Error).message);
      } finally {
        if (mine === seq.current) setCounting(false);
      }
    }, 500);
    return () => clearTimeout(timer);
  }, [definition, brand]);

  async function save() {
    if (!name.trim()) {
      toast.show(t("segments.needName"));
      return;
    }
    setSaving(true);
    try {
      const body = { name, description, definition };
      if (isNew) {
        const r = await api<{ id: number; memberCount: number }>(`/brands/${brand}/segments`, { method: "POST", body });
        navigate(`/segmentos/${r.id}`, { replace: true });
        toast.show(t("segments.created", { n: fmtNum(r.memberCount) }));
      } else {
        const r = await api<{ memberCount: number }>(`/brands/${brand}/segments/${id}`, { method: "PUT", body });
        toast.show(t("segments.saved", { n: fmtNum(r.memberCount) }));
      }
    } catch (e) {
      toast.show(t("common.notSaved", { error: (e as Error).message }));
    } finally {
      setSaving(false);
    }
  }

  if (!fields) return <div className="page muted">{t("common.loading")}</div>;

  return (
    <div className="page">
      <div className="crumbs">
        <Link to="/segmentos">{t("segments.title")}</Link>
        {!isNew && <> / {t("common.id")}: {id}</>}
      </div>
      <div className="page-head">
        <h1 className="row">
          <Link to="/segmentos" className="back-link" aria-label={t("segments.title")}>
            <svg viewBox="0 0 16 16" width="18" height="18" aria-hidden="true"><path d="M13 8H3m4-4L3 8l4 4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
          </Link>
          {isNew ? t("segments.new") : name || t("segments.segment")}
        </h1>
        <button className="btn btn-primary" onClick={save} disabled={saving}>
          {isNew ? t("segments.create") : t("common.saveChanges")}
        </button>
      </div>
      <div className="seg-layout">
        <div>
          <section className="card" style={{ marginBottom: 14 }}>
            <header className="card-head"><span className="card-dot" aria-hidden="true" />{t("segments.details")}</header>
            <div className="form-rows">
              <label className="form-row">
                <span className="form-label">{t("segments.name")} <i>*</i></span>
                <input value={name} onChange={(e) => setName(e.target.value)} placeholder={t("segments.namePlaceholder")} />
              </label>
              <label className="form-row">
                <span className="form-label">{t("segments.description")}</span>
                <input value={description} onChange={(e) => setDescription(e.target.value)} placeholder={t("segments.descriptionPlaceholder")} />
              </label>
            </div>
          </section>
          <section className="card">
            <header className="card-head"><span className="card-dot" aria-hidden="true" />{t("segments.conditions")}</header>
            <div style={{ padding: 12 }}>
              <ConditionBuilder value={definition} onChange={setDefinition} fields={fields} segments={(segments ?? []).filter((s) => String(s.id) !== id)} />
            </div>
          </section>
        </div>
        <aside className="panel panel-pad audience" aria-live="polite">
          <div className="muted" style={{ marginBottom: 6 }}>{t("segments.audience")}</div>
          <div className={`audience-count${counting ? " stale" : ""}`}>{preview ? fmtNum(preview.count) : "—"}</div>
          <div className="muted" style={{ marginTop: 4 }}>{t("segments.audienceUnit")}</div>
          {previewError && <p className="err-text">{previewError}</p>}
          {preview && preview.sample.length > 0 && (
            <ul>
              {preview.sample.slice(0, 8).map((p) => (
                <li key={p.id}>
                  <Link to={`/jugadores/${encodeURIComponent(p.externalId)}`}>{p.externalId}</Link>
                </li>
              ))}
            </ul>
          )}
          <p className="muted" style={{ fontSize: 12.5, marginTop: 12 }}>
            {t("segments.activityNote")}
          </p>
        </aside>
      </div>
      {toast.message && <div className="toast" role="status">{toast.message}</div>}
    </div>
  );
}
