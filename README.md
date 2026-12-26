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

Apply the updated Prisma schema before using Admin → Plugins. Admins can upload installers (up to 1 GB, or 1,073,741,824 bytes), edit metadata, publish, unpublish, replace or delete plugins. Students can list and download published plugins with an authenticated session. Catalog records are stored in PostgreSQL. The hosting platform must also accept multipart uploads of this size.

Installers are stored under `private-uploads/plugins/` on a local or persistent-disk deployment. For R2 storage, configure `PLUGIN_R2_BUCKET_NAME` with a separate private bucket and use the existing R2 credentials with access to that bucket. Serverless deployments require the private bucket. Student downloads use authenticated local transfers or short-lived signed R2 URLs.

Set `PLUGIN_LICENSE_SECRET` to a persistent random secret before enabling plugin downloads. The first download creates one encrypted activation key for each user and plugin. Subsequent downloads reuse that key. Keep the same secret across deployments so issued keys remain readable. The existing single-installer license endpoints remain available.

### Plugin installer activation

An installer begins activation using `POST /api/v1/plugins/activate/request-otp`. Send `activation_key`, `device_id` (a stable machine identifier), `device_name`, and `operating_system`. The backend identifies the student and plugin from the activation key. For an unregistered device, the response contains `data.status = "OTP_REQUIRED"`, `data.plugin_id`, `data.challenge_id`, and `data.expires_in`. A matching registered device receives `data.status = "ACTIVATED"` and `data.plugin_id` immediately. A different device receives HTTP 409. Course access is checked in both flows.

Submit `challenge_id`, `otp`, and the same `device_id` to `POST /api/v1/plugins/activate/verify-otp`. The server validates the verified student, plugin, device and one-time code, then atomically binds the device and consumes the code. Codes expire after five minutes, allow five incorrect attempts, and can be requested again after 60 seconds. The API limits requests to 10 per student per 15 minutes. Installation proceeds after HTTP 200 with `data.status = "ACTIVATED"` and the returned `data.plugin_id` matching the installer. An invalid code or license returns 403, a different device returns 409, and excessive requests return 429. The dashboard displays registration details after successful activation.

Local development prints `[PLUGIN ACTIVATION OTP]` followed by the code in the backend terminal. Production uses the existing SMTP configuration to email the registered student and requires HTTPS and a persistent `PLUGIN_LICENSE_SECRET` of at least 32 characters. Local loopback HTTP is permitted for development. Machine IDs are provided by the installer and can be spoofed by a modified client. Hardware-backed proof of device identity would require additional installer integration.

### Plugin module and event worker

The plugin implementation lives in `src/modules/plugins/`, with dedicated admin, student, and activation routers, services, middleware, and event workers. The existing `/api/v1/admin/plugins`, `/api/v1/dashboard/plugins`, `/api/v1/users/me/plugins`, and `/api/v1/plugins/activate/*` URLs and legacy student installer endpoints remain supported.

Apply the schema with `npm run prisma:push` before running the server or worker. The `plugin_events` database table stores durable events for plugin creation, authorized downloads, new license generation, OTP delivery, activation approval, and rejected activation attempts. New licenses, OTP challenges, and successful device registrations commit with their associated events in PostgreSQL transactions.

The normal `npm run dev` or `npm start` process starts a worker automatically. To run a dedicated worker on another process or host, set `PLUGIN_EVENT_WORKER_ENABLED=false` on the API server and use `npm run plugins:worker` with the same database and persistent plugin license secret. Multiple workers can claim events concurrently using row locks and expiring leases. Failed background jobs retry up to five times and interrupted jobs become claimable again after the lease expires.

OTP requests process the initial delivery through the same event worker handler before returning, preserving the installation client's immediate confirmation and delivery-failure response. A durable queued event allows another worker to recover an interrupted request. The queued OTP is encrypted, the challenge holds only the verification hash, and the encrypted OTP is removed from completed, skipped, or failed event records. Delivery is at least once, so recovery may send the same still-valid OTP again. The verification and device registration remain synchronous and atomic.

Serverless API deployments such as Vercel need a separately running worker for background event processing. The request-path OTP delivery continues to use the same handler on those deployments.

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
