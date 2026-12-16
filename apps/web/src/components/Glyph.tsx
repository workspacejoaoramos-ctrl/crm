/** Small line icons for journey nodes; drawn here so the UI has no icon-font dependency. */
const PATHS: Record<string, string> = {
  trigger_event: "M9 2 4 9h4l-1 5 5-7H8l1-5Z",
  trigger_segment_entry: "M3 8h7m0 0-3-3m3 3-3 3M12 3v10",
  trigger_schedule: "M8 4v4l3 2M14 8A6 6 0 1 1 2 8a6 6 0 0 1 12 0Z",
  send_email: "M2 4h12v8H2zM2 4l6 5 6-5",
  send_sms: "M3 3h10v7H7l-3 3v-3H3z",
  send_push: "M8 2a4 4 0 0 0-4 4v3l-1 2h10l-1-2V6a4 4 0 0 0-4-4ZM6.5 13a1.5 1.5 0 0 0 3 0",
  send_popup: "M2 3h12v10H2zM2 6h12M10 9h2",
  send_inbox: "M2 9h3l1 2h4l1-2h3M3 3h10l1 6v4H2V9z",
  delay: "M5 2h6M5 14h6M5 2c0 3 6 3 6 6s-6 3-6 6M11 2c0 3-6 3-6 6s6 3 6 6",
  wait_until: "M8 4v4h3M14 8A6 6 0 1 1 2 8a6 6 0 0 1 12 0Z",
  wait_event: "M2 8h3l2-4 2 8 2-4h3",
  split: "M8 14V9m0 0L3 3m5 6 5-6",
  check_profile: "M8 2 14 8 8 14 2 8Z",
  add_tag: "M2 2h6l6 6-6 6-6-6zM5 5h.01M11 2v4M9 4h4",
  remove_tag: "M2 2h6l6 6-6 6-6-6zM5 5h.01",
  webhook: "M6 10a3 3 0 1 1 3-5M10 6a3 3 0 1 1-3 5M5 13h6",
  grant_bonus: "M2 6h12v3H2zM3 9h10v5H3zM8 6v8M8 6S6 2 4.5 3.5 8 6 8 6s2-4 3.5-2.5S8 6 8 6",
  goal: "M3 14V2m0 1h9l-2 3 2 3H3",
  stop: "M4 4h8v8H4z",
};

export function Glyph({ type }: { type: string }) {
  return (
    <span className="glyph" aria-hidden="true">
      <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
        <path d={PATHS[type] ?? "M3 8h10"} />
      </svg>
    </span>
  );
}
