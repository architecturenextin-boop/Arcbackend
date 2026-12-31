UPDATE courses AS c
SET status = 'PREBOOK', updated_at = CURRENT_TIMESTAMP
WHERE c.status = 'PUBLISHED' AND c.published
  AND NOT EXISTS (
    SELECT 1 FROM course_modules m
    JOIN course_lessons l ON l.module_id = m.id
    WHERE m.course_id = c.id
  );
