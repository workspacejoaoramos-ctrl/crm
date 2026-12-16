import type { Channel } from "@crm/core";

export interface BrandLegal {
  name: string;
  segobPermit: string | null;
  /** Optional override of the default footer text (es-MX). Use {{permit}} and {{brand}}. */
  footerLong?: string | null;
  footerShort?: string | null;
}

/**
 * Reglamento de la Ley Federal de Juegos y Sorteos, art. 9: advertising must show the SEGOB
 * permit number, the prohibition for minors and a responsible-gaming message.
 * Default wording is a starting point and must be validated by Mexican gaming counsel.
 */
export const DEFAULT_FOOTER_LONG =
  "{{brand}} opera bajo el permiso SEGOB {{permit}}. Prohibidos los juegos con apuesta para menores de edad. " +
  "Juega con responsabilidad: el juego es entretenimiento, no una fuente de ingresos.";

export const DEFAULT_FOOTER_SHORT = "Permiso SEGOB {{permit}}. Prohibido para menores. Juega con responsabilidad.";

export class MissingPermitError extends Error {
  constructor(brand: string) {
    super(`Brand ${brand} has no SEGOB permit configured; marketing cannot be sent`);
  }
}

export function legalFooter(brand: BrandLegal, channel: Channel): string {
  if (!brand.segobPermit) throw new MissingPermitError(brand.name);
  const template = channel === "email" || channel === "inbox"
    ? (brand.footerLong ?? DEFAULT_FOOTER_LONG)
    : (brand.footerShort ?? DEFAULT_FOOTER_SHORT);
  return template.replaceAll("{{permit}}", brand.segobPermit).replaceAll("{{brand}}", brand.name);
}
