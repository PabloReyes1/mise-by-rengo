-- CreateTable
CREATE TABLE "ai_queries" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "branch_scope" UUID[],
    "asked_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "question" TEXT NOT NULL,
    "semantic_query" JSONB,
    "rows_returned" INTEGER NOT NULL DEFAULT 0,
    "model" TEXT NOT NULL DEFAULT '',
    "tokens_in" INTEGER NOT NULL DEFAULT 0,
    "tokens_out" INTEGER NOT NULL DEFAULT 0,
    "cache_read_tokens" INTEGER NOT NULL DEFAULT 0,
    "cache_write_tokens" INTEGER NOT NULL DEFAULT 0,
    "cost_usd" DECIMAL(12,6),
    "latency_ms" INTEGER NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL,
    "counted" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "ai_queries_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ai_queries_user_id_asked_at_idx" ON "ai_queries"("user_id", "asked_at");

-- CreateIndex
CREATE INDEX "ai_queries_counted_idx" ON "ai_queries"("counted");


-- Estados del asistente (Docs/10 §8)
ALTER TABLE "ai_queries" ADD CONSTRAINT "ai_queries_status_check" CHECK ("status" IN ('OK', 'SIN_DATOS', 'ERROR'));
