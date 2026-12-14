-- Export-Audit wird Teil des Audit Logs: bisherige Export-Einträge übernehmen (Aktion „Exportiert“, Bereich „Export“).
-- Die alte Tabelle "ExportLog" bleibt unverändert erhalten.
INSERT INTO "AuditLog" ("id", "ts", "userName", "role", "action", "area", "detail", "title", "object", "before", "after")
SELECT
    'exp_' || e."id",
    e."ts",
    e."userName",
    e."role",
    'Exportiert',
    'Export',
    concat_ws(' · ',
        e."format",
        e."rows"::text || ' Zeilen',
        CASE WHEN e."range" <> '' THEN 'Zeitraum ' || e."range" END,
        CASE WHEN e."size" > 0 THEN round(e."size" / 1024.0)::text || ' KB' END,
        e."status"),
    CASE WHEN e."status" = 'Verweigert' THEN 'Export verweigert: ' || e."report" ELSE e."report" || ' exportiert' END,
    e."report",
    '',
    ''
FROM "ExportLog" e
ON CONFLICT ("id") DO NOTHING;
