-- AlterTable
ALTER TABLE "Run" ADD COLUMN     "commentId" TEXT;

-- CreateTable
CREATE TABLE "GuidelineProposal" (
    "id" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "guidelineId" TEXT,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "kind" "WorkItemKind",
    "repositoryId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "GuidelineProposal_pkey" PRIMARY KEY ("id")
);

-- AddForeignKey
ALTER TABLE "GuidelineProposal" ADD CONSTRAINT "GuidelineProposal_runId_fkey" FOREIGN KEY ("runId") REFERENCES "Run"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GuidelineProposal" ADD CONSTRAINT "GuidelineProposal_guidelineId_fkey" FOREIGN KEY ("guidelineId") REFERENCES "Guideline"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GuidelineProposal" ADD CONSTRAINT "GuidelineProposal_repositoryId_fkey" FOREIGN KEY ("repositoryId") REFERENCES "Repository"("id") ON DELETE CASCADE ON UPDATE CASCADE;
