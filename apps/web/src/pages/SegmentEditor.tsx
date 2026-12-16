import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { api, type SegmentFields, type SegmentSummary } from "../lib/api";
import { useApi, useBrand, useToast } from "../lib/hooks";
import { fmtNum } from "../lib/labels";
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
    const t = setTimeout(async () => {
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
    return () => clearTimeout(t);
  }, [definition, brand]);

  async function save() {
    if (!name.trim()) {
      toast.show("Ponle un nombre al segmento.");
      return;
    }
    setSaving(true);
    try {
      const body = { name, description, definition };
      if (isNew) {
        const r = await api<{ id: number; memberCount: number }>(`/brands/${brand}/segments`, { method: "POST", body });
        navigate(`/segmentos/${r.id}`, { replace: true });
        toast.show(`Segmento creado con ${fmtNum(r.memberCount)} jugadores.`);
      } else {
        const r = await api<{ memberCount: number }>(`/brands/${brand}/segments/${id}`, { method: "PUT", body });
        toast.show(`Segmento guardado: ${fmtNum(r.memberCount)} jugadores.`);
      }
    } catch (e) {
      toast.show(`No se guardó: ${(e as Error).message}`);
    } finally {
      setSaving(false);
    }
  }

  if (!fields) return <div className="page muted">Cargando…</div>;

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <Link to="/segmentos" className="muted">Segmentos</Link>
          <h1>{isNew ? "Nuevo segmento" : name || "Segmento"}</h1>
        </div>
        <button className="btn btn-primary" onClick={save} disabled={saving}>
          {isNew ? "Crear segmento" : "Guardar cambios"}
        </button>
      </div>
      <div className="seg-layout">
        <div>
          <div className="panel panel-pad" style={{ marginBottom: 16 }}>
            <div className="row">
              <label className="field grow">
                <span>Nombre</span>
                <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Depositantes inactivos" />
              </label>
              <label className="field grow">
                <span>Descripción</span>
                <input value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Para la campaña de reactivación" />
              </label>
            </div>
          </div>
          <ConditionBuilder value={definition} onChange={setDefinition} fields={fields} segments={(segments ?? []).filter((s) => String(s.id) !== id)} />
        </div>
        <aside className="panel panel-pad audience" aria-live="polite">
          <div className="muted" style={{ marginBottom: 6 }}>Público estimado</div>
          <div className={`audience-count${counting ? " stale" : ""}`}>{preview ? fmtNum(preview.count) : "—"}</div>
          <div className="muted" style={{ marginTop: 4 }}>jugadores de la marca</div>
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
            Las condiciones de actividad usan el historial completo de eventos, sin contar los estornos.
          </p>
        </aside>
      </div>
      {toast.message && <div className="toast" role="status">{toast.message}</div>}
    </div>
  );
}
