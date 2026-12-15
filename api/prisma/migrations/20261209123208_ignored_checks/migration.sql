-- AlterTable
ALTER TABLE "Repository" ADD COLUMN     "ignoredChecks" TEXT[] DEFAULT ARRAY[]::TEXT[];
