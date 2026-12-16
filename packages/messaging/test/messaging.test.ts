import { describe, expect, it } from "vitest";
import {
  DEFAULT_WINDOW,
  evaluatePolicy,
  isWithinWindow,
  nextAllowedTime,
  normalizePhone,
  renderMessage,
  signUnsubscribe,
  verifyUnsubscribe,
  type PolicyContext,
} from "../src/index.js";

describe("send window", () => {
  it("allows 10:00 on a Wednesday in Mexico City", () => {
    // 2026-12-16 is a Wednesday. 16:00Z = 10:00 in Mexico City (UTC-6, no DST since 2022).
    expect(isWithinWindow(new Date("2026-12-16T16:00:00Z"), "America/Mexico_City")).toBe(true);
  });

  it("defers 22:00 to 08:00 the next day", () => {
    const at = new Date("2026-12-17T04:00:00Z"); // Wed 22:00 local
    expect(nextAllowedTime(at, "America/Mexico_City").toISOString()).toBe("2026-12-17T14:00:00.000Z");
  });

  it("skips Sunday to Monday 08:00", () => {
    const sunday = new Date("2026-12-20T18:00:00Z"); // Sun 12:00 local
    expect(nextAllowedTime(sunday, "America/Mexico_City").toISOString()).toBe("2026-12-21T14:00:00.000Z");
  });

  it("uses each player's zone: Cancun is UTC-5", () => {
    const at = new Date("2026-12-16T13:30:00Z"); // 07:30 Mexico City, 08:30 Cancun
    expect(isWithinWindow(at, "America/Mexico_City")).toBe(false);
    expect(isWithinWindow(at, "America/Cancun")).toBe(true);
  });

  it("follows US daylight saving in Tijuana", () => {
    // July: Tijuana is UTC-7, so 08:00 local = 15:00Z. Saturday 2026-07-04 at 06:00 local.
    expect(nextAllowedTime(new Date("2026-07-04T13:00:00Z"), "America/Tijuana").toISOString()).toBe("2026-07-04T15:00:00.000Z");
    // December: UTC-8, so 08:00 local = 16:00Z.
    expect(nextAllowedTime(new Date("2026-12-16T10:00:00Z"), "America/Tijuana").toISOString()).toBe("2026-12-16T16:00:00.000Z");
  });
});

describe("phone normalization", () => {
  it.each([
    ["5512345678", "+525512345678"],
    ["+52 1 55 1234 5678", "+525512345678"],
    ["52 55 1234 5678", "+525512345678"],
    ["0052 5512345678", "+525512345678"],
    ["+1 619 555 0100", "+16195550100"],
  ])("%s -> %s", (raw, expected) => expect(normalizePhone(raw)).toBe(expected));

  it("rejects garbage", () => expect(normalizePhone("abc")).toBeNull());
});

const ctx = (over: Partial<PolicyContext> = {}): PolicyContext => ({
  now: new Date("2026-12-16T16:00:00Z"),
  request: { channel: "email", category: "marketing" },
  supportedChannels: ["email", "sms"],
  brand: { pausedChannels: [], consentMode: "opt_in", window: DEFAULT_WINDOW, segobPermit: "DGJS/123" },
  player: { timezone: "America/Mexico_City", rgStatus: "none", rgUntil: null },
  contact: { address: "j@example.mx", status: "valid" },
  consent: true,
  suppressed: false,
  ...over,
});

describe("compliance policy", () => {
  it("allows a compliant marketing email", () => {
    expect(evaluatePolicy(ctx())).toEqual({ decision: "allow" });
  });

  it("blocks self-excluded players, and reports every failing rule", () => {
    const d = evaluatePolicy(ctx({ player: { timezone: "America/Mexico_City", rgStatus: "self_exclusion", rgUntil: null }, consent: undefined }));
    expect(d).toEqual({ decision: "block", reasons: ["responsible_gaming", "no_consent"] });
  });

  it("lets an expired cooling-off pass", () => {
    const d = evaluatePolicy(ctx({ player: { timezone: "America/Mexico_City", rgStatus: "cooling_off", rgUntil: new Date("2026-12-01T00:00:00Z") } }));
    expect(d.decision).toBe("allow");
  });

  it("blocks REPEP / suppressed contacts, missing permit and bounced addresses", () => {
    const d = evaluatePolicy(ctx({ suppressed: true, brand: { ...ctx().brand, segobPermit: null }, contact: { address: "x@y.mx", status: "bounced" } }));
    expect(d).toEqual({ decision: "block", reasons: ["suppressed", "missing_permit", "contact_undeliverable"] });
  });

  it("honours the kill switch for every category", () => {
    const d = evaluatePolicy(ctx({ request: { channel: "sms", category: "operational" }, brand: { ...ctx().brand, pausedChannels: ["sms"] } }));
    expect(d).toEqual({ decision: "block", reasons: ["channel_paused"] });
  });

  it("opt_out mode only blocks an explicit refusal", () => {
    const brand = { ...ctx().brand, consentMode: "opt_out" as const };
    expect(evaluatePolicy(ctx({ brand, consent: undefined })).decision).toBe("allow");
    expect(evaluatePolicy(ctx({ brand, consent: false })).decision).toBe("block");
  });

  it("defers marketing outside the window but not operational messages", () => {
    const night = new Date("2026-12-17T05:00:00Z");
    expect(evaluatePolicy(ctx({ now: night })).decision).toBe("defer");
    expect(evaluatePolicy(ctx({ now: night, request: { channel: "email", category: "operational" }, consent: false })).decision).toBe("allow");
  });
});

describe("rendering", () => {
  const brand = { name: "Marca MX", segobPermit: "DGJS/123" };

  it("renders Liquid and appends the legal footer and unsubscribe link to marketing", async () => {
    const r = await renderMessage({
      channel: "email",
      category: "marketing",
      content: { subject: "Hola {{ player.firstName }}", html: "<html><body><p>Bono</p></body></html>", text: "Bono" },
      variables: { player: { firstName: "Ana" } },
      brand,
      unsubscribeUrl: "https://crm.example/u/abc",
    });
    expect(r.subject).toBe("Hola Ana");
    expect(r.text).toContain("permiso SEGOB DGJS/123");
    expect(r.text).toContain("https://crm.example/u/abc");
    expect(r.html).toMatch(/data-crm-legal>.*menores de edad.*Cancelar suscripción<\/a><\/div><\/body>/);
  });

  it("uses the short footer on SMS and none on operational messages", async () => {
    const sms = await renderMessage({ channel: "sms", category: "marketing", content: { text: "Hola" }, variables: {}, brand });
    expect(sms.text).toBe("Hola\n\nPermiso SEGOB DGJS/123. Prohibido para menores. Juega con responsabilidad.");
    const op = await renderMessage({ channel: "sms", category: "operational", content: { text: "Código 1234" }, variables: {}, brand });
    expect(op.text).toBe("Código 1234");
  });

  it("refuses marketing for a brand without a permit", async () => {
    await expect(
      renderMessage({ channel: "sms", category: "marketing", content: { text: "x" }, variables: {}, brand: { name: "B", segobPermit: null } }),
    ).rejects.toThrow(/SEGOB permit/);
  });
});

describe("unsubscribe tokens", () => {
  it("round-trips and rejects tampering", () => {
    const t = signUnsubscribe({ brand: "marca-mx", playerId: "p-1", channel: "email" }, "s3cret");
    expect(verifyUnsubscribe(t, "s3cret")).toEqual({ brand: "marca-mx", playerId: "p-1", channel: "email" });
    expect(verifyUnsubscribe(t, "other")).toBeNull();
    expect(verifyUnsubscribe(`x${t}`, "s3cret")).toBeNull();
  });
});
