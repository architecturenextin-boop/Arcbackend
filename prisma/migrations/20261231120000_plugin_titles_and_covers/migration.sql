BEGIN;
SET LOCAL lock_timeout = '5s';
LOCK TABLE plugins IN SHARE ROW EXCLUSIVE MODE;
ALTER TABLE plugins ADD COLUMN title_key TEXT, ADD COLUMN cover_image TEXT;

-- Use the same title the catalog showed before plugins had independent names.
UPDATE plugins p SET name = btrim(regexp_replace(
  COALESCE((SELECT title FROM courses WHERE id = p.course_id), p.name),
  '[[:space:]]+', ' ', 'g'));
UPDATE plugins SET title_key = lower(name);

DO $$
DECLARE conflicts text;
BEGIN
  SELECT string_agg(format('%s [%s]', title_key, ids), ', ') INTO conflicts
  FROM (
    SELECT title_key, string_agg(id::text, ', ') AS ids
    FROM plugins GROUP BY title_key HAVING count(*) > 1 OR title_key = ''
  ) AS invalid_titles;
  IF conflicts IS NOT NULL THEN
    RAISE EXCEPTION 'Review blank or duplicate plugin titles before migration: %', conflicts;
  END IF;
END $$;

ALTER TABLE plugins ALTER COLUMN title_key SET NOT NULL;
CREATE UNIQUE INDEX plugins_title_key_key ON plugins(title_key);
COMMIT;
