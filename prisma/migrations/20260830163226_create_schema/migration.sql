-- CreateEnum
CREATE TYPE "UserRole" AS ENUM ('SUPER_ADMIN', 'UNIVERSITY_ADMIN', 'EDITOR', 'VIEWER');

-- CreateEnum
CREATE TYPE "ActivityKind" AS ENUM ('PROJECT', 'ACTION');

-- CreateEnum
CREATE TYPE "ActivityStatus" AS ENUM ('DRAFT', 'ACTIVE', 'PAUSED', 'COMPLETED');

-- CreateEnum
CREATE TYPE "MetricValueType" AS ENUM ('NUMBER', 'INTEGER', 'BOOLEAN', 'TEXT');

-- CreateEnum
CREATE TYPE "MetricAggregation" AS ENUM ('SUM', 'AVG', 'MIN', 'MAX', 'LAST', 'COUNT');

-- CreateEnum
CREATE TYPE "MetricChartType" AS ENUM ('LINE', 'BAR', 'AREA');

-- CreateEnum
CREATE TYPE "RecordSource" AS ENUM ('MANUAL', 'DEVICE', 'IMPORT');

-- CreateTable
CREATE TABLE "University" (
    "id" UUID NOT NULL,
    "slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "acronym" TEXT,
    "city" TEXT,
    "state" TEXT,
    "country" TEXT NOT NULL DEFAULT 'Brasil',
    "timezone" TEXT NOT NULL DEFAULT 'America/Sao_Paulo',
    "websiteUrl" TEXT,
    "contactEmail" TEXT,
    "logoUrl" TEXT,
    "primaryColor" TEXT NOT NULL DEFAULT '#0f766e',
    "mapImageUrl" TEXT,
    "mapImageWidth" INTEGER,
    "mapImageHeight" INTEGER,
    "mapDescription" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "University_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "User" (
    "id" UUID NOT NULL,
    "universityId" UUID,
    "slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "role" "UserRole" NOT NULL DEFAULT 'VIEWER',
    "jobTitle" TEXT,
    "avatarUrl" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "lastLoginAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Category" (
    "id" UUID NOT NULL,
    "universityId" UUID,
    "slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "colorHex" TEXT NOT NULL DEFAULT '#0f766e',
    "iconUrl" TEXT,
    "sdgNumber" INTEGER,
    "isSystem" BOOLEAN NOT NULL DEFAULT false,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "position" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Category_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Activity" (
    "id" UUID NOT NULL,
    "universityId" UUID NOT NULL,
    "slug" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "summary" TEXT,
    "description" TEXT,
    "kind" "ActivityKind" NOT NULL DEFAULT 'PROJECT',
    "status" "ActivityStatus" NOT NULL DEFAULT 'ACTIVE',
    "coverImageUrl" TEXT,
    "locationLabel" TEXT,
    "mapX" DOUBLE PRECISION,
    "mapY" DOUBLE PRECISION,
    "startDate" TIMESTAMP(3),
    "endDate" TIMESTAMP(3),
    "isPublic" BOOLEAN NOT NULL DEFAULT true,
    "responsibleId" UUID,
    "createdById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Activity_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ActivityCategory" (
    "activityId" UUID NOT NULL,
    "categoryId" UUID NOT NULL,

    CONSTRAINT "ActivityCategory_pkey" PRIMARY KEY ("activityId","categoryId")
);

-- CreateTable
CREATE TABLE "MetricTemplate" (
    "id" UUID NOT NULL,
    "universityId" UUID NOT NULL,
    "slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "unit" TEXT,
    "valueType" "MetricValueType" NOT NULL DEFAULT 'NUMBER',
    "aggregation" "MetricAggregation" NOT NULL DEFAULT 'SUM',
    "chartType" "MetricChartType" NOT NULL DEFAULT 'LINE',
    "colorHex" TEXT NOT NULL DEFAULT '#0f766e',
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MetricTemplate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ActivityMetric" (
    "id" UUID NOT NULL,
    "activityId" UUID NOT NULL,
    "templateId" UUID,
    "key" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "description" TEXT,
    "unit" TEXT,
    "valueType" "MetricValueType" NOT NULL DEFAULT 'NUMBER',
    "aggregation" "MetricAggregation" NOT NULL DEFAULT 'SUM',
    "chartType" "MetricChartType" NOT NULL DEFAULT 'LINE',
    "colorHex" TEXT NOT NULL DEFAULT '#0f766e',
    "targetValue" DOUBLE PRECISION,
    "isRequired" BOOLEAN NOT NULL DEFAULT false,
    "position" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ActivityMetric_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ActivityRecord" (
    "id" UUID NOT NULL,
    "activityId" UUID NOT NULL,
    "metricId" UUID NOT NULL,
    "numericValue" DOUBLE PRECISION,
    "textValue" TEXT,
    "boolValue" BOOLEAN,
    "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "source" "RecordSource" NOT NULL DEFAULT 'MANUAL',
    "note" TEXT,
    "metadata" JSONB,
    "createdById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ActivityRecord_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "IngestToken" (
    "id" UUID NOT NULL,
    "universityId" UUID NOT NULL,
    "activityId" UUID,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "prefix" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "lastUsedAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "IngestToken_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "University_slug_key" ON "University"("slug");

-- CreateIndex
CREATE INDEX "University_slug_idx" ON "University"("slug");

-- CreateIndex
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");

-- CreateIndex
CREATE INDEX "User_universityId_idx" ON "User"("universityId");

-- CreateIndex
CREATE UNIQUE INDEX "User_universityId_slug_key" ON "User"("universityId", "slug");

-- CreateIndex
CREATE INDEX "Category_universityId_idx" ON "Category"("universityId");

-- CreateIndex
CREATE INDEX "Category_sdgNumber_idx" ON "Category"("sdgNumber");

-- CreateIndex
CREATE UNIQUE INDEX "Category_universityId_slug_key" ON "Category"("universityId", "slug");

-- CreateIndex
CREATE INDEX "Activity_universityId_status_idx" ON "Activity"("universityId", "status");

-- CreateIndex
CREATE INDEX "Activity_universityId_kind_idx" ON "Activity"("universityId", "kind");

-- CreateIndex
CREATE UNIQUE INDEX "Activity_universityId_slug_key" ON "Activity"("universityId", "slug");

-- CreateIndex
CREATE INDEX "ActivityCategory_categoryId_idx" ON "ActivityCategory"("categoryId");

-- CreateIndex
CREATE INDEX "MetricTemplate_universityId_idx" ON "MetricTemplate"("universityId");

-- CreateIndex
CREATE UNIQUE INDEX "MetricTemplate_universityId_slug_key" ON "MetricTemplate"("universityId", "slug");

-- CreateIndex
CREATE INDEX "ActivityMetric_activityId_idx" ON "ActivityMetric"("activityId");

-- CreateIndex
CREATE UNIQUE INDEX "ActivityMetric_activityId_key_key" ON "ActivityMetric"("activityId", "key");

-- CreateIndex
CREATE INDEX "ActivityRecord_activityId_recordedAt_idx" ON "ActivityRecord"("activityId", "recordedAt");

-- CreateIndex
CREATE INDEX "ActivityRecord_metricId_recordedAt_idx" ON "ActivityRecord"("metricId", "recordedAt");

-- CreateIndex
CREATE INDEX "IngestToken_prefix_idx" ON "IngestToken"("prefix");

-- CreateIndex
CREATE UNIQUE INDEX "IngestToken_universityId_slug_key" ON "IngestToken"("universityId", "slug");

-- AddForeignKey
ALTER TABLE "User" ADD CONSTRAINT "User_universityId_fkey" FOREIGN KEY ("universityId") REFERENCES "University"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Category" ADD CONSTRAINT "Category_universityId_fkey" FOREIGN KEY ("universityId") REFERENCES "University"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Activity" ADD CONSTRAINT "Activity_universityId_fkey" FOREIGN KEY ("universityId") REFERENCES "University"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Activity" ADD CONSTRAINT "Activity_responsibleId_fkey" FOREIGN KEY ("responsibleId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Activity" ADD CONSTRAINT "Activity_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ActivityCategory" ADD CONSTRAINT "ActivityCategory_activityId_fkey" FOREIGN KEY ("activityId") REFERENCES "Activity"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ActivityCategory" ADD CONSTRAINT "ActivityCategory_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "Category"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MetricTemplate" ADD CONSTRAINT "MetricTemplate_universityId_fkey" FOREIGN KEY ("universityId") REFERENCES "University"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ActivityMetric" ADD CONSTRAINT "ActivityMetric_activityId_fkey" FOREIGN KEY ("activityId") REFERENCES "Activity"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ActivityMetric" ADD CONSTRAINT "ActivityMetric_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "MetricTemplate"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ActivityRecord" ADD CONSTRAINT "ActivityRecord_activityId_fkey" FOREIGN KEY ("activityId") REFERENCES "Activity"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ActivityRecord" ADD CONSTRAINT "ActivityRecord_metricId_fkey" FOREIGN KEY ("metricId") REFERENCES "ActivityMetric"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ActivityRecord" ADD CONSTRAINT "ActivityRecord_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "IngestToken" ADD CONSTRAINT "IngestToken_universityId_fkey" FOREIGN KEY ("universityId") REFERENCES "University"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "IngestToken" ADD CONSTRAINT "IngestToken_activityId_fkey" FOREIGN KEY ("activityId") REFERENCES "Activity"("id") ON DELETE CASCADE ON UPDATE CASCADE;
