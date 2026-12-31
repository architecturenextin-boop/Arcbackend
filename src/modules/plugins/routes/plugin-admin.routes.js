import { Router } from "express";
import { PluginCatalogController } from "../controllers/plugin-catalog.controller.js";
import { uploadPluginInstaller } from "../middlewares/plugin-upload.middleware.js";
import { PluginDeviceController } from "../controllers/plugin-device.controller.js";

const router = Router();

router.get("/", PluginCatalogController.listAdmin);
router.get("/title-availability", PluginCatalogController.checkTitle);
router.post("/uploads/start", PluginCatalogController.startUpload);
router.post("/uploads/cancel", PluginCatalogController.cancelUpload);
router.post("/", uploadPluginInstaller, PluginCatalogController.create);
router.get("/:id/devices", PluginDeviceController.list);
router.post("/:id/devices/:licenseId/reset", PluginDeviceController.reset);
router.put("/:id", uploadPluginInstaller, PluginCatalogController.update);
router.patch("/:id/published", PluginCatalogController.setPublished);
router.delete("/:id", PluginCatalogController.remove);

export default router;
