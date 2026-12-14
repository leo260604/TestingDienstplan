-- Bürotag-Sperre: Anfragen zur Bestätigung durch Teamleiter/Stellvertretung
CREATE TABLE IF NOT EXISTS "WorkplaceRequest" (
    "id" TEXT NOT NULL,
    "status" "SwapStatus" NOT NULL DEFAULT 'OFFEN',
    "employeeId" TEXT NOT NULL,
    "dates" JSONB NOT NULL,
    "target" TEXT NOT NULL,
    "reason" TEXT NOT NULL DEFAULT '',
    "approverIds" JSONB NOT NULL DEFAULT '[]',
    "decidedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decidedAt" TIMESTAMP(3),

    CONSTRAINT "WorkplaceRequest_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "WorkplaceRequest_status_idx" ON "WorkplaceRequest"("status");
CREATE INDEX IF NOT EXISTS "WorkplaceRequest_employeeId_idx" ON "WorkplaceRequest"("employeeId");

DO $$ BEGIN
    ALTER TABLE "WorkplaceRequest" ADD CONSTRAINT "WorkplaceRequest_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

ALTER TABLE "Notification" ADD COLUMN IF NOT EXISTS "requestId" TEXT;
