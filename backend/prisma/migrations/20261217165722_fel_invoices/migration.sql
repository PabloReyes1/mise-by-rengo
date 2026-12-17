-- AlterTable
ALTER TABLE "bills" ADD COLUMN     "requires_invoice" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "branches" ADD COLUMN     "fel_establishment_code" INTEGER;

-- AlterTable
ALTER TABLE "license" ADD COLUMN     "fel_year_start" DATE;

-- CreateTable
CREATE TABLE "invoices" (
    "id" UUID NOT NULL,
    "bill_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "doc_type" TEXT NOT NULL,
    "parent_invoice_id" UUID,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "internal_ref" TEXT NOT NULL,
    "receiver_kind" TEXT NOT NULL,
    "receiver_id" TEXT NOT NULL,
    "receiver_name" TEXT NOT NULL,
    "receiver_email" TEXT,
    "total" DECIMAL(12,2) NOT NULL,
    "tax_total" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "lines" JSONB NOT NULL DEFAULT '[]',
    "reason" TEXT,
    "issued_at" TIMESTAMPTZ(6) NOT NULL,
    "access_number" VARCHAR(9),
    "contingency_reason" TEXT,
    "contingency_notified_at" TIMESTAMPTZ(6),
    "uuid" TEXT,
    "serie" TEXT,
    "number" TEXT,
    "certified_at" TIMESTAMPTZ(6),
    "issuer_nit" TEXT NOT NULL DEFAULT '',
    "issuer_name" TEXT NOT NULL DEFAULT '',
    "establishment_code" TEXT NOT NULL DEFAULT '',
    "environment" TEXT NOT NULL DEFAULT 'mock',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "last_attempt_at" TIMESTAMPTZ(6),
    "error" TEXT,
    "voided_at" TIMESTAMPTZ(6),
    "void_reason" TEXT,
    "void_error" TEXT,
    "created_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "invoices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "invoice_xml" (
    "uuid" TEXT NOT NULL,
    "xml" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "invoice_xml_pkey" PRIMARY KEY ("uuid")
);

-- CreateIndex
CREATE UNIQUE INDEX "invoices_internal_ref_key" ON "invoices"("internal_ref");

-- CreateIndex
CREATE UNIQUE INDEX "invoices_access_number_key" ON "invoices"("access_number");

-- CreateIndex
CREATE UNIQUE INDEX "invoices_uuid_key" ON "invoices"("uuid");

-- CreateIndex
CREATE INDEX "invoices_bill_id_idx" ON "invoices"("bill_id");

-- CreateIndex
CREATE INDEX "invoices_status_idx" ON "invoices"("status");

-- CreateIndex
CREATE INDEX "invoices_certified_at_idx" ON "invoices"("certified_at");

-- Permiso nuevo "Administrar facturas" (Docs/22 §6): a los roles que ya ven reportes financieros
INSERT INTO "role_permissions" ("role_id", "permission_code")
SELECT "role_id", 'fel.manage' FROM "role_permissions" WHERE "permission_code" = 'reports.financial'
ON CONFLICT DO NOTHING;
