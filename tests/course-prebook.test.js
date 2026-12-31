import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { randomUUID } from "node:crypto";

// Keep the tests independent of the configured database and storage.
const dbUrl = new URL("../src/config/db.js", import.meta.url).href;
const hooks = registerHooks({
  load(url, context, next) {
    if (url !== dbUrl) return next(url, context);
    return { shortCircuit: true, format: "module", source: "export const prisma = {};" };
  },
});
const { prisma } = await import(dbUrl);
const { CourseService } = await import("../src/services/course.service.js");
const { MediaController } = await import("../src/controllers/media.controller.js");
hooks.deregister();

const student = { role: "STUDENT", id: randomUUID() };
const lesson = { id: randomUUID(), title: "Private lesson", is_free: true, pdf_url: "private.pdf" };
const module = { id: randomUUID(), title: "Module outline", lessons: [lesson] };
const course = { id: randomUUID(), status: "PREBOOK", total_lessons: 1, modules: [module] };
prisma.enrollment = { findUnique: async () => ({ status: "ACTIVE" }) };
prisma.lessonProgress = { findMany: async () => [] };

test("Pre Book exposes module titles only, even for enrolled students and free lessons", async () => {
  prisma.course = { findFirst: async () => course };
  const detail = await CourseService.getCourseBySlugOrId(course.id);
  const learning = await CourseService.getCourseLearningContent(course.id, student);
  assert.equal(learning.isEnrolled, true);
  assert.deepEqual(learning.progress, []);
  for (const item of [detail, learning.course]) {
    assert.equal(item.modules[0].title, module.title);
    assert.equal(item.total_lessons, 0);
    assert.deepEqual(item.modules[0].lessons, []);
    assert.ok(!JSON.stringify(item).includes(lesson.id));
    assert.ok(!JSON.stringify(item).includes(lesson.pdf_url));
  }
  const admin = await CourseService.getCourseLearningContent(course.id, { ...student, role: "ADMIN" });
  assert.equal(admin.course.modules[0].lessons[0].id, lesson.id);
  prisma.course = { findFirst: async () => ({ ...course, status: "PUBLISHED" }) };
  const released = await CourseService.getCourseLearningContent(course.id, student);
  assert.equal(released.course.modules[0].lessons[0].id, lesson.id);
});

test("Pre Book with no modules returns an empty outline, independent of cached counts", async () => {
  prisma.course = { findFirst: async () => ({ ...course, modules: [] }) };
  const detail = await CourseService.getCourseBySlugOrId(course.id);
  assert.deepEqual(detail.modules, []);
  assert.equal(detail.status, "PREBOOK");
  prisma.course = { findFirst: async () => ({ ...course, status: "PUBLISHED", modules: [] }) };
  assert.equal((await CourseService.getCourseBySlugOrId(course.id)).status, "PUBLISHED");
});

test("direct free lesson streams and progress updates stay locked during prebooking", async () => {
  prisma.courseLesson = { findUnique: async () => ({ ...lesson, module: { course, course_id: course.id } }) };
  const res = {
    status(code) { this.code = code; return this; },
    json(body) { this.body = body; },
  };
  await MediaController.streamHls({ params: { lessonId: lesson.id }, user: student }, res, error => { throw error; });
  assert.equal(res.code, 403);
  await assert.rejects(CourseService.saveLessonProgress(student.id, course.id, lesson.id), { statusCode: 403 });
});
