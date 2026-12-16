import { useCallback, useEffect, useMemo, useState, type DragEvent } from "react";
import { Link, useParams } from "react-router";
import {
  Background,
  BackgroundVariant,
  Controls,
  MarkerType,
  MiniMap,
  ReactFlow,
  ReactFlowProvider,
  addEdge,
  useEdgesState,
  useNodesState,
  useReactFlow,
  type Connection,
  type Edge,
  type NodeChange,
} from "@xyflow/react";
import { ApiError, api, type Graph, type Issue, type Journey, type JourneySettings, type JourneyStats, type NodeCatalog, type SegmentFields, type SegmentSummary } from "../lib/api";
import { useApi, useBrand, useToast } from "../lib/hooks";
import { eventLabel, fmtDate, fmtNum, journeyStatusLabel, nodeDescription, nodeLabel } from "../lib/labels";
import { DEFAULT_CONFIG, PALETTE, TRIGGER_TYPES, outputPorts, pct, portLabel, summarize, toneOf } from "../lib/graph";
import { t, tCount, tMaybe } from "../i18n";
import { Glyph } from "../components/Glyph";
import { Inspector } from "../components/Inspector";
import { Modal } from "../components/Modal";
import { JourneyNodeView, type JourneyFlowNode } from "../components/journey";

const nodeTypes = { journey: JourneyNodeView };
type Tab = "general" | "flow" | "analytics";

/** Issues arrive as codes from the API; show them in the analyst's language. */
const issueText = (i: Issue) => tMaybe(`issues.${i.code}`, i.params ?? {}) ?? i.message;
const isTriggerType = (type: string) => type.startsWith("trigger_");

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

/** The step being edited in the dialog: a copy, applied only on Save. */
interface Editing {
  id: string | null;
  type: string;
  config: Record<string, unknown>;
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
  const [tab, setTab] = useState<Tab>("flow");
  const [editing, setEditing] = useState<Editing | null>(null);
  const [issues, setIssues] = useState<Issue[] | null>(null);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [live, setLive] = useState(true);
  const [more, setMore] = useState(false);
  const [search, setSearch] = useState("");
  const stats = useApi<JourneyStats>(journey?.activeVersionId ? `${base}/stats` : null, { pollMs: 5000 });

  useEffect(() => {
    if (!catalog) return;
    api<Journey>(base).then((j) => {
      setJourney(j);
      const flow = toFlow(j.graph, catalog);
      setNodes(flow.nodes);
      setEdges(flow.edges);
      setTimeout(() => fitView({ padding: 0.25, maxZoom: 1 }), 50);
    });
  }, [base, catalog, setNodes, setEdges, fitView]);

  const segmentName = useCallback((sid: number) => segments?.find((s) => s.id === sid)?.name, [segments]);
  const errorsByNode = useMemo(() => {
    const m = new Map<string, number>();
    for (const i of issues ?? []) if (i.severity === "error" && i.nodeId) m.set(i.nodeId, (m.get(i.nodeId) ?? 0) + 1);
    return m;
  }, [issues]);
  const showStats = live && !!stats.data;

  // Decorate nodes with live counters, validation errors, open outputs and segment names.
  const displayNodes = useMemo(
    () =>
      nodes.map((n) => ({
        ...n,
        data: {
          ...n.data,
          stats: showStats ? (stats.data!.nodes[n.id] ?? { entered: 0, waiting: 0, exits: {} }) : undefined,
          errorCount: errorsByNode.get(n.id) ?? 0,
          connected: edges.filter((e) => e.source === n.id).map((e) => e.sourceHandle ?? "next"),
          segmentName,
        },
      })),
    [nodes, edges, showStats, stats.data, errorsByNode, segmentName],
  );

  // Every connection is labelled with the output it leaves from, plus how many went through it.
  const displayEdges = useMemo(
    () =>
      edges.map((e) => {
        const src = nodes.find((n) => n.id === e.source);
        const port = e.sourceHandle ?? "next";
        const label = src ? portLabel(src.data.type, port, src.data.config) : port;
        const count = showStats ? stats.data!.nodes[e.source]?.exits[port] : undefined;
        return { ...e, label: count !== undefined ? `${label} (${fmtNum(count)})` : label };
      }),
    [edges, nodes, showStats, stats.data],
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

  const triggerNode = nodes.find((n) => isTriggerType(n.data.type));

  const onDrop = (ev: DragEvent) => {
    ev.preventDefault();
    const type = ev.dataTransfer.getData("application/crm-node");
    if (!type || !catalog) return;
    const position = screenToFlowPosition({ x: ev.clientX - 105, y: ev.clientY - 24 });
    const nodeId = `${type.replace(/^send_/, "")}-${Date.now().toString(36)}`;
    const config = structuredClone(DEFAULT_CONFIG[type] ?? {});
    setNodes((ns) => [...ns.map((n) => ({ ...n, selected: false })), { id: nodeId, type: "journey", position, selected: true, data: { type, config, catalog } }]);
    setEditing({ id: nodeId, type, config });
    markDirty();
  };

  const applyEditing = () => {
    if (!editing || !catalog) return;
    if (editing.id) {
      const { id: nodeId, type, config } = editing;
      setNodes((ns) => ns.map((n) => (n.id === nodeId ? { ...n, data: { ...n.data, type, config } } : n)));
    } else {
      // No trigger yet: add the start point above the first step.
      const top = nodes.reduce((y, n) => Math.min(y, n.position.y), 0);
      setNodes((ns) => [...ns, { id: "trigger", type: "journey", position: { x: 0, y: top - 150 }, data: { type: editing.type, config: editing.config, catalog } }]);
    }
    setEditing(null);
    markDirty();
  };

  const deleteNode = (nodeId: string) => {
    setNodes((ns) => ns.filter((n) => n.id !== nodeId));
    setEdges((es) => es.filter((e) => e.source !== nodeId && e.target !== nodeId));
    setEditing(null);
    markDirty();
  };

  const openTrigger = () => setEditing(triggerNode ? { id: triggerNode.id, type: triggerNode.data.type, config: structuredClone(triggerNode.data.config) } : { id: null, type: "trigger_event", config: structuredClone(DEFAULT_CONFIG.trigger_event!) });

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
    else setTab("flow");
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
        setTab("flow");
        toast.show(t("editor.notPublishedFix"));
      } else toast.show(t("editor.notPublished", { error: (e as Error).message }));
    } finally {
      setBusy(false);
    }
  }

  async function setStatus(status: "active" | "paused") {
    setMore(false);
    await api(`${base}/status`, { method: "POST", body: { status } });
    setJourney((j) => j && { ...j, status });
    toast.show(status === "paused" ? t("editor.paused") : t("editor.resumed"));
  }

  if (!journey || !catalog || !fields) return <div className="page muted">{t("editor.loading")}</div>;

  const exec = journey.status === "active" ? "running" : journey.status === "paused" ? "stopped" : "inactive";
  const errorCount = (issues ?? []).filter((i) => i.severity === "error").length;
  const term = search.trim().toLowerCase();

  return (
    <div className="campaign">
      <header className="campaign-head">
        <div className="crumbs">
          <Link to="/jornadas">{t("editor.crumb")}</Link> / {t("common.id")}: {journey.id} / {t("editor.createdOn", { date: fmtDate(journey.createdAt) })}
        </div>
        <div className="campaign-title">
          <Link to="/jornadas" className="back" aria-label={t("editor.back")}>
            <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M13 8H3m4-4L3 8l4 4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
          </Link>
          <input
            className="name-input"
            value={journey.name}
            aria-label={t("editor.name")}
            size={Math.max(12, journey.name.length + 1)}
            onChange={(e) => {
              setJourney({ ...journey, name: e.target.value });
              markDirty();
            }}
          />
          <span className={`pill pill-${exec}`}>
            {journeyStatusLabel(journey.status)}
            {journey.status !== "draft" && ` / ${t(`journeys.exec_${exec}`)}`}
          </span>
          {journey.activeVersion && <span className="muted small">v{journey.activeVersion}</span>}
          <span className="grow" />
          {journey.activeVersionId && (
            <label className="toggle">
              <button type="button" role="switch" className="switch switch-sm" aria-checked={live} onClick={() => setLive(!live)} />
              {t("editor.liveView")}
            </label>
          )}
          <button className="btn" onClick={validate} disabled={busy}>
            {t("editor.review")}
            {errorCount > 0 && <span className="count-dot">{errorCount}</span>}
          </button>
          <div className="dropdown">
            <button className="btn" onClick={() => setMore((m) => !m)} aria-expanded={more}>
              {t("editor.more")}
              <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="m4 6 4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.6" /></svg>
            </button>
            {more && (
              <div className="dropdown-menu dropdown-right" role="menu" onMouseLeave={() => setMore(false)}>
                {journey.status === "active" && <button role="menuitem" onClick={() => setStatus("paused")}><strong>{t("editor.pause")}</strong><span>{t("editor.pauseHelp")}</span></button>}
                {journey.status === "paused" && <button role="menuitem" onClick={() => setStatus("active")}><strong>{t("editor.resume")}</strong><span>{t("editor.resumeHelp")}</span></button>}
                <button role="menuitem" onClick={() => { setMore(false); void save(); }} disabled={!dirty}><strong>{t("editor.saveDraft")}</strong><span>{t("editor.saveDraftHelp")}</span></button>
              </div>
            )}
          </div>
          <button className="btn btn-primary" onClick={publish} disabled={busy}>
            {journey.activeVersion ? t("editor.publishNew") : t("editor.publish")}
          </button>
        </div>
        <nav className="tabs" role="tablist">
          {(["general", "flow", "analytics"] as const).map((k) => (
            <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}>
              {t(`editor.tab_${k}`)}
            </button>
          ))}
          <span className="grow" />
          {dirty && <span className="unsaved">{t("editor.unsaved")}</span>}
          <button className="btn btn-sm" onClick={save} disabled={busy || !dirty}>{t("editor.save")}</button>
        </nav>
      </header>

      {tab === "general" && (
        <GeneralTab
          journey={journey}
          fields={fields}
          triggerText={triggerNode ? summarize(triggerNode.data.type, triggerNode.data.config, segmentName) : null}
          triggerType={triggerNode?.data.type ?? null}
          triggerConfig={triggerNode?.data.config ?? null}
          segments={segments ?? []}
          controlPercent={nodes.filter((n) => n.data.type === "split").flatMap((n) => (n.data.config.branches as { percent: number; control?: boolean }[] | undefined) ?? []).filter((b) => b.control).reduce((a, b) => a + b.percent, 0)}
          onChange={(j) => {
            setJourney(j);
            markDirty();
          }}
          onEditTrigger={openTrigger}
          onNext={() => setTab("flow")}
        />
      )}

      {tab === "flow" && (
        <div className="flow">
          <aside className="palette" aria-label={t("editor.palette")}>
            <input type="search" className="palette-search" placeholder={t("editor.searchSteps")} value={search} onChange={(e) => setSearch(e.target.value)} />
            {PALETTE.map(({ section, types }) => {
              const shown = types.filter((type) => catalog[type] && (!term || nodeLabel(type).toLowerCase().includes(term)));
              if (!shown.length) return null;
              return (
                <div key={section}>
                  <h3>{t(`editor.section_${section}`)}</h3>
                  <div className="tiles">
                    {shown.map((type) => (
                      <div
                        key={type}
                        className={`tile t-${toneOf(type)}`}
                        draggable
                        onDragStart={(e) => {
                          e.dataTransfer.setData("application/crm-node", type);
                          e.dataTransfer.effectAllowed = "move";
                        }}
                        title={nodeDescription(type)}
                      >
                        <Glyph type={type} />
                        <span>{nodeLabel(type)}</span>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}
          </aside>

          <section className="canvas" onDragOver={(e) => e.preventDefault()} onDrop={onDrop}>
            <ReactFlow
              nodes={displayNodes}
              edges={displayEdges}
              nodeTypes={nodeTypes}
              fitView
              fitViewOptions={{ padding: 0.25, maxZoom: 1 }}
              onNodesChange={(c: NodeChange<JourneyFlowNode>[]) => {
                // The start point cannot be deleted from the canvas; change it from its dialog.
                const changes = c.filter((x) => !(x.type === "remove" && x.id === triggerNode?.id));
                onNodesChange(changes);
                if (changes.some((x) => (x.type === "position" && x.dragging === false) || x.type === "remove")) markDirty();
              }}
              onEdgesChange={(c) => {
                onEdgesChange(c);
                if (c.some((x) => x.type === "remove")) markDirty();
              }}
              onConnect={onConnect}
              onNodeClick={(_, n) => setEditing({ id: n.id, type: n.data.type, config: structuredClone(n.data.config) })}
              defaultEdgeOptions={{ type: "straight", markerEnd: { type: MarkerType.ArrowClosed, width: 14, height: 14, color: "#5b6470" }, style: { strokeWidth: 1.3, stroke: "#5b6470" } }}
              edgesReconnectable={false}
              deleteKeyCode={["Delete", "Backspace"]}
              minZoom={0.3}
              proOptions={{ hideAttribution: true }}
            >
              <Background variant={BackgroundVariant.Dots} gap={16} size={1.1} color="#cfd4da" />
              <Controls showInteractive={false} position="bottom-right" style={{ marginRight: 236 }} />
              <MiniMap pannable zoomable nodeColor={(n) => TONE_HEX[toneOf((n.data as { type: string }).type)] ?? "#999"} maskColor="rgba(244,245,247,.7)" />
            </ReactFlow>

            {nodes.length <= 1 && (
              <div className="canvas-hint">
                <strong>{t("editor.emptyTitle")}</strong>
                <p>{t("editor.emptyText1")}</p>
              </div>
            )}

            {issues && issues.length > 0 && (
              <div className="panel issues" role="region" aria-label={t("editor.issuesRegion")}>
                <div className="row issues-head">
                  <strong className="grow">
                    {tCount("count.errors", errorCount)}, {tCount("count.warnings", issues.filter((i) => i.severity === "warning").length)}
                  </strong>
                  <button className="modal-x" onClick={() => setIssues(null)} aria-label={t("common.close")}>
                    <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m4 4 8 8M12 4l-8 8" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>
                  </button>
                </div>
                {issues.map((i, k) => {
                  const node = nodes.find((n) => n.id === i.nodeId);
                  return (
                    <button key={k} className={`sev-${i.severity}`} onClick={() => node && setEditing({ id: node.id, type: node.data.type, config: structuredClone(node.data.config) })}>
                      {node && <strong>{nodeLabel(node.data.type)}: </strong>}
                      {issueText(i)}
                    </button>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      )}

      {tab === "analytics" && <AnalyticsTab stats={stats.data} nodes={nodes} published={!!journey.activeVersionId} segmentName={segmentName} />}

      {editing && (
        <StepDialog
          editing={editing}
          onChange={setEditing}
          onClose={() => setEditing(null)}
          onApply={applyEditing}
          onDelete={editing.id && !isTriggerType(editing.type) ? () => deleteNode(editing.id!) : undefined}
          catalog={catalog}
          fields={fields}
          segments={segments ?? []}
          errors={(issues ?? []).filter((i) => i.nodeId === editing.id && i.severity === "error").map(issueText)}
        />
      )}
      {toast.message && <div className="toast" role="status">{toast.message}</div>}
    </div>
  );
}

const TONE_HEX: Record<string, string> = { start: "#f5a623", comm: "#4aa3df", flow: "#b768d6", profile: "#25a99a", action: "#4caf63", reward: "#f39c12", convert: "#2ecc71", stop: "#a93226" };

function StepDialog({
  editing,
  onChange,
  onClose,
  onApply,
  onDelete,
  catalog,
  fields,
  segments,
  errors,
}: {
  editing: Editing;
  onChange: (e: Editing) => void;
  onClose: () => void;
  onApply: () => void;
  onDelete?: () => void;
  catalog: NodeCatalog;
  fields: SegmentFields;
  segments: SegmentSummary[];
  errors: string[];
}) {
  const trigger = isTriggerType(editing.type);
  return (
    <Modal
      title={trigger ? t("editor.triggerTitle") : nodeLabel(editing.type)}
      onClose={onClose}
      wide={editing.type === "check_profile" || editing.type === "send_email"}
      footer={
        <>
          {onDelete && <button className="btn btn-quiet btn-danger" onClick={onDelete}>{t("inspector.deleteStep")}</button>}
          <span className="grow" />
          <button className="btn" onClick={onClose}>{t("common.cancel")}</button>
          <button className="btn btn-primary" onClick={onApply}>{t("common.save")}</button>
        </>
      }
    >
      {!trigger && <p className="modal-lead">{nodeDescription(editing.type)}</p>}
      {trigger && (
        <label className="field">
          <span>{t("editor.triggerType")}</span>
          <select value={editing.type} onChange={(e) => onChange({ ...editing, type: e.target.value, config: structuredClone(DEFAULT_CONFIG[e.target.value] ?? {}) })}>
            {TRIGGER_TYPES.map((tt) => <option key={tt} value={tt}>{nodeLabel(tt)}</option>)}
          </select>
          <small>{nodeDescription(editing.type)}</small>
        </label>
      )}
      <Inspector
        key={editing.type}
        inModal
        type={editing.type}
        config={editing.config}
        onChange={(config) => onChange({ ...editing, config })}
        catalog={catalog}
        fields={fields}
        segments={segments}
        errors={errors}
      />
      {editing.type === "trigger_event" && <div className="info-banner">{t("editor.triggerInfo")}</div>}
    </Modal>
  );
}

function GeneralTab({
  journey,
  fields,
  triggerText,
  triggerType,
  triggerConfig,
  segments,
  controlPercent,
  onChange,
  onEditTrigger,
  onNext,
}: {
  journey: Journey;
  fields: SegmentFields;
  triggerText: string | null;
  triggerType: string | null;
  triggerConfig: Record<string, unknown> | null;
  segments: SegmentSummary[];
  controlPercent: number;
  onChange: (j: Journey) => void;
  onEditTrigger: () => void;
  onNext: () => void;
}) {
  const settings = journey.settings;
  const setSettings = (s: JourneySettings) => onChange({ ...journey, settings: s });
  const [advanced, setAdvanced] = useState(false);
  const segId = Number(triggerConfig?.segmentId ?? 0);
  const filters = ((triggerConfig?.filters as unknown[] | undefined) ?? []).length;

  return (
    <div className="general">
      <section className="card">
        <header className="card-head">
          <span className="card-dot" aria-hidden="true" />
          {t("editor.detailsTitle")}
        </header>
        <div className="form-rows">
          <label className="form-row">
            <span className="form-label">{t("editor.name")} <i>*</i></span>
            <input value={journey.name} onChange={(e) => onChange({ ...journey, name: e.target.value })} />
          </label>
          <label className="form-row">
            <span className="form-label">{t("editor.description")}</span>
            <textarea rows={2} value={journey.description} onChange={(e) => onChange({ ...journey, description: e.target.value })} />
          </label>
          <div className="form-row">
            <span className="form-label">{t("journeys.colStatus")}</span>
            <div>
              <span className={`status-text st-${journey.status}`}>{journeyStatusLabel(journey.status)}</span>
              <small>{t("editor.statusHelp")}</small>
            </div>
          </div>
          <div className="form-row">
            <span className="form-label">{t("editor.reentry")} <i>*</i></span>
            <div className="row">
              <select className="grow" value={settings.reentry} onChange={(e) => setSettings({ ...settings, reentry: e.target.value as JourneySettings["reentry"], cooldownDays: e.target.value === "cooldown" ? (settings.cooldownDays ?? 7) : undefined })}>
                <option value="once">{t("editor.reentryOnce")}</option>
                <option value="cooldown">{t("editor.reentryCooldown")}</option>
                <option value="always">{t("editor.reentryAlways")}</option>
              </select>
              {settings.reentry === "cooldown" && (
                <>
                  <input type="number" min={1} className="input-num" aria-label={t("editor.cooldownDays")} value={settings.cooldownDays ?? 7} onChange={(e) => setSettings({ ...settings, cooldownDays: Number(e.target.value) })} />
                  <span className="muted">{t("common.days")}</span>
                </>
              )}
            </div>
          </div>
          <div className="form-row">
            <span className="form-label">
              {t("editor.triggerTitle")} <i>*</i>
              <small>{t("editor.triggerRowHelp")}</small>
            </span>
            <div className="summary-box">
              <div>
                <div><b>{t("journeys.triggerPrefix")}:</b> {!triggerType ? t("journeys.noTrigger") : triggerType === "trigger_segment_entry" ? nodeLabel(triggerType) : `${nodeLabel(triggerType)}, ${triggerText}`}</div>
                <div><b>{t("editor.segmentLabel")}:</b> {segId ? (segments.find((s) => s.id === segId)?.name ?? `#${segId}`) : t("journeys.allPlayers")}</div>
                <div><b>{t("editor.extraConditions")}:</b> {filters ? tCount("count.conditions", filters) : t("editor.notSet")}</div>
              </div>
              <button className="btn btn-sm" onClick={onEditTrigger}>{t("editor.edit")}</button>
            </div>
          </div>
          <div className="form-row">
            <span className="form-label">
              {t("editor.goal")}
              <small>{t("editor.goalHelp")}</small>
            </span>
            <div className="row">
              <select className="grow" value={settings.goal?.eventType ?? ""} onChange={(e) => setSettings({ ...settings, goal: e.target.value ? { eventType: e.target.value, windowDays: settings.goal?.windowDays ?? 7 } : undefined })}>
                <option value="">{t("editor.noGoal")}</option>
                {fields.eventTypes.map((ev) => <option key={ev} value={ev}>{eventLabel(ev)}</option>)}
              </select>
              {settings.goal && (
                <>
                  <span className="muted">{t("editor.within")}</span>
                  <input type="number" min={1} max={90} className="input-num" aria-label={t("editor.goalWindow")} value={settings.goal.windowDays} onChange={(e) => setSettings({ ...settings, goal: { ...settings.goal!, windowDays: Number(e.target.value) } })} />
                  <span className="muted">{t("common.days")}</span>
                </>
              )}
            </div>
          </div>
        </div>
        <div className="card-foot">
          <button className="btn btn-primary" onClick={onNext}>{t("editor.nextStep")}</button>
        </div>
      </section>

      <section className="card">
        <button className="card-head card-toggle" onClick={() => setAdvanced(!advanced)} aria-expanded={advanced}>
          <span className="card-dot" aria-hidden="true" />
          {t("editor.advanced")}
          <span className="grow" />
          <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" style={{ transform: advanced ? "rotate(180deg)" : undefined }}><path d="m4 6 4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.6" /></svg>
        </button>
        {advanced && (
          <div className="form-rows">
            <div className="form-row">
              <span className="form-label">
                {t("editor.controlGroup")}
                <small>{t("editor.controlGroupHelp")}</small>
              </span>
              <div>{controlPercent ? <b>{controlPercent}%</b> : <span className="muted">{t("editor.noControlGroup")}</span>}</div>
            </div>
            <div className="form-row">
              <span className="form-label">{t("editor.sendRules")}</span>
              <div>
                <small style={{ margin: 0 }}>{t("editor.sendRulesHelp")}</small> <Link to="/configuracion">{t("nav.brand")}</Link>
              </div>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}

function AnalyticsTab({ stats, nodes, published, segmentName }: { stats?: JourneyStats; nodes: JourneyFlowNode[]; published: boolean; segmentName: (id: number) => string | undefined }) {
  if (!published) return <div className="general"><div className="card empty">{t("editor.analyticsUnpublished")}</div></div>;
  if (!stats) return <div className="general muted">{t("common.loading")}</div>;
  const tot = stats.totals;
  return (
    <div className="general general-wide">
      <div className="kpis">
        <div className="kpi-tile"><span>{t("editor.kpiEntered")}</span><b>{fmtNum(tot.entered)}</b></div>
        <div className="kpi-tile"><span>{t("editor.kpiRunning")}</span><b>{fmtNum(tot.running)}</b></div>
        <div className="kpi-tile"><span>{t("editor.kpiCompleted")}</span><b>{fmtNum(tot.completed)}</b></div>
        <div className="kpi-tile"><span>{t("editor.kpiConverted")}</span><b>{fmtNum(tot.converted)}</b></div>
        <div className="kpi-tile"><span>{t("editor.conversion")}</span><b>{pct(tot.converted, tot.entered)}</b></div>
      </div>
      <section className="card">
        <header className="card-head">{t("editor.byStep")}</header>
        <table className="data">
          <thead>
            <tr>
              <th>{t("editor.step")}</th>
              <th className="num">{t("journeys.colEntered")}</th>
              <th className="num">{t("editor.waitingCol")}</th>
              <th>{t("editor.exits")}</th>
            </tr>
          </thead>
          <tbody>
            {nodes.map((n) => {
              const s = stats.nodes[n.id];
              const ports = outputPorts(n.data.type, n.data.config);
              return (
                <tr key={n.id}>
                  <td>
                    <div className={`step-cell t-${toneOf(n.data.type)}`}>
                      <Glyph type={n.data.type} />
                      <div className="title-cell">
                        <strong>{nodeLabel(n.data.type)}</strong>
                        <span>{summarize(n.data.type, n.data.config, segmentName)}</span>
                      </div>
                    </div>
                  </td>
                  <td className="num">{fmtNum(s?.entered ?? 0)}</td>
                  <td className="num">{fmtNum(s?.waiting ?? 0)}</td>
                  <td className="muted">{ports.map((p) => `${portLabel(n.data.type, p, n.data.config)}: ${fmtNum(s?.exits[p] ?? 0)}`).join(", ") || "—"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>
      {stats.variants.length > 0 && (
        <section className="card">
          <header className="card-head">{t("editor.byBranch")}</header>
          <table className="data">
            <thead>
              <tr><th>{t("editor.branch")}</th><th className="num">{t("journeys.colEntered")}</th><th className="num">{t("journeys.colConverted")}</th><th className="num">{t("editor.conversion")}</th></tr>
            </thead>
            <tbody>
              {stats.variants.map((v) => (
                <tr key={v.variant}>
                  <td>{v.variant}</td>
                  <td className="num">{fmtNum(v.entered)}</td>
                  <td className="num">{fmtNum(v.converted)}</td>
                  <td className="num">{pct(v.converted, v.entered)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </div>
  );
}
