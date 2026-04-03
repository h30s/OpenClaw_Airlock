import { z } from "zod";

export const intentRequestSchema = z.object({
  id: z.string().uuid(),
  timestamp: z.string(),
  agent_id: z.string(),
  action: z.string(),
  target_service: z.enum(["github", "gmail", "slack"]),
  parameters: z.record(z.unknown()),
  requested_operation: z.string(),
  resource_id: z.string(),
  target_ref: z.string().optional(),
  human_summary: z.string(),
  expected_side_effect: z.string(),
  policy_context_snapshot: z.object({
    boundary: z.string(),
    expected_endpoint: z.string(),
    repo_allowlisted: z.boolean(),
    target_protected: z.boolean().optional(),
  }),
  agent_reason: z.string(),
  agent_risk_assessment: z.enum(["green", "amber", "red"]),
});

export type IntentRequestParsed = z.infer<typeof intentRequestSchema>;
