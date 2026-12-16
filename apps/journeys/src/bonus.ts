/**
 * ASSUMPTION: the operator's bonus engine is unknown. The CRM only asks the platform to grant a
 * bonus already configured there ("give bonus X to player Y"). Each platform gets a provider;
 * until then the simulated provider approves every request.
 */
export interface BonusProvider {
  grant(req: { brand: string; playerExternalId: string; bonusTemplateId: string; reference: string }): Promise<
    { ok: true; externalId: string } | { ok: false; reason: string }
  >;
}

export const simulatedBonusProvider: BonusProvider = {
  async grant(req) {
    return { ok: true, externalId: `sim-bonus-${req.reference}` };
  },
};
