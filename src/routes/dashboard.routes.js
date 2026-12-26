import { Router } from "express";
import { DashboardController } from "../controllers/dashboard.controller.js";
import { pluginStudentRoutes } from "../modules/plugins/index.js";
import { requireAuth } from "../middlewares/auth.middleware.js";

const router = Router();

router.use(requireAuth);

router.get("/courses", DashboardController.getMyCourses);
router.get("/purchases", DashboardController.getMyPurchases);
router.use(pluginStudentRoutes);

export default router;
