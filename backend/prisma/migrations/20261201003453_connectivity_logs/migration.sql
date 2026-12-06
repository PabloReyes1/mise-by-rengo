-- CreateTable
CREATE TABLE "connectivity_logs" (
    "id" UUID NOT NULL,
    "device_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "offline_from" TIMESTAMPTZ(6) NOT NULL,
    "offline_to" TIMESTAMPTZ(6) NOT NULL,
    "duration_s" INTEGER NOT NULL,
    "pending_ops_max" INTEGER NOT NULL DEFAULT 0,
    "network_type" TEXT,
    "notes" TEXT,
    "received_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "connectivity_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "connectivity_logs_branch_id_offline_from_idx" ON "connectivity_logs"("branch_id", "offline_from");
