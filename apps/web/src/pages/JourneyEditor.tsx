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
import { eventLabel, fmtNum, journeyStatusLabel, nodeDescription, nodeLabel } from "../lib/labels";
import { t, tCount, tMaybe, type Key } from "../i18n";
import { Glyph } from "../components/Glyph";
import { Inspector } from "../components/Inspector";
import { DEFAULT_CONFIG, JourneyNodeView, type JourneyFlowNode } from "../components/journey";

const nodeTypes = { journey: JourneyNodeView };
const GROUPS = ["trigger", "message", "wait", "logic", "profile", "action"] as const;

/** Issues arrive as codes from the API; show them in the analyst's language. */
const issueText = (i: Issue) => tMaybe(`issues.${i.code}`, i.params ?? {}) ?? i.message;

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
      toast.show(t("editor.oneTrigger"));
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
      toast.show(t("common.notSaved", { error: (e as Error).message }));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function validate() {
    const r = await api<{ issues: Issue[] }>("/journeys/validate", { method: "POST", body: { graph: toGraph(nodes, edges) } });
    setIssues(r.issues);
    if (!r.issues.length) toast.show(t("editor.noIssues"));
  }

  async function publish() {
    if (!(await save())) return;
    setBusy(true);
    try {
      const r = await api<{ version: number; versionId: number; issues: Issue[] }>(`${base}/publish`, { method: "POST" });
      setIssues(r.issues.length ? r.issues : null);
      setJourney((j) => j && { ...j, status: "active", activeVersion: r.version, activeVersionId: r.versionId });
      toast.show(t("editor.published", { v: r.version }));
    } catch (e) {
      if (e instanceof ApiError && e.body.issues) {
        setIssues(e.body.issues);
        toast.show(t("editor.notPublishedFix"));
      } else toast.show(t("editor.notPublished", { error: (e as Error).message }));
    } finally {
      setBusy(false);
    }
  }

  async function setStatus(status: "active" | "paused") {
    await api(`${base}/status`, { method: "POST", body: { status } });
    setJourney((j) => j && { ...j, status });
    toast.show(status === "paused" ? t("editor.paused") : t("editor.resumed"));
  }

  const selectedNode = nodes.find((n) => n.id === selected);
  const totals = stats.data?.totals;

  if (!journey || !catalog || !fields) return <div className="page muted">{t("editor.loading")}</div>;

  return (
    <div className="editor">
      <header className="editor-bar">
        <Link to="/jornadas" className="btn btn-quiet btn-sm" aria-label={t("editor.back")}>←</Link>
        <input
          className="name-input"
          value={journey.name}
          aria-label={t("editor.name")}
          onChange={(e) => {
            setJourney({ ...journey, name: e.target.value });
            markDirty();
          }}
        />
        <span className={`badge badge-${journey.status}`}>{journeyStatusLabel(journey.status)}</span>
        {journey.activeVersion && <span className="muted">v{journey.activeVersion}</span>}
        {totals && (
          <div className="editor-totals">
            <span><b>{fmtNum(totals.entered)}</b>{t("editor.entered")}</span>
            <span><b>{fmtNum(totals.running)}</b>{t("editor.running")}</span>
            <span><b>{fmtNum(totals.converted)}</b>{t("editor.converted")}</span>
          </div>
        )}
        <span className="grow" />
        {dirty && <span className="muted">{t("editor.unsaved")}</span>}
        <button className="btn" onClick={() => setShowSettings((s) => !s)} aria-pressed={showSettings}>{t("editor.settings")}</button>
        <button className="btn" onClick={validate} disabled={busy}>{t("editor.review")}</button>
        <button className="btn" onClick={save} disabled={busy || !dirty}>{t("editor.saveDraft")}</button>
        {journey.status === "active" && <button className="btn" onClick={() => setStatus("paused")}>{t("editor.pause")}</button>}
        {journey.status === "paused" && <button className="btn" onClick={() => setStatus("active")}>{t("editor.resume")}</button>}
        <button className="btn btn-primary" onClick={publish} disabled={busy}>
          {journey.activeVersion ? t("editor.publishNew") : t("editor.publish")}
        </button>
      </header>

      <aside className="palette" aria-label={t("editor.palette")}>
        {GROUPS.map((group) => (
          <div key={group}>
            <h3>{t(`nodeGroups.${group}` as Key)}</h3>
            {Object.entries(catalog)
              .filter(([, m]) => m.group === group)
              .map(([type]) => (
                <div
                  key={type}
                  className={`palette-item g-${group}`}
                  draggable
                  onDragStart={(e) => {
                    e.dataTransfer.setData("application/crm-node", type);
                    e.dataTransfer.effectAllowed = "move";
                  }}
                  title={nodeDescription(type)}
                >
                  <Glyph type={type} />
                  <div>
                    {nodeLabel(type)}
                    <small>{nodeDescription(type)}</small>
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
          <div className="panel issues" role="region" aria-label={t("editor.issuesRegion")}>
            <div className="row" style={{ padding: "8px 12px" }}>
              <strong className="grow">
                {tCount("count.errors", issues.filter((i) => i.severity === "error").length)}, {tCount("count.warnings", issues.filter((i) => i.severity === "warning").length)}
              </strong>
              <button className="btn btn-quiet btn-sm" onClick={() => setIssues(null)} style={{ all: "unset", cursor: "pointer" }} aria-label={t("common.close")}>✕</button>
            </div>
            {issues.map((i, k) => (
              <button key={k} className={`sev-${i.severity}`} onClick={() => i.nodeId && setSelected(i.nodeId)}>
                {i.nodeId && <strong>{nodeLabel(nodes.find((n) => n.id === i.nodeId)?.data.type ?? i.nodeId)}: </strong>}
                {issueText(i)}
              </button>
            ))}
          </div>
        )}
      </section>

      <aside className="inspector" aria-label={t("editor.properties")}>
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
            errors={(issues ?? []).filter((i) => i.nodeId === selectedNode.id && i.severity === "error").map(issueText)}
          />
        ) : (
          <div className="muted">
            <h2 style={{ color: "var(--ink)" }}>{t("editor.emptyTitle")}</h2>
            <p>{t("editor.emptyText1")}</p>
            <p>{t("editor.emptyText2")}</p>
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
      <h2 style={{ marginBottom: 14 }}>{t("editor.settingsTitle")}</h2>
      <label className="field">
        <span>{t("editor.reentry")}</span>
        <select value={settings.reentry} onChange={(e) => onChange({ ...settings, reentry: e.target.value as JourneySettings["reentry"], cooldownDays: e.target.value === "cooldown" ? (settings.cooldownDays ?? 7) : undefined })}>
          <option value="once">{t("editor.reentryOnce")}</option>
          <option value="cooldown">{t("editor.reentryCooldown")}</option>
          <option value="always">{t("editor.reentryAlways")}</option>
        </select>
      </label>
      {settings.reentry === "cooldown" && (
        <label className="field">
          <span>{t("editor.cooldownDays")}</span>
          <input type="number" min={1} value={settings.cooldownDays ?? 7} onChange={(e) => onChange({ ...settings, cooldownDays: Number(e.target.value) })} style={{ width: 100 }} />
        </label>
      )}
      <hr />
      <label className="field">
        <span>{t("editor.goal")}</span>
        <select
          value={settings.goal?.eventType ?? ""}
          onChange={(e) => onChange({ ...settings, goal: e.target.value ? { eventType: e.target.value, windowDays: settings.goal?.windowDays ?? 7 } : undefined })}
        >
          <option value="">{t("editor.noGoal")}</option>
          {eventTypes.map((t) => <option key={t} value={t}>{eventLabel(t)}</option>)}
        </select>
        <small>{t("editor.goalHelp")}</small>
      </label>
      {settings.goal && (
        <label className="field">
          <span>{t("editor.goalWindow")}</span>
          <input type="number" min={1} max={90} value={settings.goal.windowDays} onChange={(e) => onChange({ ...settings, goal: { ...settings.goal!, windowDays: Number(e.target.value) } })} style={{ width: 100 }} />
        </label>
      )}
      {stats && stats.variants.length > 0 && (
        <>
          <hr />
          <h2 style={{ fontSize: 14, marginBottom: 8 }}>{t("editor.byBranch")}</h2>
          <table className="data">
            <thead>
              <tr><th>{t("editor.branch")}</th><th className="num">{t("journeys.colEntered")}</th><th className="num">{t("editor.conversion")}</th></tr>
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
