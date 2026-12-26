import multer from "multer";
import os from "node:os";
import path from "node:path";

const extensions = new Set([".exe", ".msi", ".zip", ".rbz", ".rhp", ".dmg", ".pkg", ".apk"]);
export const uploadPluginInstaller = multer({
  dest: os.tmpdir(),
  limits: { fileSize: 1024 ** 3 },
  fileFilter: (req, file, callback) => extensions.has(path.extname(file.originalname).toLowerCase())
    ? callback(null, true)
    : callback(Object.assign(new Error("Invalid file extension"), { statusCode: 400 })),
}).single("installer");
