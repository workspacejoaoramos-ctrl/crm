import { Handle, Position, type NodeProps, type Node } from "@xyflow/react";
import type { NodeCatalog } from "../lib/api";
import { fmtNum, nodeLabel } from "../lib/labels";
import { t } from "../i18n";
import { outputPorts, portLabel, summarize, toneOf } from "../lib/graph";
import { Glyph } from "./Glyph";

export interface NodeData extends Record<string, unknown> {
  type: string;
  config: Record<string, unknown>;
  catalog: NodeCatalog;
  stats?: { entered: number; waiting: number; exits: Record<string, number> };
  errorCount?: number;
  connected?: string[];
  segmentName?: (id: number) => string | undefined;
}
export type JourneyFlowNode = Node<NodeData, "journey">;

/**
 * Canvas node. The trigger is drawn as the round start point; every other step is a tinted card
 * with a solid icon tile, its name and a one-line summary. Live counters sit on the top edge and
 * validation errors appear as a numbered red badge, so problems are visible without opening steps.
 */
export function JourneyNodeView({ data, selected }: NodeProps<JourneyFlowNode>) {
  const ports = outputPorts(data.type, data.config);
  const tone = toneOf(data.type);
  const stats = data.stats;
  const summary = summarize(data.type, data.config, data.segmentName);
  const open = ports.filter((p) => !data.connected?.includes(p));

  if (tone === "start") {
    return (
      <div className={`jstart${selected ? " selected" : ""}`}>
        {!!data.errorCount && <span className="jbadge-err">{data.errorCount}</span>}
        <div className="jstart-dot" aria-label={t("editor.start")}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 3 2.6 5.6 6.1.7-4.5 4.2 1.2 6L12 16.6 6.6 19.5l1.2-6-4.5-4.2 6.1-.7Z" fill="currentColor" /></svg>
        </div>
        <div className="jstart-label" title={summary}>{summary}</div>
        {stats && <span className="jcount" title={t("node.entered")}>{fmtNum(stats.entered)}</span>}
        <Handle id="next" type="source" position={Position.Bottom} />
      </div>
    );
  }

  return (
    <div className={`jnode t-${tone}${selected ? " selected" : ""}${data.errorCount ? " has-error" : ""}`}>
      <Handle type="target" position={Position.Top} />
      {!!data.errorCount && <span className="jbadge-err">{data.errorCount}</span>}
      {stats && (
        <span className="jcounts">
          <span className="jcount" title={t("node.entered")}>{fmtNum(stats.entered)}</span>
          {stats.waiting > 0 && <span className="jcount waiting" title={t("node.waiting")}>{fmtNum(stats.waiting)}</span>}
        </span>
      )}
      <Glyph type={data.type} />
      <div className="jnode-text">
        <div className="jnode-title">{nodeLabel(data.type)}</div>
        <div className="jnode-sub" title={summary}>{summary}</div>
      </div>
      <svg className="jnode-gear" viewBox="0 0 16 16" aria-hidden="true">
        <rect x="2.5" y="2.5" width="11" height="11" rx="2" fill="none" stroke="currentColor" strokeWidth="1.2" />
        <path d="M5 6h6M5 8h6M5 10h4" stroke="currentColor" strokeWidth="1.2" />
      </svg>
      {ports.map((p, i) => {
        const left = `${((i + 1) / (ports.length + 1)) * 100}%`;
        return (
          <span key={p}>
            <Handle id={p} type="source" position={Position.Bottom} style={{ left }} />
            {ports.length > 1 && open.includes(p) && <span className="jport" style={{ left }}>{portLabel(data.type, p, data.config)}</span>}
          </span>
        );
      })}
    </div>
  );
}
