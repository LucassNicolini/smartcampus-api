-- AlterEnum
BEGIN;
CREATE TYPE "UserRole_new" AS ENUM ('SUPER_ADMIN', 'UNIVERSITY_ADMIN', 'ACTION_MANAGER', 'PROJECT_MANAGER');
ALTER TABLE "User" ALTER COLUMN "role" DROP DEFAULT;
-- EDITOR e VIEWER deixaram de existir: esses usuários passam para o perfil padrão
ALTER TABLE "User" ALTER COLUMN "role" TYPE "UserRole_new" USING (
  CASE WHEN "role"::text IN ('EDITOR', 'VIEWER') THEN 'ACTION_MANAGER' ELSE "role"::text END
)::"UserRole_new";
ALTER TYPE "UserRole" RENAME TO "UserRole_old";
ALTER TYPE "UserRole_new" RENAME TO "UserRole";
DROP TYPE "UserRole_old";
ALTER TABLE "User" ALTER COLUMN "role" SET DEFAULT 'ACTION_MANAGER';
COMMIT;

-- DropForeignKey
ALTER TABLE "Activity" DROP CONSTRAINT "Activity_responsibleId_fkey";

-- CreateTable
CREATE TABLE "ActivityResponsible" (
    "activityId" UUID NOT NULL,
    "userId" UUID NOT NULL,

    CONSTRAINT "ActivityResponsible_pkey" PRIMARY KEY ("activityId","userId")
);

-- O responsável único da atividade vira o primeiro item da lista de responsáveis
INSERT INTO "ActivityResponsible" ("activityId", "userId")
SELECT "id", "responsibleId" FROM "Activity" WHERE "responsibleId" IS NOT NULL;

-- DropForeignKey
ALTER TABLE "MetricTemplate" DROP CONSTRAINT "MetricTemplate_universityId_fkey";

-- DropForeignKey
ALTER TABLE "ActivityMetric" DROP CONSTRAINT "ActivityMetric_activityId_fkey";

-- DropForeignKey
ALTER TABLE "ActivityMetric" DROP CONSTRAINT "ActivityMetric_templateId_fkey";

-- DropForeignKey
ALTER TABLE "ActivityRecord" DROP CONSTRAINT "ActivityRecord_activityId_fkey";

-- DropForeignKey
ALTER TABLE "ActivityRecord" DROP CONSTRAINT "ActivityRecord_metricId_fkey";

-- DropForeignKey
ALTER TABLE "ActivityRecord" DROP CONSTRAINT "ActivityRecord_createdById_fkey";

-- DropForeignKey
ALTER TABLE "IngestToken" DROP CONSTRAINT "IngestToken_universityId_fkey";

-- DropForeignKey
ALTER TABLE "IngestToken" DROP CONSTRAINT "IngestToken_activityId_fkey";

-- AlterTable
ALTER TABLE "University" DROP COLUMN "country",
DROP COLUMN "mapImageHeight",
DROP COLUMN "mapImageWidth",
DROP COLUMN "primaryColor",
DROP COLUMN "websiteUrl";

-- AlterTable
ALTER TABLE "User" DROP COLUMN "avatarUrl",
DROP COLUMN "jobTitle",
ALTER COLUMN "role" SET DEFAULT 'ACTION_MANAGER';

-- AlterTable
ALTER TABLE "Category" DROP COLUMN "position";

-- AlterTable
ALTER TABLE "Activity" DROP COLUMN "coverImageUrl",
DROP COLUMN "responsibleId",
ADD COLUMN     "externalUrl" TEXT;

-- DropTable
DROP TABLE "MetricTemplate";

-- DropTable
DROP TABLE "ActivityMetric";

-- DropTable
DROP TABLE "ActivityRecord";

-- DropTable
DROP TABLE "IngestToken";

-- DropEnum
DROP TYPE "MetricValueType";

-- DropEnum
DROP TYPE "MetricAggregation";

-- DropEnum
DROP TYPE "MetricChartType";

-- DropEnum
DROP TYPE "RecordSource";

-- CreateTable
CREATE TABLE "ActivityMovement" (
    "id" UUID NOT NULL,
    "activityId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "quantity" DOUBLE PRECISION NOT NULL,
    "movedAt" TIMESTAMP(3) NOT NULL,
    "createdById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ActivityMovement_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ActivityResponsible_userId_idx" ON "ActivityResponsible"("userId");

-- CreateIndex
CREATE INDEX "ActivityMovement_activityId_movedAt_idx" ON "ActivityMovement"("activityId", "movedAt");

-- AddForeignKey
ALTER TABLE "ActivityResponsible" ADD CONSTRAINT "ActivityResponsible_activityId_fkey" FOREIGN KEY ("activityId") REFERENCES "Activity"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ActivityResponsible" ADD CONSTRAINT "ActivityResponsible_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ActivityMovement" ADD CONSTRAINT "ActivityMovement_activityId_fkey" FOREIGN KEY ("activityId") REFERENCES "Activity"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ActivityMovement" ADD CONSTRAINT "ActivityMovement_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

