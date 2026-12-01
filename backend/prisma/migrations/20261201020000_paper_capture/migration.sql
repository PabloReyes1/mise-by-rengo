-- Captura de contingencia en papel (Docs/09 §10.2)

-- AlterTable
ALTER TABLE "occupancies" ADD COLUMN     "paper_at" TIMESTAMPTZ(6),
ADD COLUMN     "paper_number" INTEGER;

-- AlterTable
ALTER TABLE "orders" ADD COLUMN     "source" TEXT NOT NULL DEFAULT 'DEVICE';

-- CreateIndex
CREATE UNIQUE INDEX "occupancies_branch_id_paper_number_key" ON "occupancies"("branch_id", "paper_number");

-- A mano: el número y la hora del papel van juntos; el origen del pedido es uno de dos
ALTER TABLE "occupancies" ADD CONSTRAINT "occupancies_paper_check"
  CHECK ((paper_number IS NULL) = (paper_at IS NULL));
ALTER TABLE "orders" ADD CONSTRAINT "orders_source_check" CHECK (source IN ('DEVICE', 'PAPER'));
