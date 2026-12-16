-- Urlaub zur Freigabe: Status ('pending' = wartet auf Freigabe, 'approved' = bestätigt) und Nachricht der Teamleitung
ALTER TABLE "Entry" ADD COLUMN IF NOT EXISTS "approval" TEXT;
ALTER TABLE "Entry" ADD COLUMN IF NOT EXISTS "approvalNote" TEXT;
