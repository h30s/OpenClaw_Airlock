import type { RiskTier } from "../types/index.js";

/** Baseline tier per action before user hardening overrides (PRD §8). */
export const DEFAULT_TIER_FOR_ACTION: Record<string, RiskTier> = {
  github_read_issues: "GREEN",
  github_add_labels: "AMBER",
  github_comment_pr: "AMBER",
  /** Baseline for protected-branch merges; engine may classify non-protected as AMBER. */
  github_merge_pr: "RED",
  delete_repo: "BLOCKED",
};

const STRICT: Record<RiskTier, number> = {
  GREEN: 0,
  AMBER: 1,
  RED: 2,
  BLOCKED: 3,
};

export function isValidHardeningOverride(action: string, overrideTier: RiskTier): boolean {
  const base = DEFAULT_TIER_FOR_ACTION[action];
  if (!base) return false;
  if (base === "BLOCKED") return false;
  return STRICT[overrideTier] > STRICT[base];
}
