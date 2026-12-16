import type { NodeType } from "./graph.js";

export type NodeGroup = "trigger" | "message" | "wait" | "logic" | "profile" | "action";

/** Palette metadata for the editor (es-MX). Ports labels describe each output. */
export const NODE_CATALOG: Record<NodeType, { group: NodeGroup; label: string; description: string; ports?: Record<string, string> }> = {
  trigger_event: { group: "trigger", label: "Evento", description: "Entra cuando ocurre un evento (depósito, registro, apuesta…)" },
  trigger_segment_entry: { group: "trigger", label: "Entrada a segmento", description: "Entra cuando el jugador pasa a cumplir un segmento" },
  trigger_schedule: { group: "trigger", label: "Programada", description: "Entra todo un segmento en un horario recurrente" },
  send_email: { group: "message", label: "Email", description: "Envía un correo" },
  send_sms: { group: "message", label: "SMS", description: "Envía un SMS" },
  send_push: { group: "message", label: "Push", description: "Notificación push en app o web" },
  send_popup: { group: "message", label: "Popup", description: "Mensaje en el sitio mientras el jugador está conectado" },
  send_inbox: { group: "message", label: "Buzón", description: "Mensaje en el buzón del jugador" },
  delay: { group: "wait", label: "Esperar", description: "Espera un tiempo fijo" },
  wait_until: { group: "wait", label: "Esperar hasta", description: "Espera hasta una hora del día del jugador" },
  wait_event: { group: "wait", label: "Esperar evento", description: "Espera un evento con plazo", ports: { event: "Ocurrió", timeout: "Venció el plazo" } },
  split: { group: "logic", label: "División A/B", description: "Divide el tráfico en ramas y grupo de control" },
  check_profile: { group: "logic", label: "Condición", description: "Sigue por sí o no según el perfil", ports: { yes: "Sí", no: "No" } },
  add_tag: { group: "profile", label: "Agregar etiqueta", description: "Marca al jugador con una etiqueta" },
  remove_tag: { group: "profile", label: "Quitar etiqueta", description: "Quita una etiqueta del jugador" },
  webhook: { group: "action", label: "Webhook", description: "Llama a un sistema externo" },
  grant_bonus: { group: "action", label: "Otorgar bono", description: "Pide a la plataforma otorgar un bono, con presupuesto diario", ports: { granted: "Otorgado", rejected: "Rechazado" } },
  goal: { group: "logic", label: "Conversión", description: "Marca una conversión para los reportes" },
  stop: { group: "logic", label: "Fin", description: "Termina la jornada" },
};
