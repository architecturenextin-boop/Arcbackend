BEGIN;
SET LOCAL lock_timeout = '5s';

-- CreateTable
CREATE TABLE "plugin_licenses" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "activation_key_hash" TEXT NOT NULL,
    "activation_key_encrypted" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "installed_at" TIMESTAMP(3),
    "device_name" TEXT,
    "operating_system" TEXT,
    "device_id" TEXT,
    "device_public_key" TEXT,

    CONSTRAINT "plugin_licenses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "plugins" (
    "id" UUID NOT NULL,
    "course_id" UUID,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "version" TEXT NOT NULL,
    "platform" TEXT NOT NULL,
    "icon_name" TEXT NOT NULL DEFAULT 'plug',
    "installation_steps" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "installer_file_name" TEXT NOT NULL,
    "installer_size" INTEGER NOT NULL,
    "installer_storage" TEXT NOT NULL,
    "installer_key" TEXT NOT NULL,
    "installer_bucket" TEXT,
    "published" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "plugins_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "plugin_catalog_licenses" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "plugin_id" UUID NOT NULL,
    "activation_key_hash" TEXT NOT NULL,
    "activation_key_encrypted" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "device_id_hash" TEXT,
    "device_name" TEXT,
    "operating_system" TEXT,
    "activated_at" TIMESTAMP(3),

    CONSTRAINT "plugin_catalog_licenses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "plugin_activation_challenges" (
    "id" UUID NOT NULL,
    "license_id" UUID NOT NULL,
    "otp_hash" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "device_id_hash" TEXT NOT NULL,
    "device_name" TEXT NOT NULL,
    "operating_system" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "consumed_at" TIMESTAMP(3),

    CONSTRAINT "plugin_activation_challenges_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "plugin_activation_rate_limits" (
    "user_id" UUID NOT NULL,
    "window_started_at" TIMESTAMP(3) NOT NULL,
    "attempts" INTEGER NOT NULL,

    CONSTRAINT "plugin_activation_rate_limits_pkey" PRIMARY KEY ("user_id")
);

-- CreateTable
CREATE TABLE "plugin_events" (
    "id" UUID NOT NULL,
    "type" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "available_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lease_until" TIMESTAMP(3),
    "claim_token" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completed_at" TIMESTAMP(3),
    "last_error" TEXT,

    CONSTRAINT "plugin_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "plugin_licenses_user_id_key" ON "plugin_licenses"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "plugin_licenses_activation_key_hash_key" ON "plugin_licenses"("activation_key_hash");

-- CreateIndex
CREATE UNIQUE INDEX "plugins_installer_key_key" ON "plugins"("installer_key");

-- CreateIndex
CREATE INDEX "plugins_published_idx" ON "plugins"("published");

-- CreateIndex
CREATE INDEX "plugins_course_id_idx" ON "plugins"("course_id");

-- CreateIndex
CREATE UNIQUE INDEX "plugin_catalog_licenses_activation_key_hash_key" ON "plugin_catalog_licenses"("activation_key_hash");

-- CreateIndex
CREATE INDEX "plugin_catalog_licenses_plugin_id_idx" ON "plugin_catalog_licenses"("plugin_id");

-- CreateIndex
CREATE UNIQUE INDEX "plugin_catalog_licenses_user_id_plugin_id_key" ON "plugin_catalog_licenses"("user_id", "plugin_id");

-- CreateIndex
CREATE UNIQUE INDEX "plugin_activation_challenges_license_id_key" ON "plugin_activation_challenges"("license_id");

-- CreateIndex
CREATE INDEX "plugin_events_status_available_at_idx" ON "plugin_events"("status", "available_at");

-- CreateIndex
CREATE INDEX "plugin_events_status_lease_until_idx" ON "plugin_events"("status", "lease_until");

-- AddForeignKey
ALTER TABLE "plugin_licenses" ADD CONSTRAINT "plugin_licenses_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "plugins" ADD CONSTRAINT "plugins_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "courses"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "plugin_catalog_licenses" ADD CONSTRAINT "plugin_catalog_licenses_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "plugin_catalog_licenses" ADD CONSTRAINT "plugin_catalog_licenses_plugin_id_fkey" FOREIGN KEY ("plugin_id") REFERENCES "plugins"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "plugin_activation_challenges" ADD CONSTRAINT "plugin_activation_challenges_license_id_fkey" FOREIGN KEY ("license_id") REFERENCES "plugin_catalog_licenses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "plugin_activation_rate_limits" ADD CONSTRAINT "plugin_activation_rate_limits_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

COMMIT;
