-- AlterTable
ALTER TABLE "Document" ADD COLUMN     "sourceEventId" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "Document_sourceEventId_key" ON "Document"("sourceEventId");
