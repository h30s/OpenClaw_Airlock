import type { RiskClassification, RiskTier } from "../types/index.js";

const STRICT: Record<RiskTier, number> = {
  GREEN: 0,
  AMBER: 1,
  RED: 2,
  BLOCKED: 3,
};

function executionForTier(tier: RiskTier): RiskClassification["execution_mode"] {
  if (tier === "BLOCKED") return "blocked";
  if (tier === "RED") return "approval";
  if (tier === "AMBER") return "notify";
  return "auto";
}

/**
 * PRD §8.3: users may only harden tiers (stricter), never weaken defaults.
 */
export function applyHardeningOverride(
  base: RiskClassification,
  overrideTier: RiskTier | undefined
): RiskClassification {
  if (!overrideTier || base.tier === "BLOCKED") return base;
  if (STRICT[overrideTier] < STRICT[base.tier]) return base;
  if (STRICT[overrideTier] === STRICT[base.tier]) return base;
  return {
    ...base,
    tier: overrideTier,
    matched_rule: `${base.matched_rule}+USER_HARDENING`,
    requires_approval: overrideTier === "RED",
    execution_mode: executionForTier(overrideTier),
    reason: `Policy hardened by user override to ${overrideTier}`,
  };
}
