-- Löschprotokoll: merkt sich den Verfasser gelöschter Einträge (für „Rückgängig“), 30 Tage lang
CREATE TABLE IF NOT EXISTS "EntryTombstone" (
    "id" TEXT NOT NULL,
    "authorId" TEXT,
    "deletedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EntryTombstone_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "EntryTombstone_deletedAt_idx" ON "EntryTombstone"("deletedAt");

CREATE OR REPLACE FUNCTION entry_tombstone() RETURNS trigger AS $$
BEGIN
    INSERT INTO "EntryTombstone" ("id", "authorId", "deletedAt")
    VALUES (OLD."id", OLD."authorId", CURRENT_TIMESTAMP)
    ON CONFLICT ("id") DO UPDATE SET "authorId" = EXCLUDED."authorId", "deletedAt" = EXCLUDED."deletedAt";
    RETURN OLD;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION entry_tombstone_prune() RETURNS trigger AS $$
BEGIN
    DELETE FROM "EntryTombstone" WHERE "deletedAt" < CURRENT_TIMESTAMP - INTERVAL '30 days';
    RETURN NULL;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS "Entry_tombstone" ON "Entry";
CREATE TRIGGER "Entry_tombstone" AFTER DELETE ON "Entry" FOR EACH ROW EXECUTE FUNCTION entry_tombstone();

DROP TRIGGER IF EXISTS "Entry_tombstone_prune" ON "Entry";
CREATE TRIGGER "Entry_tombstone_prune" AFTER DELETE ON "Entry" FOR EACH STATEMENT EXECUTE FUNCTION entry_tombstone_prune();
