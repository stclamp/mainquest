-- A game first seen with hours it got since the sync before had zero hours at that sync. Without
-- that zero its first evening of play had nothing to be measured from and was lost.
INSERT OR IGNORE INTO `playtime_snapshot` ("connection_id", "external_id", "date", "minutes", "taken_at", "last_played_at")
SELECT f."connection_id", f."external_id",
	(SELECT d."date" FROM `playtime_snapshot` d
		WHERE d."connection_id" = f."connection_id" AND d."taken_at" = f."previous_at" LIMIT 1),
	0, f."previous_at", NULL
FROM (
	SELECT s."connection_id", s."external_id", s."minutes", s."last_played_at",
		(SELECT max(p."taken_at") FROM `playtime_snapshot` p
			WHERE p."connection_id" = s."connection_id" AND p."taken_at" < s."taken_at") AS "previous_at"
	FROM `playtime_snapshot` s
	WHERE s."taken_at" = (SELECT min(o."taken_at") FROM `playtime_snapshot` o
		WHERE o."connection_id" = s."connection_id" AND o."external_id" = s."external_id")
) f
WHERE f."previous_at" IS NOT NULL AND f."minutes" > 0 AND f."last_played_at" > f."previous_at";
