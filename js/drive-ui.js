/* PixSqueeze — Google Drive UI: the photo picker modal (one-time Client ID
   setup → browser sign-in → browse & select photos) and the "save back to
   Drive" dialog (copies or replace originals).

   All Drive traffic goes browser <-> Google directly (see js/drive.js). */

import {
  DriveAuthError,
  getClientId,
  setClientId,
  hasToken,
  signIn,
  signOut,
  listImages,
  downloadFile,
  uploadCopy,
  replaceFile,
} from "./drive.js";

const $ = (id) => document.getElementById(id);

let ctx; // { toast, fmtBytes, outName, onPicked, onItemSaved }
let el = {};

const picker = {
  files: [],
  nextPageToken: "",
  search: "",
  selected: new Map(), // id -> file metadata
  loading: false,
  adding: false,
};

let saveItems = [];
let saving = false;

export function initDriveUI(context) {
  ctx = context;
  el = {
    modal: $("driveModal"),
    close: $("driveClose"),
    status: $("driveStatus"),
    // setup view
    setup: $("driveSetup"),
    origin: $("driveOrigin"),
    clientId: $("driveClientId"),
    saveClientId: $("driveSaveClientId"),
    // auth view
    auth: $("driveAuth"),
    signInBtn: $("driveSignIn"),
    changeId: $("driveChangeId"),
    // browser view
    browser: $("driveBrowser"),
    search: $("driveSearch"),
    selectAll: $("driveSelectAll"),
    signOutBtn: $("driveSignOut"),
    list: $("driveList"),
    more: $("driveMore"),
    count: $("driveCount"),
    addSelected: $("driveAddSelected"),
    // save dialog
    saveModal: $("driveSaveModal"),
    saveClose: $("driveSaveClose"),
    saveInfo: $("driveSaveInfo"),
    saveCopy: $("driveSaveCopy"),
    saveReplace: $("driveSaveReplace"),
    saveStatus: $("driveSaveStatus"),
  };
  wire();
  return { openPicker, openSave };
}

// ---- Shared bits ------------------------------------------------------------
function status(msg, isError = false) {
  el.status.hidden = !msg;
  el.status.textContent = msg || "";
  el.status.classList.toggle("error", isError);
}

function showView(view) {
  el.setup.hidden = view !== "setup";
  el.auth.hidden = view !== "auth";
  el.browser.hidden = view !== "browser";
  status("");
}

function authMessage(e) {
  return e instanceof DriveAuthError ? "Signed out — sign in again to continue." : e.message;
}

// ---- Picker -----------------------------------------------------------------
function openPicker() {
  el.modal.hidden = false;
  if (!getClientId()) {
    // No Client ID configured for this deployment — fall back to the
    // bring-your-own setup screen.
    el.origin.textContent = location.origin;
    showView("setup");
    el.clientId.focus();
  } else if (!hasToken()) {
    // One-click flow: we're inside the user's click, so go straight into
    // the Google sign-in popup. The button stays as a retry if it's
    // blocked or cancelled.
    showView("auth");
    doSignIn();
  } else {
    showView("browser");
    if (!picker.files.length) refreshList();
  }
}

function closePicker() {
  el.modal.hidden = true;
}

async function doSignIn() {
  el.signInBtn.disabled = true;
  status("Waiting for Google sign-in…");
  try {
    await signIn();
    showView("browser");
    refreshList();
  } catch (e) {
    status(e.message, true);
  } finally {
    el.signInBtn.disabled = false;
  }
}

function refreshList() {
  picker.files = [];
  picker.nextPageToken = "";
  el.list.textContent = "";
  el.more.hidden = true;
  loadPage();
}

async function loadPage() {
  if (picker.loading) return;
  picker.loading = true;
  el.more.disabled = true;
  status(picker.files.length ? "Loading more…" : "Loading your Drive photos…");
  try {
    const res = await listImages({
      pageToken: picker.nextPageToken,
      nameContains: picker.search,
    });
    const files = res.files || [];
    picker.files.push(...files);
    picker.nextPageToken = res.nextPageToken || "";
    renderRows(files);
    el.more.hidden = !picker.nextPageToken;
    status(
      picker.files.length
        ? ""
        : picker.search
          ? "No photos match this search."
          : "No JPEG, PNG or WebP photos found in this Google Drive."
    );
  } catch (e) {
    if (e instanceof DriveAuthError) {
      showView("auth");
      status(authMessage(e), true);
    } else {
      status(e.message, true);
    }
  } finally {
    picker.loading = false;
    el.more.disabled = false;
    updateFooter();
  }
}

function renderRows(files) {
  const frag = document.createDocumentFragment();
  for (const f of files) {
    const row = document.createElement("label");
    row.className = "drive-row";

    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.checked = picker.selected.has(f.id);
    cb.addEventListener("change", () => {
      if (cb.checked) picker.selected.set(f.id, f);
      else picker.selected.delete(f.id);
      row.classList.toggle("checked", cb.checked);
      updateFooter();
    });

    const thumb = document.createElement("span");
    thumb.className = "drive-thumb";
    if (f.thumbnailLink) {
      const img = document.createElement("img");
      img.alt = "";
      img.loading = "lazy";
      img.referrerPolicy = "no-referrer";
      img.src = f.thumbnailLink;
      img.addEventListener("error", () => img.remove());
      thumb.appendChild(img);
    }

    const name = document.createElement("span");
    name.className = "drive-name";
    name.textContent = f.name;
    name.title = f.name;
    const dims = f.imageMediaMetadata;
    if (dims?.width && dims?.height) {
      const small = document.createElement("small");
      small.textContent = `${dims.width}×${dims.height}`;
      name.appendChild(small);
    }

    const size = document.createElement("span");
    size.className = "drive-size mono";
    size.textContent = ctx.fmtBytes(Number(f.size) || 0);

    row.classList.toggle("checked", cb.checked);
    row.append(cb, thumb, name, size);
    frag.appendChild(row);
  }
  el.list.appendChild(frag);
}

function updateFooter() {
  const n = picker.selected.size;
  let bytes = 0;
  for (const f of picker.selected.values()) bytes += Number(f.size) || 0;
  el.count.textContent = n
    ? `${n} selected · ${ctx.fmtBytes(bytes)}`
    : "Nothing selected";
  el.addSelected.disabled = n === 0 || picker.adding;
  el.addSelected.textContent = picker.adding
    ? "Downloading…"
    : n
      ? `Add ${n} photo${n > 1 ? "s" : ""}`
      : "Add selected";
}

function setAllListed(checked) {
  for (const f of picker.files) {
    if (checked) picker.selected.set(f.id, f);
    else picker.selected.delete(f.id);
  }
  el.list.querySelectorAll("input[type=checkbox]").forEach((cb) => {
    cb.checked = checked;
    cb.closest(".drive-row").classList.toggle("checked", checked);
  });
  updateFooter();
}

async function addSelected() {
  if (picker.adding || !picker.selected.size) return;
  picker.adding = true;
  updateFooter();
  const metas = Array.from(picker.selected.values());
  const files = [];
  const failed = [];
  for (let i = 0; i < metas.length; i++) {
    const m = metas[i];
    status(`Downloading ${i + 1} / ${metas.length} — ${m.name}`);
    try {
      const blob = await downloadFile(m.id);
      const file = new File([blob], m.name, { type: m.mimeType });
      // Origin metadata rides along so the result can be saved back to Drive.
      file._drive = { id: m.id, name: m.name, mimeType: m.mimeType, parents: m.parents };
      files.push(file);
    } catch (e) {
      if (e instanceof DriveAuthError) {
        picker.adding = false;
        showView("auth");
        status(authMessage(e), true);
        updateFooter();
        return;
      }
      failed.push(m.name);
    }
  }
  picker.adding = false;
  status("");
  updateFooter();
  if (files.length) {
    picker.selected.clear();
    updateFooter();
    closePicker();
    ctx.onPicked(files);
  }
  if (failed.length) {
    ctx.toast(`Could not download ${failed.length} photo${failed.length > 1 ? "s" : ""} from Drive`);
  }
}

// ---- Save dialog --------------------------------------------------------------
function copyName(originalName, mime) {
  const withExt = ctx.outName(originalName, mime);
  return withExt.replace(/(\.[^.]+)$/, "-squeezed$1");
}

function openSave(items) {
  saveItems = (items || []).filter((it) => it.drive && it.outBlob);
  if (!saveItems.length) {
    ctx.toast("No compressed Google Drive photos to save yet");
    return;
  }
  let before = 0;
  let after = 0;
  for (const it of saveItems) {
    before += it.beforeSize;
    after += it.afterSize ?? it.outBlob.size;
  }
  const n = saveItems.length;
  el.saveInfo.textContent =
    `${n} compressed photo${n > 1 ? "s" : ""} from Google Drive — ` +
    `${ctx.fmtBytes(before)} → ${ctx.fmtBytes(after)}. ` +
    "Uploads go straight from this browser to your Drive.";
  el.saveStatus.hidden = true;
  el.saveCopy.disabled = false;
  el.saveReplace.disabled = false;
  el.saveModal.hidden = false;
}

function closeSave() {
  if (saving) return;
  el.saveModal.hidden = true;
}

function saveStatus(msg, isError = false) {
  el.saveStatus.hidden = !msg;
  el.saveStatus.textContent = msg || "";
  el.saveStatus.classList.toggle("error", isError);
}

async function runSave(mode) {
  if (saving) return;
  if (mode === "replace") {
    const n = saveItems.filter((it) => !it.keptOriginal).length;
    if (!n) {
      saveStatus("Every selected photo kept its original bytes — nothing to replace.");
      return;
    }
    const ok = confirm(
      `Replace ${n} original file${n > 1 ? "s" : ""} on Google Drive with the compressed version${n > 1 ? "s" : ""}?\n\n` +
        "The previous content stays available in Drive's version history (typically for 30 days)."
    );
    if (!ok) return;
  }
  saving = true;
  el.saveCopy.disabled = true;
  el.saveReplace.disabled = true;
  try {
    if (!hasToken()) {
      saveStatus("Waiting for Google sign-in…");
      await signIn();
    }
    let done = 0;
    let skipped = 0;
    const failed = [];
    let reauthed = false;
    for (let i = 0; i < saveItems.length; i++) {
      const it = saveItems[i];
      saveStatus(`Saving ${i + 1} / ${saveItems.length} — ${it.file.name}`);
      try {
        if (mode === "replace") {
          if (it.keptOriginal) {
            skipped++;
            continue;
          }
          await replaceFile({
            id: it.drive.id,
            name: ctx.outName(it.drive.name, it.outMime),
            blob: it.outBlob,
            mime: it.outMime,
          });
        } else {
          await uploadCopy({
            name: copyName(it.drive.name, it.outMime),
            blob: it.outBlob,
            mime: it.outMime,
            parents: it.drive.parents,
          });
        }
        it.driveSaved = mode;
        ctx.onItemSaved(it);
        done++;
      } catch (e) {
        if (e instanceof DriveAuthError && !reauthed) {
          reauthed = true;
          try {
            saveStatus("Session expired — waiting for Google sign-in…");
            await signIn();
            i--; // retry this item with the fresh token
            continue;
          } catch (e2) {
            saveStatus(e2.message, true);
            return;
          }
        }
        failed.push(`${it.file.name}: ${e.message}`);
      }
    }
    const verb = mode === "replace" ? "Replaced" : "Saved";
    const parts = [];
    if (done) parts.push(`${verb} ${done} photo${done > 1 ? "s" : ""} on Drive`);
    if (skipped) parts.push(`${skipped} kept original — skipped`);
    if (failed.length) parts.push(`${failed.length} failed`);
    if (failed.length) {
      saveStatus(`${parts.join(" · ")}\n${failed.join("\n")}`, true);
      console.error("Drive save failures:", failed);
    } else {
      el.saveModal.hidden = true;
      ctx.toast(parts.join(" · ") || "Nothing to save");
    }
  } catch (e) {
    saveStatus(e.message, true);
  } finally {
    saving = false;
    el.saveCopy.disabled = false;
    el.saveReplace.disabled = false;
  }
}

// ---- Wiring -------------------------------------------------------------------
let searchTimer;

function wire() {
  el.close.addEventListener("click", closePicker);
  el.modal.addEventListener("click", (e) => {
    if (e.target === el.modal) closePicker();
  });

  el.saveClientId.addEventListener("click", () => {
    const id = el.clientId.value.trim();
    if (!/\.apps\.googleusercontent\.com$/.test(id)) {
      status("That doesn't look like an OAuth Client ID — it ends in .apps.googleusercontent.com", true);
      return;
    }
    setClientId(id);
    showView("auth");
    el.signInBtn.focus();
  });
  el.clientId.addEventListener("keydown", (e) => {
    if (e.key === "Enter") el.saveClientId.click();
  });

  el.signInBtn.addEventListener("click", doSignIn);
  el.changeId.addEventListener("click", () => {
    el.clientId.value = getClientId();
    el.origin.textContent = location.origin;
    showView("setup");
  });

  el.search.addEventListener("input", () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      picker.search = el.search.value.trim();
      refreshList();
    }, 400);
  });
  el.selectAll.addEventListener("click", () => {
    const allSelected =
      picker.files.length > 0 && picker.files.every((f) => picker.selected.has(f.id));
    setAllListed(!allSelected);
  });
  el.signOutBtn.addEventListener("click", () => {
    signOut();
    picker.selected.clear();
    picker.files = [];
    el.list.textContent = "";
    showView("auth");
  });
  el.more.addEventListener("click", loadPage);
  el.addSelected.addEventListener("click", addSelected);

  el.saveClose.addEventListener("click", closeSave);
  el.saveModal.addEventListener("click", (e) => {
    if (e.target === el.saveModal) closeSave();
  });
  el.saveCopy.addEventListener("click", () => runSave("copy"));
  el.saveReplace.addEventListener("click", () => runSave("replace"));

  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    if (!el.saveModal.hidden) closeSave();
    else if (!el.modal.hidden) closePicker();
  });
}
