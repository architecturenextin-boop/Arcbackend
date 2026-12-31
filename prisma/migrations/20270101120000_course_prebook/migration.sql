-- PostgreSQL must commit the enum addition before the new value can be used.
ALTER TYPE "CourseStatus" ADD VALUE IF NOT EXISTS 'PREBOOK';
