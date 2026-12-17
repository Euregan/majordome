-- AlterTable
ALTER TABLE "Run" ADD COLUMN     "guidelineProposalId" TEXT;

-- AddForeignKey
ALTER TABLE "Run" ADD CONSTRAINT "Run_guidelineProposalId_fkey" FOREIGN KEY ("guidelineProposalId") REFERENCES "GuidelineProposal"("id") ON DELETE SET NULL ON UPDATE CASCADE;
