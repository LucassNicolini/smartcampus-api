BEGIN;

ALTER TYPE "ActivityKind" RENAME TO "ActivityType";
ALTER TABLE "Activity" RENAME COLUMN "kind" TO "type";
ALTER INDEX "Activity_universityId_kind_idx" RENAME TO "Activity_universityId_type_idx";

COMMIT;
