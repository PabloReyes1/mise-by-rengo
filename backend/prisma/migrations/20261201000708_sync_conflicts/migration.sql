-- CreateTable
CREATE TABLE "sync_conflicts" (
    "id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "type" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'ABIERTO',
    "entities" JSONB NOT NULL,
    "detail" JSONB NOT NULL,
    "device_id" UUID,
    "dedupe_key" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolution" TEXT,
    "note" TEXT,
    "resolved_by" UUID,
    "resolved_at" TIMESTAMPTZ(6),

    CONSTRAINT "sync_conflicts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "sync_conflicts_dedupe_key_key" ON "sync_conflicts"("dedupe_key");

-- CreateIndex
CREATE INDEX "sync_conflicts_branch_id_status_created_at_idx" ON "sync_conflicts"("branch_id", "status", "created_at");
