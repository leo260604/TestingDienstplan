-- Dienstzeiten: an welchen Wochentagen ein Dienst eingetragen werden kann (0 = Mo … 6 = So)
ALTER TABLE "ShiftType" ADD COLUMN IF NOT EXISTS "days" TEXT NOT NULL DEFAULT '0,1,2,3,4,5,6';
