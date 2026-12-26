import dotenv from "dotenv";
dotenv.config();

const nodeEnv = process.env.NODE_ENV || "development";
const databaseUrl = 
  process.env.DATABASE_URL || 
  process.env.PRISMA_DATABASE_URL || 
  process.env.POSTGRES_PRISMA_URL || 
  process.env.POSTGRES_URL || 
  "";

// Ensure process.env.DATABASE_URL is populated for Prisma Client
if (!process.env.DATABASE_URL && databaseUrl) {
  process.env.DATABASE_URL = databaseUrl;
}

const jwtSecret = 
  process.env.JWT_SECRET || 
  "skillspring-super-secure-jwt-secret-key-2026-production-ready";

export const config = {
  port: parseInt(process.env.PORT || "5000", 10),
  nodeEnv,
  databaseUrl: process.env.DATABASE_URL || "",
  jwtSecret,
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || "7d",
  streamSigningSecret: process.env.STREAM_SIGNING_SECRET || jwtSecret,
  streamWorkerUrl: (process.env.STREAM_WORKER_URL || "").replace(/\/$/, ""),
  frontendUrl: process.env.FRONTEND_URL || "http://localhost:5173",
  appUrl: process.env.APP_URL || "",
  googleClientId: process.env.GOOGLE_CLIENT_ID || "",
  googleClientSecret: process.env.GOOGLE_CLIENT_SECRET || "",
  razorpayKeyId: process.env.RAZORPAY_KEY_ID || "",
  razorpayKeySecret: process.env.RAZORPAY_KEY_SECRET || "",
  razorpayWebhookSecret: process.env.RAZORPAY_WEBHOOK_SECRET || "",
  smtpHost: process.env.SMTP_HOST || "smtp.gmail.com",
  smtpPort: process.env.SMTP_PORT || "587",
  smtpUser: process.env.SMTP_USER || "",
  smtpPass: process.env.SMTP_PASS || "",
  smtpFrom: process.env.SMTP_FROM || "",
  pluginInstallerObjectKey: process.env.PLUGIN_INSTALLER_OBJECT_KEY || "",
  pluginLicenseSecret: process.env.PLUGIN_LICENSE_SECRET || "",
  pluginR2BucketName: process.env.PLUGIN_R2_BUCKET_NAME || "",
  r2: {
    accountId: process.env.R2_ACCOUNT_ID || "",
    accessKeyId: process.env.R2_ACCESS_KEY_ID || "",
    secretAccessKey: process.env.R2_SECRET_ACCESS_KEY || "",
    bucketName: process.env.R2_BUCKET_NAME || "",
    publicUrl: process.env.R2_PUBLIC_URL || process.env.R2_CUSTOM_DOMAIN || "https://pub-546c2bd8770e4787bf1c680e83ad86d9.r2.dev",
    endpoint: process.env.R2_ENDPOINT || (process.env.R2_ACCOUNT_ID ? `https://${process.env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com` : ""),
  },
};
