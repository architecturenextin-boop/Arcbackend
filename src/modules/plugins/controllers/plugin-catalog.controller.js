import { z } from "zod";
import { prisma } from "../../../config/db.js";
import { assertInstallerAvailable, discardInstaller, discardUpload, sendInstaller, storeInstaller } from "../services/plugin-storage.service.js";
import { getPluginLicenseDetails, issuePluginActivationKey } from "../services/plugin-license.service.js";
import { errorResponse, successResponse } from "../../../utils/response.js";
import { enqueuePluginEvent, PluginEventType } from "../events/plugin-events.js";
import { studentPluginWhere } from "../services/plugin-access.service.js";
import { cancelUpload, completeUpload, startUpload } from "../services/plugin-multipart.service.js";

const publishedSchema = z.preprocess(
  (value) => value === "true" ? true : value === "false" ? false : value,
  z.boolean()
);
const titleSchema = z.string().transform(value => value.trim().replace(/\s+/g, " "))
  .pipe(z.string().min(1, "Enter a plugin title.").max(200));
const pluginSchema = z.object({
  name: titleSchema,
  cover_image: z.string().max(2048).url().regex(/^https?:\/\//i).nullable().optional(),
  course_id: z.string().uuid(),
  description: z.string().trim().min(1).max(4000),
  version: z.string().trim().min(1).max(32),
  platform: z.string().trim().min(1).max(100),
  icon_name: z.enum(["plug", "drafting", "model"]),
  installation_steps: z.preprocess((value) => {
    if (typeof value !== "string") return value;
    try { return JSON.parse(value); } catch { return value; }
  }, z.array(z.string().trim().min(1).max(500)).min(1).max(20)),
  published: publishedSchema,
});
const idSchema = z.string().uuid();

// Only catalog metadata is exposed to clients; storage locations remain on the server.
const publicFields = {
  id: true,
  course_id: true,
  course: { select: { title: true } },
  name: true,
  cover_image: true,
  description: true,
  version: true,
  platform: true,
  icon_name: true,
  installation_steps: true,
  installer_file_name: true,
  installer_size: true,
  published: true,
  created_at: true,
  updated_at: true,
};

function pluginDetails({ course, ...plugin }) {
  return { ...plugin, course_title: course?.title ?? null };
}

async function titleAvailable(name, excludeId) {
  const plugin = await prisma.plugin.findUnique({
    where: { title_key: name.toLowerCase() }, select: { id: true },
  });
  return !plugin || plugin.id === excludeId;
}

function titleTaken(res) {
  return errorResponse(res, "This plugin title already exists. Choose another title.", 409, { code: "TITLE_TAKEN" });
}

function handleSaveError(error, res, next) {
  if (error.code === "P2002" && String(error.meta?.target).includes("title_key")) {
    return titleTaken(res);
  }
  return next(error);
}

export class PluginCatalogController {
  static async checkTitle(req, res, next) {
    try {
      res.set("Cache-Control", "no-store");
      const name = titleSchema.parse(req.query.title);
      const excludeId = idSchema.optional().parse(req.query.exclude_id);
      return successResponse(res, { available: await titleAvailable(name, excludeId) });
    } catch (error) { next(error); }
  }

  static async startUpload(req, res, next) {
    try {
      const courseId = idSchema.parse(req.body.course_id);
      const name = titleSchema.parse(req.body.name);
      const excludeId = idSchema.optional().parse(req.body.exclude_id);
      if (!await titleAvailable(name, excludeId)) {
        return titleTaken(res);
      }
      const course = await prisma.course.findUnique({ where: { id: courseId }, select: { id: true } });
      if (!course) return errorResponse(res, "Course not found.", 400);
      return successResponse(res, await startUpload(req.body, req.user.id));
    } catch (error) { next(error); }
  }

  static async cancelUpload(req, res, next) {
    try {
      await cancelUpload(req.body.upload_token, req.user.id);
      return successResponse(res, {});
    } catch (error) { next(error); }
  }

  static async listAdmin(req, res, next) {
    try {
      const plugins = await prisma.plugin.findMany({ select: publicFields, orderBy: { created_at: "desc" } });
      return successResponse(res, plugins.map(pluginDetails));
    } catch (error) { next(error); }
  }

  static async listStudent(req, res, next) {
    try {
      res.set("Cache-Control", "no-store");
      const plugins = await prisma.plugin.findMany({ where: studentPluginWhere(req.user.id), select: publicFields, orderBy: { created_at: "desc" } });
      return successResponse(res, plugins.map(pluginDetails));
    } catch (error) { next(error); }
  }

  static async getStudent(req, res, next) {
    try {
      res.set("Cache-Control", "no-store");
      const id = idSchema.parse(req.params.id);
      const plugin = await prisma.plugin.findFirst({ where: { id, ...studentPluginWhere(req.user.id) }, select: publicFields });
      if (!plugin) return errorResponse(res, "Plugin not available.", 404);
      const license = await getPluginLicenseDetails(req.user.id, id);
      return successResponse(res, { ...pluginDetails(plugin), ...license });
    } catch (error) { next(error); }
  }

  static async create(req, res, next) {
    let installer;
    try {
      const data = pluginSchema.parse(req.body);
      const course = await prisma.course.findUnique({ where: { id: data.course_id }, select: { id: true } });
      if (!course) return errorResponse(res, "Course not found.", 400);
      if (!await titleAvailable(data.name)) return titleTaken(res);
      installer = req.body.upload_token
        ? await completeUpload(req.body.upload_token, req.user.id, data.course_id)
        : await storeInstaller(req.file);
      const plugin = await prisma.$transaction(async (tx) => {
        const created = await tx.plugin.create({ data: { ...data, title_key: data.name.toLowerCase(), ...installer }, select: publicFields });
        await enqueuePluginEvent(tx, PluginEventType.CREATED, { plugin_id: created.id, user_id: req.user.id });
        return created;
      });
      installer = null; // The database now owns the stored installer.
      return successResponse(res, pluginDetails(plugin), "Plugin added successfully.", 201);
    } catch (error) {
      await discardInstaller(installer);
      return handleSaveError(error, res, next);
    } finally {
      await discardUpload(req.file);
    }
  }

  static async update(req, res, next) {
    let installer;
    try {
      const id = idSchema.parse(req.params.id);
      const data = pluginSchema.parse(req.body);
      const existing = await prisma.plugin.findUnique({ where: { id } });
      if (!existing) return errorResponse(res, "Plugin not found.", 404);
      const course = await prisma.course.findUnique({ where: { id: data.course_id }, select: { id: true } });
      if (!course) return errorResponse(res, "Course not found.", 400);
      if (!await titleAvailable(data.name, id)) return titleTaken(res);
      if (req.body.upload_token) installer = await completeUpload(req.body.upload_token, req.user.id, data.course_id);
      else if (req.file) installer = await storeInstaller(req.file);
      const result = await prisma.plugin.updateMany({
        where: { id, updated_at: existing.updated_at },
        data: { ...data, title_key: data.name.toLowerCase(), ...installer },
      });
      if (!result.count) {
        await discardInstaller(installer);
        installer = null;
        return errorResponse(res, "Plugin changed while saving. Refresh and try again.", 409);
      }
      if (installer) {
        installer = null;
        await discardInstaller(existing);
      }
      const plugin = await prisma.plugin.findUnique({ where: { id }, select: publicFields });
      return successResponse(res, pluginDetails(plugin), "Plugin updated successfully.");
    } catch (error) {
      await discardInstaller(installer);
      return handleSaveError(error, res, next);
    } finally {
      await discardUpload(req.file);
    }
  }

  static async setPublished(req, res, next) {
    try {
      const id = idSchema.parse(req.params.id);
      const { published } = z.object({ published: z.boolean() }).parse(req.body);
      const result = await prisma.plugin.updateMany({ where: { id, ...(published ? { course_id: { not: null } } : {}) }, data: { published } });
      if (!result.count) {
        if (await prisma.plugin.findUnique({ where: { id } })) return errorResponse(res, "Assign a course before publishing the plugin.", 400);
        return errorResponse(res, "Plugin not found.", 404);
      }
      const plugin = await prisma.plugin.findUnique({ where: { id }, select: publicFields });
      return successResponse(res, pluginDetails(plugin));
    } catch (error) { next(error); }
  }

  static async remove(req, res, next) {
    try {
      const id = idSchema.parse(req.params.id);
      const plugin = await prisma.plugin.delete({ where: { id } });
      await discardInstaller(plugin);
      return successResponse(res, {}, "Plugin deleted successfully.");
    } catch (error) {
      if (error.code === "P2025") return errorResponse(res, "Plugin not found.", 404);
      next(error);
    }
  }

  static async startDownload(req, res, next) {
    try {
      res.set("Cache-Control", "no-store");
      const id = idSchema.parse(req.params.id);
      const plugin = await prisma.plugin.findFirst({ where: { id, ...studentPluginWhere(req.user.id) } });
      if (!plugin) return errorResponse(res, "Plugin not available.", 404);
      await assertInstallerAvailable(plugin);
      const activationKey = await issuePluginActivationKey(req.user.id, id);
      return successResponse(res, { activation_key: activationKey });
    } catch (error) { next(error); }
  }

  static async download(req, res, next) {
    try {
      res.set("Cache-Control", "no-store");
      const id = idSchema.parse(req.params.id);
      const plugin = await prisma.plugin.findFirst({ where: { id, ...studentPluginWhere(req.user.id) } });
      if (!plugin) return errorResponse(res, "Plugin not available.", 404);
      await assertInstallerAvailable(plugin);
      await issuePluginActivationKey(req.user.id, id);
      await enqueuePluginEvent(prisma, PluginEventType.DOWNLOADED, {
        plugin_id: id, user_id: req.user.id, delivery: "AUTHORIZED",
      });
      return await sendInstaller(plugin, res, next);
    } catch (error) { next(error); }
  }
}
