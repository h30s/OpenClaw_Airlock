import type { PrismaClient } from "@prisma/client";

export interface AuditPayload {
  intentId?: string;
  eventType: string;
  service?: string;
  action?: string;
  resourceId?: string;
  targetRef?: string;
  endpoint?: string;
  policyRule?: string;
  providerScopes?: string[];
  tokenId?: string;
  approvalId?: string;
  humanSummary?: string;
  providerExpiresAt?: Date | null;
  userId?: string;
  method?: string;
  details?: Record<string, unknown>;
}

export class AuditLogger {
  constructor(private db: PrismaClient) {}

  async log(entry: AuditPayload): Promise<void> {
    await this.db.auditEntry.create({
      data: {
        intentId: entry.intentId,
        eventType: entry.eventType,
        service: entry.service,
        action: entry.action,
        resourceId: entry.resourceId,
        targetRef: entry.targetRef,
        endpoint: entry.endpoint,
        policyRule: entry.policyRule,
        providerScopes: entry.providerScopes ?? [],
        tokenId: entry.tokenId,
        approvalId: entry.approvalId,
        humanSummary: entry.humanSummary,
        providerExpiresAt: entry.providerExpiresAt ?? undefined,
        userId: entry.userId,
        method: entry.method,
        details: entry.details as object | undefined,
      },
    });
  }
}
