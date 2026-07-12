/* PixSqueeze — Google Drive client.

   Talks to the Drive REST API straight from the browser; there is no
   PixSqueeze server and nothing is proxied or stored anywhere except the
   user's own browser and their own Drive:

   - The OAuth Client ID is supplied by the user and kept in localStorage.
   - The access token lives in memory only — every visit starts with a
     fresh Google sign-in, and closing the tab forgets the session.
   - Photo bytes flow browser <-> googleapis.com directly. */

import { DRIVE_CLIENT_ID } from "./drive-config.js";

const CLIENT_ID_KEY = "pixsqueeze-gdrive-client-id";
const SCOPE = "https://www.googleapis.com/auth/drive";
const GIS_SRC = "https://accounts.google.com/gsi/client";
const API = "https://www.googleapis.com/drive/v3";
const UPLOAD_API = "https://www.googleapis.com/upload/drive/v3";

let token = null;
let tokenExpires = 0;
let gisLoading = null;

export class DriveAuthError extends Error {}

/* The Client ID normally comes from js/drive-config.js, set once by the
   site owner so end users just sign in. A per-browser override (used when
   the deployment isn't configured) lives in localStorage. */
export function getClientId() {
  try {
    const own = localStorage.getItem(CLIENT_ID_KEY);
    if (own) return own;
  } catch {
    /* private mode */
  }
  return (DRIVE_CLIENT_ID || "").trim();
}

export function setClientId(id) {
  try {
    if (id) localStorage.setItem(CLIENT_ID_KEY, id);
    else localStorage.removeItem(CLIENT_ID_KEY);
  } catch {
    /* private mode — the ID just won't persist */
  }
  clearToken();
}

// ---- Auth -------------------------------------------------------------------
export function hasToken() {
  return !!token && Date.now() < tokenExpires;
}

export function clearToken() {
  token = null;
  tokenExpires = 0;
}

function loadGis() {
  if (window.google?.accounts?.oauth2) return Promise.resolve();
  if (!gisLoading) {
    gisLoading = new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = GIS_SRC;
      s.async = true;
      s.onload = () => resolve();
      s.onerror = () => {
        gisLoading = null;
        s.remove();
        reject(new Error("Could not load Google sign-in — check your connection"));
      };
      document.head.appendChild(s);
    });
  }
  return gisLoading;
}

/* Opens the Google sign-in popup and resolves once an access token is held
   in memory. Must be called from a user gesture (popup blockers). */
export async function signIn() {
  const clientId = getClientId();
  if (!clientId) throw new Error("No Google OAuth Client ID configured");
  await loadGis();
  return new Promise((resolve, reject) => {
    let settled = false;
    const done = (fn, arg) => {
      if (!settled) {
        settled = true;
        fn(arg);
      }
    };
    try {
      const client = google.accounts.oauth2.initTokenClient({
        client_id: clientId,
        scope: SCOPE,
        callback: (resp) => {
          if (resp.error) {
            done(reject, new Error(resp.error_description || `Sign-in failed (${resp.error})`));
            return;
          }
          token = resp.access_token;
          tokenExpires = Date.now() + Math.max(60, (Number(resp.expires_in) || 3600) - 60) * 1000;
          done(resolve);
        },
        error_callback: (err) => {
          const msg =
            err?.type === "popup_closed"
              ? "Sign-in was cancelled"
              : err?.type === "popup_failed_to_open"
                ? "The sign-in popup was blocked — allow popups for this site"
                : "Sign-in failed";
          done(reject, new Error(msg));
        },
      });
      client.requestAccessToken({ prompt: "" });
    } catch (e) {
      done(reject, e instanceof Error ? e : new Error("Sign-in failed"));
    }
  });
}

export function signOut() {
  if (token && window.google?.accounts?.oauth2) {
    try {
      google.accounts.oauth2.revoke(token, () => {});
    } catch {
      /* revocation is best-effort */
    }
  }
  clearToken();
}

// ---- Authenticated fetch ----------------------------------------------------
async function api(url, init = {}) {
  if (!hasToken()) throw new DriveAuthError("Not signed in to Google Drive");
  const res = await fetch(url, {
    ...init,
    headers: { ...(init.headers || {}), Authorization: `Bearer ${token}` },
  });
  if (res.status === 401) {
    clearToken();
    throw new DriveAuthError("Google Drive session expired — sign in again");
  }
  if (!res.ok) {
    let msg = `Google Drive error (HTTP ${res.status})`;
    try {
      const j = await res.json();
      if (j?.error?.message) msg = j.error.message;
    } catch {
      /* non-JSON error body */
    }
    throw new Error(msg);
  }
  return res;
}

// ---- Files ------------------------------------------------------------------
const IMG_Q = "(mimeType='image/jpeg' or mimeType='image/png' or mimeType='image/webp')";

function escapeQ(s) {
  return s.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
}

/* Lists the user's Drive photos (JPEG/PNG/WebP) with sizes, most recently
   used first. Returns { files, nextPageToken }. */
export async function listImages({ pageToken = "", nameContains = "" } = {}) {
  const q = [IMG_Q, "trashed=false"];
  if (nameContains) q.push(`name contains '${escapeQ(nameContains)}'`);
  const p = new URLSearchParams({
    q: q.join(" and "),
    fields:
      "nextPageToken,files(id,name,mimeType,size,thumbnailLink,parents,imageMediaMetadata(width,height))",
    pageSize: "100",
    orderBy: "recency desc",
    includeItemsFromAllDrives: "true",
    supportsAllDrives: "true",
  });
  if (pageToken) p.set("pageToken", pageToken);
  const res = await api(`${API}/files?${p}`);
  return res.json();
}

export async function downloadFile(id) {
  const res = await api(
    `${API}/files/${encodeURIComponent(id)}?alt=media&supportsAllDrives=true`
  );
  return res.blob();
}

function multipart(meta, blob, mime) {
  const boundary = "pixsqueeze-" + Math.random().toString(36).slice(2);
  const body = new Blob(
    [
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n`,
      JSON.stringify(meta),
      `\r\n--${boundary}\r\nContent-Type: ${mime}\r\n\r\n`,
      blob,
      `\r\n--${boundary}--`,
    ],
    { type: `multipart/related; boundary=${boundary}` }
  );
  return body;
}

/* Creates a new file next to the original (same parent folders). */
export async function uploadCopy({ name, blob, mime, parents }) {
  const meta = { name, mimeType: mime };
  if (Array.isArray(parents) && parents.length) meta.parents = parents;
  const body = multipart(meta, blob, mime);
  const res = await api(
    `${UPLOAD_API}/files?uploadType=multipart&supportsAllDrives=true&fields=id,name`,
    { method: "POST", headers: { "Content-Type": body.type }, body }
  );
  return res.json();
}

/* Overwrites an existing file's content in place. Drive keeps the previous
   content as a revision, so this is recoverable from version history. */
export async function replaceFile({ id, name, blob, mime }) {
  const body = multipart({ name, mimeType: mime }, blob, mime);
  const res = await api(
    `${UPLOAD_API}/files/${encodeURIComponent(id)}?uploadType=multipart&supportsAllDrives=true&fields=id,name`,
    { method: "PATCH", headers: { "Content-Type": body.type }, body }
  );
  return res.json();
}
