-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateTable
CREATE TABLE "Intent" (
    "id" TEXT NOT NULL,
    "agentId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "targetService" TEXT NOT NULL,
    "parameters" JSONB NOT NULL,
    "requestedOperation" TEXT NOT NULL,
    "resourceId" TEXT NOT NULL,
    "targetRef" TEXT,
    "humanSummary" TEXT NOT NULL,
    "expectedSideEffect" TEXT NOT NULL,
    "policyContext" JSONB NOT NULL,
    "agentReason" TEXT NOT NULL,
    "agentRiskAssessment" TEXT NOT NULL,
    "riskTier" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "tokenId" TEXT,
    "executionResult" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "resolvedAt" TIMESTAMP(3),
    "resolvedBy" TEXT,

    CONSTRAINT "Intent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AuditEntry" (
    "id" TEXT NOT NULL,
    "intentId" TEXT,
    "eventType" TEXT NOT NULL,
    "service" TEXT,
    "action" TEXT,
    "resourceId" TEXT,
    "targetRef" TEXT,
    "endpoint" TEXT,
    "policyRule" TEXT,
    "providerScopes" TEXT[],
    "tokenId" TEXT,
    "approvalId" TEXT,
    "humanSummary" TEXT,
    "providerExpiresAt" TIMESTAMP(3),
    "userId" TEXT,
    "method" TEXT,
    "details" JSONB,
    "timestamp" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AuditEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RiskOverride" (
    "id" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "tier" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "reason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RiskOverride_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AirlockState" (
    "id" TEXT NOT NULL DEFAULT 'singleton',
    "sealed" BOOLEAN NOT NULL DEFAULT false,
    "sealedAt" TIMESTAMP(3),
    "sealedBy" TEXT,

    CONSTRAINT "AirlockState_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ConnectedService" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "service" TEXT NOT NULL,
    "connected" BOOLEAN NOT NULL DEFAULT false,
    "connectedAt" TIMESTAMP(3),
    "scopes" TEXT[],

    CONSTRAINT "ConnectedService_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AuditEntry_eventType_idx" ON "AuditEntry"("eventType");

-- CreateIndex
CREATE INDEX "AuditEntry_action_idx" ON "AuditEntry"("action");

-- CreateIndex
CREATE INDEX "AuditEntry_resourceId_idx" ON "AuditEntry"("resourceId");

-- CreateIndex
CREATE INDEX "AuditEntry_service_idx" ON "AuditEntry"("service");

-- CreateIndex
CREATE INDEX "AuditEntry_timestamp_idx" ON "AuditEntry"("timestamp");

-- CreateIndex
CREATE UNIQUE INDEX "RiskOverride_action_userId_key" ON "RiskOverride"("action", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "ConnectedService_userId_service_key" ON "ConnectedService"("userId", "service");

-- AddForeignKey
ALTER TABLE "AuditEntry" ADD CONSTRAINT "AuditEntry_intentId_fkey" FOREIGN KEY ("intentId") REFERENCES "Intent"("id") ON DELETE SET NULL ON UPDATE CASCADE;
