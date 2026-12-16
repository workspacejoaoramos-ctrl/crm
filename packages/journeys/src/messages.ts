/**
 * Validation issue codes. The API returns the code (the back office translates it into the
 * analyst's language) plus a Spanish message as a fallback for other clients and logs.
 */
export const ISSUE_MESSAGES_ES = {
  message_empty: "El mensaje no puede estar vacío",
  choose_event: "Elige un evento",
  choose_segment: "Elige un segmento",
  invalid_cron: "Expresión cron inválida",
  subject_missing: "Falta el asunto",
  sms_too_long: "Máximo 600 caracteres",
  title_missing: "Falta el título",
  must_be_positive: "Debe ser mayor que cero",
  time_format: "Usa el formato HH:MM",
  min_two_branches: "Al menos dos ramas",
  split_sum_100: "Los porcentajes deben sumar 100",
  tag_missing: "Escribe la etiqueta",
  invalid_url: "URL inválida",
  choose_bonus: "Elige el bono",
  goal_name_missing: "Nombra la conversión",
  invalid_config: "Configuración inválida",
  duplicate_node_id: "Hay nodos con el mismo id",
  trigger_missing: "La jornada necesita un disparador",
  trigger_multiple: "Solo se permite un disparador por jornada",
  edge_unknown_node: "Conexión con un nodo inexistente",
  unknown_port: 'Salida "{port}" no existe',
  edge_into_trigger: "Nada puede conectarse a un disparador",
  port_multiple_edges: "Una salida solo puede tener una conexión",
  cycle: "La jornada tiene un ciclo",
  node_unreachable: "Nodo desconectado: nunca se ejecutará",
  trigger_unconnected: "Conecta el disparador al primer paso",
  popup_first_step: "Un popup no puede ser el primer paso de una campaña programada o por segmento: el jugador puede estar desconectado",
  split_branch_unconnected: "Rama sin conexión: los jugadores de esa rama salen de la jornada",
  no_messages: "La jornada no envía ningún mensaje",
  bonus_terms: "Bono: confirma que los términos del bono aparecen en el mensaje (rollover, vigencia)",
} as const;

export type IssueCode = keyof typeof ISSUE_MESSAGES_ES;

export const isIssueCode = (s: string): s is IssueCode => s in ISSUE_MESSAGES_ES;

export function issueMessageEs(code: IssueCode, params: Record<string, string> = {}): string {
  return ISSUE_MESSAGES_ES[code].replace(/\{(\w+)\}/g, (_, k: string) => params[k] ?? "");
}
