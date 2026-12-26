import { Router } from "express";
import { PluginCatalogController } from "../controllers/plugin-catalog.controller.js";
import { PluginController } from "../controllers/plugin.controller.js";

const router = Router();

router.get("/plugins", PluginCatalogController.listStudent);
router.get("/plugins/:id", PluginCatalogController.getStudent);
router.post("/plugins/:id/download/start", PluginCatalogController.startDownload);
router.post("/plugins/:id/download", PluginCatalogController.download);
router.post("/plugin/status", PluginController.getLicense);
router.post("/plugin/download", PluginController.download);

export default router;
