import { errorResponse, successResponse } from "../../../utils/response.js";

// The legacy singleton installer has no course association.
export class PluginController {
  static getLicense(req, res) {
    res.set("Cache-Control", "no-store");
    return successResponse(res, { download_available: false, license: null });
  }

  static download(req, res) {
    res.set("Cache-Control", "no-store");
    return errorResponse(res, "Choose a plugin from your purchased courses.", 404);
  }
}
