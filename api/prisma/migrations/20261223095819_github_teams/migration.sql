-- AlterTable
ALTER TABLE "WorkItem" ADD COLUMN     "requestedFrom" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- CreateTable
CREATE TABLE "GithubTeam" (
    "id" TEXT NOT NULL,
    "organization" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "GithubTeam_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "GithubTeam_organization_slug_key" ON "GithubTeam"("organization", "slug");
