-- Wunsch-frei / Verfügbarkeit
CREATE TABLE "Unavailability" (
    "id" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Unavailability_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "Unavailability_employeeId_date_key" ON "Unavailability"("employeeId", "date");
CREATE INDEX "Unavailability_date_idx" ON "Unavailability"("date");
ALTER TABLE "Unavailability" ADD CONSTRAINT "Unavailability_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Automatische Sicherungen (gzip-komprimiertes JSON)
CREATE TABLE "Backup" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'auto',
    "size" INTEGER NOT NULL DEFAULT 0,
    "summary" JSONB,
    "data" BYTEA NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Backup_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "Backup_createdAt_idx" ON "Backup"("createdAt");
