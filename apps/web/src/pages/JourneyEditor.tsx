import { useCallback, useEffect, useMemo, useState, type DragEvent } from "react";
import { Link, useParams } from "react-router";
import {
  Background,
  BackgroundVariant,
  Controls,
  MiniMap,
  ReactFlow,
  ReactFlowProvider,
  addEdge,
  useEdgesState,
  useNodesState,
  useReactFlow,
  type Connection,
  type Edge,
} from "@xyflow/react";
import { ApiError, api, type Graph, type Issue, type Journey, type JourneySettings, type JourneyStats, type NodeCatalog, type SegmentFields, type SegmentSummary } from "../lib/api";
import { useApi, useBrand, useToast } from "../lib/hooks";
import { JOURNEY_STATUS, eventLabel, fmtNum, plural } from "../lib/labels";
import { Glyph } from "../components/Glyph";
import { Inspector } from "../components/Inspector";
import { DEFAULT_CONFIG, JourneyNodeView, type JourneyFlowNode } from "../components/journey";

const nodeTypes = { journey: JourneyNodeView };
const GROUPS: [string, string][] = [
  ["trigger", "Disparador"],
  ["message", "Mensajes"],
  ["wait", "Esperas"],
  ["logic", "Lógica"],
  ["profile", "Perfil"],
  ["action", "Acciones"],
];

export function JourneyEditor() {
  return (
    <ReactFlowProvider>
      <Editor />
    </ReactFlowProvider>
  );
}

function toFlow(graph: Graph, catalog: NodeCatalog): { nodes: JourneyFlowNode[]; edges: Edge[] } {
  return {
    nodes: graph.nodes.map((n, i) => ({
      id: n.id,
      type: "journey",
      position: n.position ?? { x: 0, y: i * 150 },
      data: { type: n.type, config: n.config, catalog },
    })),
    edges: graph.edges.map((e) => ({ id: e.id, source: e.source, sourceHandle: e.sourcePort, target: e.target })),
  };
}

function toGraph(nodes: JourneyFlowNode[], edges: Edge[]): Graph {
  return {
    nodes: nodes.map((n) => ({ id: n.id, type: n.data.type, position: { x: Math.round(n.position.x), y: Math.round(n.position.y) }, config: n.data.config })),
    edges: edges.map((e) => ({ id: e.id, source: e.source, sourcePort: e.sourceHandle ?? "next", target: e.target })),
  };
}

function Editor() {
  const { id } = useParams();
  const brand = useBrand();
  const base = `/brands/${brand}/journeys/${id}`;
  const { screenToFlowPosition, fitView } = useReactFlow();
  const toast = useToast();

  const { data: catalog } = useApi<NodeCatalog>("/journey-nodes");
  const { data: fields } = useApi<SegmentFields>("/segment-fields");
  const { data: segments } = useApi<SegmentSummary[]>(`/brands/${brand}/segments`);
  const [journey, setJourney] = useState<Journey>();
  const [nodes, setNodes, onNodesChange] = useNodesState<JourneyFlowNode>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [issues, setIssues] = useState<Issue[] | null>(null);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const stats = useApi<JourneyStats>(journey?.activeVersionId ? `${base}/stats` : null, { pollMs: 5000 });

  useEffect(() => {
    if (!catalog) return;
    api<Journey>(base).then((j) => {
      setJourney(j);
      const flow = toFlow(j.graph, catalog);
      setNodes(flow.nodes);
      setEdges(flow.edges);
      setTimeout(() => fitView({ padding: 0.3, maxZoom: 1 }), 50);
    });
  }, [base, catalog, setNodes, setEdges, fitView]);

  // Decorate nodes with live counters, validation errors and segment names.
  const segmentName = useCallback((sid: number) => segments?.find((s) => s.id === sid)?.name, [segments]);
  const errorNodes = useMemo(() => new Set((issues ?? []).filter((i) => i.severity === "error" && i.nodeId).map((i) => i.nodeId!)), [issues]);
  const displayNodes = useMemo(
    () => nodes.map((n) => ({ ...n, data: { ...n.data, stats: stats.data?.nodes[n.id] ?? (stats.data ? { entered: 0, waiting: 0, exits: {} } : undefined), hasError: errorNodes.has(n.id), segmentName } })),
    [nodes, stats.data, errorNodes, segmentName],
  );

  const markDirty = () => setDirty(true);

  const onConnect = useCallback(
    (c: Connection) => {
      // One connection per output: reconnecting an output replaces the old edge.
      setEdges((eds) => addEdge({ ...c, id: `e-${c.source}-${c.sourceHandle}` }, eds.filter((e) => !(e.source === c.source && e.sourceHandle === c.sourceHandle))));
      markDirty();
    },
    [setEdges],
  );

  const onDrop = (ev: DragEvent) => {
    ev.preventDefault();
    const type = ev.dataTransfer.getData("application/crm-node");
    if (!type || !catalog) return;
    if (type.startsWith("trigger_") && nodes.some((n) => n.data.type.startsWith("trigger_"))) {
      toast.show("Solo puede haber un disparador. Cambia el actual o elimínalo primero.");
      return;
    }
    const position = screenToFlowPosition({ x: ev.clientX - 118, y: ev.clientY - 30 });
    const nodeId = `${type.replace(/^(send_|trigger_)/, "")}-${Date.now().toString(36)}`;
    setNodes((ns) => [...ns, { id: nodeId, type: "journey", position, data: { type, config: structuredClone(DEFAULT_CONFIG[type] ?? {}), catalog } }]);
    setSelected(nodeId);
    markDirty();
  };

  const updateConfig = (nodeId: string, config: Record<string, unknown>) => {
    setNodes((ns) => ns.map((n) => (n.id === nodeId ? { ...n, data: { ...n.data, config } } : n)));
    markDirty();
  };

  const deleteNode = (nodeId: string) => {
    setNodes((ns) => ns.filter((n) => n.id !== nodeId));
    setEdges((es) => es.filter((e) => e.source !== nodeId && e.target !== nodeId));
    setSelected(null);
    markDirty();
  };

  async function save(): Promise<boolean> {
    if (!journey) return false;
    setBusy(true);
    try {
      await api(base, { method: "PUT", body: { name: journey.name, description: journey.description, graph: toGraph(nodes, edges), settings: journey.settings } });
      setDirty(false);
      return true;
    } catch (e) {
      toast.show(`No se guardó: ${(e as Error).message}`);
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function validate() {
    const r = await api<{ issues: Issue[] }>("/journeys/validate", { method: "POST", body: { graph: toGraph(nodes, edges) } });
    setIssues(r.issues);
    if (!r.issues.length) toast.show("Sin problemas: la jornada está lista para publicar.");
  }

  async function publish() {
    if (!(await save())) return;
    setBusy(true);
    try {
      const r = await api<{ version: number; versionId: number; issues: Issue[] }>(`${base}/publish`, { method: "POST" });
      setIssues(r.issues.length ? r.issues : null);
      setJourney((j) => j && { ...j, status: "active", activeVersion: r.version, activeVersionId: r.versionId });
      toast.show(`Versión ${r.version} publicada. Los jugadores nuevos entran a esta versión.`);
    } catch (e) {
      if (e instanceof ApiError && e.body.issues) {
        setIssues(e.body.issues);
        toast.show("No se publicó: corrige los errores marcados.");
      } else toast.show(`No se publicó: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  }

  async function setStatus(status: "active" | "paused") {
    await api(`${base}/status`, { method: "POST", body: { status } });
    setJourney((j) => j && { ...j, status });
    toast.show(status === "paused" ? "Jornada pausada: no entran jugadores nuevos." : "Jornada reactivada.");
  }

  const selectedNode = nodes.find((n) => n.id === selected);
  const totals = stats.data?.totals;

  if (!journey || !catalog || !fields) return <div className="page muted">Cargando jornada…</div>;

  return (
    <div className="editor">
      <header className="editor-bar">
        <Link to="/jornadas" className="btn btn-quiet btn-sm" aria-label="Volver a jornadas">←</Link>
        <input
          className="name-input"
          value={journey.name}
          aria-label="Nombre de la jornada"
          onChange={(e) => {
            setJourney({ ...journey, name: e.target.value });
            markDirty();
          }}
        />
        <span className={`badge badge-${journey.status}`}>{JOURNEY_STATUS[journey.status]}</span>
        {journey.activeVersion && <span className="muted">v{journey.activeVersion}</span>}
        {totals && (
          <div className="editor-totals">
            <span><b>{fmtNum(totals.entered)}</b>entraron</span>
            <span><b>{fmtNum(totals.running)}</b>en curso</span>
            <span><b>{fmtNum(totals.converted)}</b>convirtieron</span>
          </div>
        )}
        <span className="grow" />
        {dirty && <span className="muted">Cambios sin guardar</span>}
        <button className="btn" onClick={() => setShowSettings((s) => !s)} aria-pressed={showSettings}>Ajustes</button>
        <button className="btn" onClick={validate} disabled={busy}>Revisar</button>
        <button className="btn" onClick={save} disabled={busy || !dirty}>Guardar borrador</button>
        {journey.status === "active" && <button className="btn" onClick={() => setStatus("paused")}>Pausar</button>}
        {journey.status === "paused" && <button className="btn" onClick={() => setStatus("active")}>Reactivar</button>}
        <button className="btn btn-primary" onClick={publish} disabled={busy}>
          {journey.activeVersion ? "Publicar nueva versión" : "Publicar"}
        </button>
      </header>

      <aside className="palette" aria-label="Pasos disponibles">
        {GROUPS.map(([group, label]) => (
          <div key={group}>
            <h3>{label}</h3>
            {Object.entries(catalog)
              .filter(([, m]) => m.group === group)
              .map(([type, m]) => (
                <div
                  key={type}
                  className={`palette-item g-${group}`}
                  draggable
                  onDragStart={(e) => {
                    e.dataTransfer.setData("application/crm-node", type);
                    e.dataTransfer.effectAllowed = "move";
                  }}
                  title={m.description}
                >
                  <Glyph type={type} />
                  <div>
                    {m.label}
                    <small>{m.description}</small>
                  </div>
                </div>
              ))}
          </div>
        ))}
      </aside>

      <section className="canvas" onDragOver={(e) => e.preventDefault()} onDrop={onDrop}>
        <ReactFlow
          nodes={displayNodes}
          edges={edges}
          nodeTypes={nodeTypes}
          onNodesChange={(c) => {
            onNodesChange(c);
            if (c.some((x) => x.type === "position" && x.dragging === false) || c.some((x) => x.type === "remove")) markDirty();
          }}
          onEdgesChange={(c) => {
            onEdgesChange(c);
            if (c.some((x) => x.type === "remove")) markDirty();
          }}
          onConnect={onConnect}
          onNodeClick={(_, n) => setSelected(n.id)}
          onPaneClick={() => setSelected(null)}
          defaultEdgeOptions={{ type: "smoothstep", style: { strokeWidth: 1.6, stroke: "#8a93a6" } }}
          deleteKeyCode={["Delete", "Backspace"]}
          minZoom={0.3}
          proOptions={{ hideAttribution: true }}
        >
          <Background variant={BackgroundVariant.Dots} gap={18} size={1.2} color="#c5cbd6" />
          <Controls showInteractive={false} />
          <MiniMap pannable zoomable nodeColor={() => "#c5cbd6"} />
        </ReactFlow>

        {issues && issues.length > 0 && (
          <div className="panel issues" role="region" aria-label="Problemas de la jornada">
            <div className="row" style={{ padding: "8px 12px" }}>
              <strong className="grow">
                {plural(issues.filter((i) => i.severity === "error").length, "error", "errores")}, {plural(issues.filter((i) => i.severity === "warning").length, "aviso", "avisos")}
              </strong>
              <button className="btn btn-quiet btn-sm" onClick={() => setIssues(null)} style={{ all: "unset", cursor: "pointer" }} aria-label="Cerrar">✕</button>
            </div>
            {issues.map((i, k) => (
              <button key={k} className={`sev-${i.severity}`} onClick={() => i.nodeId && setSelected(i.nodeId)}>
                {i.nodeId && <strong>{catalog[nodes.find((n) => n.id === i.nodeId)?.data.type ?? ""]?.label ?? i.nodeId}: </strong>}
                {i.message}
              </button>
            ))}
          </div>
        )}
      </section>

      <aside className="inspector" aria-label="Propiedades">
        {showSettings ? (
          <JourneySettingsForm
            settings={journey.settings}
            eventTypes={fields.eventTypes}
            stats={stats.data}
            onChange={(settings) => {
              setJourney({ ...journey, settings });
              markDirty();
            }}
          />
        ) : selectedNode ? (
          <Inspector
            key={selectedNode.id}
            type={selectedNode.data.type}
            config={selectedNode.data.config}
            onChange={(c) => updateConfig(selectedNode.id, c)}
            onDelete={() => deleteNode(selectedNode.id)}
            catalog={catalog}
            fields={fields}
            segments={segments ?? []}
            errors={(issues ?? []).filter((i) => i.nodeId === selectedNode.id && i.severity === "error").map((i) => i.message)}
          />
        ) : (
          <div className="muted">
            <h2 style={{ color: "var(--ink)" }}>Arma la jornada</h2>
            <p>Arrastra pasos desde la izquierda y conecta cada salida con el paso siguiente. Selecciona un paso para configurarlo.</p>
            <p>Los cambios no afectan a quien ya está dentro: al publicar se crea una versión nueva.</p>
          </div>
        )}
      </aside>
      {toast.message && <div className="toast" role="status">{toast.message}</div>}
    </div>
  );
}

function JourneySettingsForm({ settings, eventTypes, stats, onChange }: { settings: JourneySettings; eventTypes: string[]; stats?: JourneyStats; onChange: (s: JourneySettings) => void }) {
  return (
    <div>
      <h2 style={{ marginBottom: 14 }}>Ajustes de la jornada</h2>
      <label className="field">
        <span>¿Un jugador puede entrar más de una vez?</span>
        <select value={settings.reentry} onChange={(e) => onChange({ ...settings, reentry: e.target.value as JourneySettings["reentry"], cooldownDays: e.target.value === "cooldown" ? (settings.cooldownDays ?? 7) : undefined })}>
          <option value="once">Solo una vez</option>
          <option value="cooldown">Sí, después de unos días</option>
          <option value="always">Sí, cada vez que se dispare</option>
        </select>
      </label>
      {settings.reentry === "cooldown" && (
        <label className="field">
          <span>Días de espera para volver a entrar</span>
          <input type="number" min={1} value={settings.cooldownDays ?? 7} onChange={(e) => onChange({ ...settings, cooldownDays: Number(e.target.value) })} style={{ width: 100 }} />
        </label>
      )}
      <hr />
      <label className="field">
        <span>Objetivo de conversión</span>
        <select
          value={settings.goal?.eventType ?? ""}
          onChange={(e) => onChange({ ...settings, goal: e.target.value ? { eventType: e.target.value, windowDays: settings.goal?.windowDays ?? 7 } : undefined })}
        >
          <option value="">Sin objetivo</option>
          {eventTypes.map((t) => <option key={t} value={t}>{eventLabel(t)}</option>)}
        </select>
        <small>Cuenta como conversión si el evento ocurre después de entrar a la jornada.</small>
      </label>
      {settings.goal && (
        <label className="field">
          <span>Dentro de (días)</span>
          <input type="number" min={1} max={90} value={settings.goal.windowDays} onChange={(e) => onChange({ ...settings, goal: { ...settings.goal!, windowDays: Number(e.target.value) } })} style={{ width: 100 }} />
        </label>
      )}
      {stats && stats.variants.length > 0 && (
        <>
          <hr />
          <h2 style={{ fontSize: 14, marginBottom: 8 }}>Resultado por rama</h2>
          <table className="data">
            <thead>
              <tr><th>Rama</th><th className="num">Entraron</th><th className="num">Conversión</th></tr>
            </thead>
            <tbody>
              {stats.variants.map((v) => (
                <tr key={v.variant}>
                  <td>{v.variant}</td>
                  <td className="num">{fmtNum(v.entered)}</td>
                  <td className="num">{v.entered ? `${((v.converted / v.entered) * 100).toFixed(1)}%` : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </div>
  );
}
