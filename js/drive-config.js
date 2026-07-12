/* Google Drive — site-owner configuration (one-time).

   Google requires every app that accesses Drive to identify itself with an
   OAuth Client ID. It is a PUBLIC identifier (it is visible to anyone in
   the page source anyway), not a secret — safe to commit.

   Set it once and every visitor of your deployment can use Google Drive
   with a single click and a normal Google sign-in popup — no setup on
   their side.

   How to get one (free, ~5 minutes):
   1. https://console.cloud.google.com — create (or pick) a project.
   2. APIs & Services → Library → enable "Google Drive API".
   3. APIs & Services → OAuth consent screen — configure it (External),
      then publish the app (or add testers while unpublished).
   4. Credentials → Create credentials → OAuth client ID → Web application.
      Add your site's origin (e.g. https://<user>.github.io) — and
      http://localhost:8000 for local development — to
      "Authorized JavaScript origins".
   5. Paste the Client ID between the quotes below.

   If left empty, the app falls back to asking each user for their own
   Client ID (stored only in their browser). */

export const DRIVE_CLIENT_ID = "";
