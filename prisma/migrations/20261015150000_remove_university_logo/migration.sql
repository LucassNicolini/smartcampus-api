-- Remove the unused university logo field. Branding uses the bundled Unoesc assets.
ALTER TABLE "University" DROP COLUMN "logoUrl";
