import multer from "multer";
import os from "node:os";
import path from "node:path";

export const installerExtensions = new Set([".exe", ".msi", ".zip", ".rbz", ".rhp", ".dmg", ".pkg", ".apk"]);
export const maxInstallerSize = 1024 ** 3;
export const uploadPluginInstaller = multer({
  dest: os.tmpdir(),
  limits: { fileSize: maxInstallerSize },
  fileFilter: (req, file, callback) => installerExtensions.has(path.extname(file.originalname).toLowerCase())
    ? callback(null, true)
    : callback(Object.assign(new Error("Invalid file extension"), { statusCode: 400 })),
}).single("installer");
