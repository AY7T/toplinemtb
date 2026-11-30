# TOPLINE MTB store

A responsive TOPLINE storefront, custom top-cap designer, customer account area, test-order checkout, and business dashboard. It is built with Node.js, Express, PostgreSQL, and plain browser JavaScript.

## What is included

- Dark, responsive storefront and seven anodised colour choices. Initial pricing is AED 45, initial stock is five per colour, and `lucky50` starts at 50% off.
- Standard and custom product modes, an aluminium-style preview with a persistent centre opening, editable SVG engraving layers, text styling, curved text, image threshold/brightness/contrast processing, drawing, layer management, PNG/SVG export, and saved designs.
- Password-hashed customer accounts, secure HTTP-only sessions stored in PostgreSQL, profile/address records, saved carts, customer notifications, and order history.
- Server-priced, idempotent test orders. Stock and discount use are checked and updated in a transaction. There are no payment gateways, payment collection, courier integrations, shipping APIs, or automatic tracking.
- Admin dashboard for orders, product pricing, engraving surcharge, inventory, discounts, customers, notifications, announcements, reports, exports, settings, and activity history.
- Restricted uploads (PNG, JPEG, SVG, WEBP; 6 MB maximum) stored under `UPLOAD_DIR`.

## Brand logo asset

The supplied attachment folder contained the project brief but no logo image. The preview currently uses the brand name as editable interface text; it is **not** the official TOPLINE logo artwork. Add the supplied logo image to `public/assets/` and replace the text mark in `public/index.html` and `public/app.js` before publishing the production brand experience. Do not stretch or recolour the real artwork.

## Requirements

- Node.js 20 or newer
- PostgreSQL 13 or newer
- A persistent writable directory for uploads in production

## Run locally

1. Create an empty PostgreSQL database named `topline` (or choose your own database URL).
2. Copy `.env.example` to `.env` and set `DATABASE_URL`, a random `SESSION_SECRET` with at least 32 characters, `ADMIN_EMAIL`, and `ADMIN_PASSWORD` (at least 12 characters). Use a different admin password for every real deployment.
3. Install dependencies with `npm install`.
4. Run `npm run migrate`.
5. Run `npm start` and open `http://localhost:3000`.

The admin account is created from `ADMIN_EMAIL` and `ADMIN_PASSWORD` on startup. If the admin password needs changing later, change it directly in PostgreSQL with a freshly generated bcrypt hash; do not put real credentials in source control.

## Deploy to Render

1. Create a private GitHub repository and upload the contents of this project folder (not the ZIP file itself).
2. In Render, create a Blueprint from that repository and review `render.yaml`.
3. Enter `ADMIN_EMAIL` and a unique `ADMIN_PASSWORD` when Render asks for the unsynced values. Render generates `SESSION_SECRET` and provides `DATABASE_URL` from the managed PostgreSQL service.
4. The build installs production dependencies. The start command runs the idempotent schema migration and launches the app. Render mounts the persistent disk at `/var/data`, and `UPLOAD_DIR` points there.
5. After deployment, visit `/api/health`, create a customer test account, and use the admin credentials at **My account** to open the dashboard.

Do not commit `.env`, database dumps, uploads, or customer information. Keep `COOKIE_SECURE=true` in production. Render's free ephemeral filesystem is not suitable for uploads; keep the persistent disk enabled.

## Database and file backups

- Back up PostgreSQL with `pg_dump "$DATABASE_URL" --format=custom --file=topline-backup.dump` from a trusted machine with `pg_dump` installed. Restore with `pg_restore` into a new database after checking the target.
- Back up the persistent disk's upload directory separately. Database backup does not include uploaded source artwork.
- Protect backups as customer data: restrict access and remove old copies securely.

## Checks

Run the bundled static package checks with `npm test`. They verify required schema, routes, editor safety signals, and deploy settings. Full registration, image upload, checkout, inventory transaction, and admin-browser end-to-end checks need a configured staging PostgreSQL database and a persistent upload directory; do not run test orders against production inventory.

## Important limits

- This project records **test orders only**. It never asks for card details or starts a real payment.
- Delivery contact and address details are saved to the order for TOPLINE to handle manually. No courier or shipping integration is present.
- Background removal is not a paid-service or AI segmentation call: the local image tool uses downscaled grayscale thresholding. Subject isolation quality depends on the uploaded image and the customer may need to adjust threshold, brightness, contrast, inversion, and scale.
- Uploads are persisted as originals; designer previews use a smaller processed copy. Keep the Render disk mounted and backed up.
- Use a separate staging database for the end-to-end order tests requested in the brief. No production secrets or customer data belong in test runs.



## First administrator setup
Open `/admin-setup.html` and use the private one-time setup key supplied to the store owner. Choose an admin password of at least 12 characters. The setup key is stored only as a SHA-256 hash, is consumed once, and admin enrollment is disabled after the first setup. No admin password or admin-specific Render environment variable is used.
