# ArchitectureNext Backend (Arcbackend)

Backend API service for ArchitectureNext e-learning platform built with Node.js, Express, PostgreSQL, and Prisma ORM.

## Features
- **Authentication**: JWT & OTP-based verification, password resets, role-based access control (Admin & Student).
- **Course & Module Management**: Courses, modules, lessons, video streaming & downloadable materials.
- **Payments**: Razorpay integration with payment verification and automatic course enrollment.
- **Media & Uploads**: Secure handling and streaming of educational videos and resources.
- **Database**: PostgreSQL with Prisma ORM.

## Getting Started

### Plugin catalog

Admins can upload and replace installers up to 1 GB (1,073,741,824 bytes). The dashboard uploads 10 MiB parts directly to R2 using signed PUT requests. The backend checks the parts and final object size before saving the catalog entry. The admin can cancel during transfer. R2's incomplete multipart lifecycle rule cleans up abandoned uploads.

New installers use `plugins/v1/` in `R2_BUCKET_NAME`. The backend derives a per-file Cloudflare R2 SSE-C key from `PLUGIN_LICENSE_SECRET` (at least 32 random characters). Keep this secret backed up. Changing it requires re-uploading encrypted installers. The backend streams files after checking course access. Existing installers use the bucket and key recorded in the database, so retain access to any previous bucket.

In Cloudflare R2 → bucket → Settings → CORS, preserve existing media rules. If existing rules already allow PUT and all headers from the dashboard origin, they cover installer uploads. Otherwise append this rule using the actual dashboard origin.

```json
{
  "AllowedOrigins": ["https://www.architecturenext.in"],
  "AllowedMethods": ["PUT"],
  "AllowedHeaders": [
    "Content-Type",
    "x-amz-server-side-encryption-customer-algorithm",
    "x-amz-server-side-encryption-customer-key",
    "x-amz-server-side-encryption-customer-key-md5"
  ],
  "MaxAgeSeconds": 3600
}
```

Keep the R2 token and license secret on the backend. The admin browser receives one file-specific customer key and signed part URLs valid for one hour. Keep these out of logs. The backend checks each part using ListParts. Deployment verification should include a browser upload, an anonymous GET against the public media hostname for that object (must fail), an enrolled purchaser download and a course media playback check.

Set `PLUGIN_LICENSE_SECRET` to a persistent random secret before enabling plugin downloads. The first download creates one encrypted activation key for each user and plugin. Subsequent downloads reuse that key. Keep the same secret across deployments so issued keys remain readable. The existing single-installer license endpoints remain available.

### Plugin installer activation

Send `POST /api/v1/plugins/activate` with `activation_key`, `plugin_id` (the catalog UUID embedded in the installer), `device_id`, `device_name`, and `operating_system`. The student enters only the key. Use HTTPS in production and keep the persistent plugin secret configured.

The server checks the verified student, published plugin, payment and active enrollment. It locks the license and registers the first device atomically. Continue only on HTTP 200 with `data.status` equal to `ACTIVATED` and a matching `data.plugin_id`. A wrong plugin or invalid key returns 403, another device returns 409, and rate limiting returns 429. A copied key can claim an open slot first.

The previous Windows client can reuse its registered device through `/activate/request-otp`. New registrations, including after an admin reset, require the updated client (426). The old verification route returns 410. Replace all API instances and workers together to stop older workers sending queued codes. The updated worker skips pending activation emails and clears their encrypted codes. Deploy the API before distributing the rebuilt installers.

### Plugin module and event worker

The plugin implementation lives in `src/modules/plugins/`, with dedicated admin, student, and activation routers, services, middleware, and event workers. See the installer contract above for activation endpoint compatibility.

The plugin event queue records catalog activity, downloads, license generation, device resets and activation results. Device registration and approval events commit together.

The normal `npm run dev` or `npm start` process starts a worker automatically. To run a dedicated worker on another process or host, set `PLUGIN_EVENT_WORKER_ENABLED=false` on the API server and use `npm run plugins:worker` with the same database and persistent plugin license secret. Multiple workers can claim events concurrently using row locks and expiring leases. Failed background jobs retry up to five times and interrupted jobs become claimable again after the lease expires.

Serverless API deployments such as Vercel need a separately running worker for background event processing.

### Prerequisites
- Node.js (v18+)
- PostgreSQL

### Installation
1. Clone the repository:
   ```bash
   git clone https://github.com/architecturenextin-boop/Arcbackend.git
   cd Arcbackend
   ```

2. Install dependencies:
   ```bash
   npm install
   ```

3. Setup environment variables:
   ```bash
   cp .env.example .env
   # Update DATABASE_URL, JWT_SECRET, RAZORPAY keys, and SMTP settings in .env
   ```

4. Generate Prisma Client & Run Migrations:
   ```bash
   npx prisma generate
   npx prisma migrate dev
   ```

5. Start the development server:
   ```bash
   npm run dev
   ```
