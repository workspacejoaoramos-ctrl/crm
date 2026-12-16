import { describe, expect, it } from "vitest";
import { bucket, pickBranch, validateJourney } from "../src/index.js";

const edge = (source: string, sourcePort: string, target: string) => ({ id: `${source}-${sourcePort}`, source, sourcePort, target });
const errors = (graph: unknown) => validateJourney(graph).issues.filter((i) => i.severity === "error").map((i) => i.message);

describe("journey validation", () => {
  const valid = {
    nodes: [
      { id: "t", type: "trigger_event", config: { eventType: "deposit" } },
      { id: "m", type: "send_email", config: { subject: "Hola", text: "Bienvenido" } },
    ],
    edges: [edge("t", "next", "m")],
  };

  it("accepts a minimal journey and applies defaults", () => {
    const { graph, issues } = validateJourney(valid);
    expect(issues.filter((i) => i.severity === "error")).toEqual([]);
    expect(graph.nodes[1]!.config.category).toBe("marketing");
  });

  it("requires exactly one connected trigger", () => {
    expect(errors({ nodes: [valid.nodes[1]], edges: [] })).toContain("La jornada necesita un disparador");
    expect(errors({ ...valid, edges: [] })).toContain("Conecta el disparador al primer paso");
  });

  it("reports node config errors in Spanish, per node", () => {
    const r = validateJourney({ ...valid, nodes: [valid.nodes[0], { id: "m", type: "send_email", config: { text: "" } }] });
    expect(r.issues).toContainEqual({ severity: "error", nodeId: "m", code: "subject_missing", message: "Falta el asunto" });
  });

  it("rejects cycles, unknown ports and double connections", () => {
    const g = {
      nodes: [valid.nodes[0], { id: "a", type: "delay", config: { amount: 1, unit: "days" } }, { id: "b", type: "delay", config: { amount: 1, unit: "days" } }],
      edges: [edge("t", "next", "a"), edge("a", "next", "b"), edge("b", "next", "a"), edge("a", "yes", "b")],
    };
    const e = errors(g);
    expect(e).toContain("La jornada tiene un ciclo");
    expect(e).toContain('Salida "yes" no existe');
  });

  it("forbids a popup as the first step of a scheduled campaign", () => {
    const g = {
      nodes: [{ id: "t", type: "trigger_schedule", config: { segmentId: 1, cron: "0 10 * * 1" } }, { id: "p", type: "send_popup", config: { title: "Hola", text: "x" } }],
      edges: [edge("t", "next", "p")],
    };
    expect(errors(g)[0]).toMatch(/popup no puede ser el primer paso/);
  });

  it("requires split percentages to add up to 100", () => {
    const g = {
      nodes: [valid.nodes[0], { id: "s", type: "split", config: { branches: [{ id: "a", label: "A", percent: 50 }, { id: "b", label: "B", percent: 40 }] } }],
      edges: [edge("t", "next", "s")],
    };
    expect(errors(g)).toContain("Los porcentajes deben sumar 100");
  });
});

describe("traffic split", () => {
  it("is stable per key and roughly follows the percentages", () => {
    expect(bucket("run-1:split")).toBe(bucket("run-1:split"));
    const branches = [{ id: "a", percent: 80 }, { id: "control", percent: 20 }];
    const counts = { a: 0, control: 0 } as Record<string, number>;
    for (let i = 0; i < 10_000; i++) counts[pickBranch(branches, `run-${i}:n`)!]!++;
    expect(counts.a! / 10_000).toBeGreaterThan(0.77);
    expect(counts.a! / 10_000).toBeLessThan(0.83);
  });
});
