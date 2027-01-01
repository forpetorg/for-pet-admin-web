import { initializeApp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import {
  collection,
  doc,
  getDoc,
  getDocs,
  getFirestore,
  limit,
  orderBy,
  query,
  where,
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";

// Paste your Firebase Web App config from Firebase Console -> Project Settings -> Web app.
const FIREBASE_CONFIG = {
  apiKey: "AIzaSyDvGh9IMA4TWUzya5Xe-Ywb1f271V4LKPk",
  authDomain: "food-lens-623c7.firebaseapp.com",
  projectId: "food-lens-623c7",
  storageBucket: "food-lens-623c7.firebasestorage.app",
  messagingSenderId: "675749542886",
  appId: "1:675749542886:web:3b54183f2af09398473427",
  measurementId: "G-1D9HQV9Y4F",
};

const API_BASE = "https://forpet-api-gnxb.onrender.com";

const $ = (id) => document.getElementById(id);
const toastEl = $("toast");
let toastTimer;
function showToast(msg) {
  toastEl.textContent = msg;
  toastEl.classList.remove("hidden");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.add("hidden"), 3200);
}

function escapeHtml(str) {
  return String(str ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function pillClass(status) {
  const s = String(status || "").toLowerCase();
  if (["approved", "confirmed", "completed", "found", "adopted"].includes(s)) return "pill pill-confirmed";
  if (["pending", "waiting", "open", "lost", "available"].includes(s)) return "pill pill-waiting";
  return "pill pill-declined";
}

const configReady = !FIREBASE_CONFIG.apiKey.startsWith("REPLACE_");
if (!configReady) {
  $("config-warning").classList.remove("hidden");
}

const app = initializeApp(FIREBASE_CONFIG);
const auth = getAuth(app);
const db = getFirestore(app);

let currentUser = null;
let currentTab = "providers";
let currentProviderStatus = "pending";
let allProviders = [];
let rejectingProvider = null;

async function apiCall(name, payload = {}) {
  if (!auth.currentUser) throw new Error("Please sign in.");
  const token = await auth.currentUser.getIdToken(false);
  let res;
  try {
    res = await fetch(`${API_BASE}/api/${name}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(payload),
    });
    if (res.status === 401) {
      const fresh = await auth.currentUser.getIdToken(true);
      res = await fetch(`${API_BASE}/api/${name}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${fresh}`,
        },
        body: JSON.stringify(payload),
      });
    }
  } catch (err) {
    throw new Error(
      `Cannot reach backend (${err.message || "network/CORS"}). Add "${window.location.origin}" to ALLOWED_ORIGINS in Render → forpet-api → Environment, then retry.`,
    );
  }
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(json?.error?.message || `Request failed (${res.status}).`);
  }
  return json.data || {};
}

// Auth UI
$("google-signin-btn").addEventListener("click", async () => {
  $("auth-error").classList.add("hidden");
  try {
    await signInWithPopup(auth, new GoogleAuthProvider());
  } catch (err) {
    $("auth-error").textContent = err.message || "Google sign-in failed.";
    $("auth-error").classList.remove("hidden");
  }
});

$("signout-btn").addEventListener("click", () => signOut(auth));

onAuthStateChanged(auth, async (user) => {
  if (!user) {
    currentUser = null;
    $("auth-view").classList.remove("hidden");
    $("app-view").classList.add("hidden");
    return;
  }
  try {
    const tokenRes = await user.getIdTokenResult(true);
    const isStaff =
      tokenRes.claims.email_verified === true &&
      (tokenRes.claims.admin === true || tokenRes.claims.staff === true);
    if (!isStaff) {
      await signOut(auth);
      $("auth-error").textContent =
        "Access denied: your account needs a verified email and admin/staff custom claim.";
      $("auth-error").classList.remove("hidden");
      return;
    }
    currentUser = user;
    $("user-pill").textContent = `${user.email || user.uid} · ${tokenRes.claims.admin ? "Admin" : "Staff"}`;
    $("auth-view").classList.add("hidden");
    $("app-view").classList.remove("hidden");
    await loadCurrentTab();
  } catch (err) {
    $("auth-error").textContent = err.message || "Could not verify admin claims.";
    $("auth-error").classList.remove("hidden");
  }
});

// Tab switching
document.querySelectorAll(".tab").forEach((btn) => {
  btn.addEventListener("click", () => {
    currentTab = btn.dataset.tab;
    document.querySelectorAll(".tab").forEach((t) => t.classList.toggle("active", t === btn));
    document.querySelectorAll(".tab-panel").forEach((p) => p.classList.add("hidden"));
    $(`tab-${currentTab}`).classList.remove("hidden");
    loadCurrentTab();
  });
});

document.querySelectorAll("#provider-status-chips .chip").forEach((btn) => {
  btn.addEventListener("click", () => {
    currentProviderStatus = btn.dataset.status;
    document.querySelectorAll("#provider-status-chips .chip").forEach((c) => c.classList.toggle("active", c === btn));
    renderProviders();
  });
});

$("provider-search").addEventListener("input", renderProviders);
$("refresh-btn").addEventListener("click", loadCurrentTab);
$("booking-search-btn").addEventListener("click", loadBookings);

$("expire-stale-btn").addEventListener("click", async () => {
  if (!confirm("Automatically decline all waiting booking requests older than 24 hours?")) return;
  try {
    const res = await apiCall("expireStaleRequests", { maxAgeHours: 24 });
    showToast(`Expired ${res.expiredCount ?? 0} stale request(s).`);
  } catch (err) {
    showToast(err.message);
  }
});

async function loadCurrentTab() {
  if (!currentUser) return;
  if (currentTab === "providers") return loadProviders();
  if (currentTab === "bookings") return loadBookings();
  if (currentTab === "tickets") return loadTickets();
  if (currentTab === "moderation") return loadModeration();
  if (currentTab === "audit") return loadAuditLogs();
  if (currentTab === "controls") return loadControls();
}

async function loadProviders() {
  const list = $("providers-list");
  list.innerHTML = `<div class="empty">Loading providers...</div>`;
  try {
    const q = query(collection(db, "providers"), limit(200));
    const snap = await getDocs(q);
    allProviders = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    renderProviders();
  } catch (err) {
    list.innerHTML = `<div class="empty">Could not load providers: ${escapeHtml(err.message)}</div>`;
  }
}

function renderProviders() {
  const list = $("providers-list");
  const term = $("provider-search").value.trim().toLowerCase();
  const filtered = allProviders.filter((p) => {
    const status = String(p.approvalStatus || "pending").toLowerCase();
    if (status !== currentProviderStatus) return false;
    if (!term) return true;
    const types = Array.isArray(p.serviceTypes) ? p.serviceTypes.join(" ") : String(p.serviceType || "");
    return (
      String(p.businessName || "").toLowerCase().includes(term) ||
      String(p.area || "").toLowerCase().includes(term) ||
      types.toLowerCase().includes(term)
    );
  });

  if (filtered.length === 0) {
    list.innerHTML = `<div class="empty">No ${escapeHtml(currentProviderStatus)} providers.</div>`;
    return;
  }

  list.innerHTML = filtered
    .map((p) => {
      const types = Array.isArray(p.serviceTypes) && p.serviceTypes.length
        ? p.serviceTypes.join(", ")
        : p.serviceType || "service";
      const status = p.approvalStatus || "pending";
      const coverHtml = p.photoDataUrl
        ? `<img class="cover-thumb" src="${escapeHtml(p.photoDataUrl)}" alt="${escapeHtml(p.businessName)}" />`
        : "";
      return `
        <article class="card stack" data-provider-id="${escapeHtml(p.id)}">
          ${coverHtml}
          <div class="row-between">
            <h3>${escapeHtml(p.businessName || p.id)}</h3>
            <span class="${pillClass(status)}">${escapeHtml(status)}</span>
          </div>
          <div class="muted tiny">${escapeHtml(p.area || "—")} · ${escapeHtml(types)}</div>
          <p class="tiny" style="margin:0">${escapeHtml(p.description || "")}</p>
          ${p.rejectionReason ? `<div class="banner banner-warn">Last reason: ${escapeHtml(p.rejectionReason)}</div>` : ""}
          <div class="meta-box" id="verify-${escapeHtml(p.id)}">
            <span class="muted tiny">Click "Inspect proofs" to load private verification &amp; documents.</span>
          </div>
          <div class="row-end">
            <button class="btn btn-secondary btn-sm" data-action="inspect" data-id="${escapeHtml(p.id)}">Inspect proofs</button>
            ${status !== "approved" ? `<button class="btn btn-primary btn-sm" data-action="approve" data-id="${escapeHtml(p.id)}">Approve</button>` : ""}
            ${status !== "rejected" ? `<button class="btn btn-danger btn-sm" data-action="reject" data-id="${escapeHtml(p.id)}" data-name="${escapeHtml(p.businessName || p.id)}">Reject</button>` : ""}
          </div>
        </article>`;
    })
    .join("");

  list.querySelectorAll("button[data-action]").forEach((btn) => {
    btn.addEventListener("click", () => handleProviderAction(btn));
  });
}

async function handleProviderAction(btn) {
  const { action, id, name } = btn.dataset;
  if (action === "inspect") {
    const box = $(`verify-${id}`);
    box.innerHTML = `<span class="muted tiny">Loading private verification...</span>`;
    try {
      const [verSnap, proofsSnap] = await Promise.all([
        getDoc(doc(db, "providers", id, "private", "verification")),
        getDocs(query(collection(db, "providers", id, "verificationProofs"), orderBy("uploadedAt", "desc"), limit(10))),
      ]);
      const v = verSnap.exists() ? verSnap.data() : {};
      const proofsHtml = proofsSnap.empty
        ? `<div class="muted tiny">No proof photos uploaded.</div>`
        : `<div class="proof-grid">${proofsSnap.docs
            .map((d) => {
              const pd = d.data();
              return `<img class="proof-thumb" src="${escapeHtml(pd.photoDataUrl || "")}" data-label="${escapeHtml(pd.label || "Proof")}" title="${escapeHtml(pd.label || "Proof")}" />`;
            })
            .join("")}</div>`;
      box.innerHTML = `
        <div><strong>Phone:</strong> ${escapeHtml(v.businessPhone || "—")}</div>
        <div><strong>ID Type:</strong> ${escapeHtml(v.verificationIdType || "—")} · <strong>Ref:</strong> ${escapeHtml(v.verificationRefLast4 || "—")}</div>
        ${proofsHtml}
      `;
      box.querySelectorAll(".proof-thumb").forEach((img) => {
        img.addEventListener("click", () => {
          $("proof-modal-label").textContent = img.dataset.label || "Document proof";
          $("proof-modal-img").src = img.src;
          $("proof-modal").classList.remove("hidden");
        });
      });
    } catch (err) {
      box.innerHTML = `<span class="error-text">${escapeHtml(err.message)}</span>`;
    }
  } else if (action === "approve") {
    if (!confirm(`Approve "${name}" and publish this provider listing?`)) return;
    btn.disabled = true;
    try {
      await apiCall("admin/reviewProvider", { providerUid: id, decision: "approved" });
      showToast("Provider approved.");
      await loadProviders();
    } catch (err) {
      showToast(err.message);
      btn.disabled = false;
    }
  } else if (action === "reject") {
    rejectingProvider = { id, name };
    $("reject-title").textContent = `Reject ${name}?`;
    $("reject-reason").value = "";
    $("reject-count").textContent = "0";
    $("reject-confirm-btn").disabled = true;
    $("reject-modal").classList.remove("hidden");
  }
}

$("reject-reason").addEventListener("input", () => {
  const len = $("reject-reason").value.length;
  $("reject-count").textContent = String(len);
  $("reject-confirm-btn").disabled = $("reject-reason").value.trim().length < 5;
});
$("reject-cancel-btn").addEventListener("click", () => $("reject-modal").classList.add("hidden"));
$("reject-confirm-btn").addEventListener("click", async () => {
  if (!rejectingProvider) return;
  const reason = $("reject-reason").value.trim();
  if (reason.length < 5) return;
  $("reject-confirm-btn").disabled = true;
  try {
    await apiCall("admin/reviewProvider", {
      providerUid: rejectingProvider.id,
      decision: "rejected",
      reason,
    });
    $("reject-modal").classList.add("hidden");
    showToast("Provider rejected.");
    await loadProviders();
  } catch (err) {
    showToast(err.message);
    $("reject-confirm-btn").disabled = false;
  }
});

$("proof-close-btn").addEventListener("click", () => $("proof-modal").classList.add("hidden"));

async function loadBookings() {
  const list = $("bookings-list");
  list.innerHTML = `<div class="empty">Loading bookings...</div>`;
  try {
    const q = $("booking-search").value.trim();
    const res = await apiCall("admin/bookings", { query: q });
    const rows = res.bookings || [];
    if (!rows.length) {
      list.innerHTML = `<div class="empty">No matching bookings.</div>`;
      return;
    }
    list.innerHTML = rows
      .map(
        (b) => `
        <div class="card row-between">
          <div>
            <strong>${escapeHtml(b.businessName || b.id)}</strong>
            <div class="muted tiny">${escapeHtml(b.petName || "—")} · ${escapeHtml(b.serviceName || "—")} · ${escapeHtml(b.dateKey || "")} ${escapeHtml(b.timeLabel || "")}</div>
          </div>
          <span class="${pillClass(b.status)}">${escapeHtml(b.status || "unknown")}</span>
        </div>`,
      )
      .join("");
  } catch (err) {
    list.innerHTML = `<div class="empty">${escapeHtml(err.message)}</div>`;
  }
}

async function loadTickets() {
  const list = $("tickets-list");
  list.innerHTML = `<div class="empty">Loading tickets...</div>`;
  try {
    const res = await apiCall("admin/supportTickets", {});
    const tickets = res.tickets || [];
    if (!tickets.length) {
      list.innerHTML = `<div class="empty">No support tickets.</div>`;
      return;
    }
    list.innerHTML = tickets
      .map(
        (t) => `
        <div class="card stack">
          <div class="row-between">
            <strong>${escapeHtml(t.subject || t.category || t.id)}</strong>
            <span class="${pillClass(t.status)}">${escapeHtml(t.status || "open")}</span>
          </div>
          <div class="tiny">${escapeHtml(t.details || "")}</div>
          <div class="row-end">
            ${t.status !== "resolved" ? `<button class="btn btn-primary btn-sm" data-ticket-id="${escapeHtml(t.id)}">Mark resolved</button>` : ""}
          </div>
        </div>`,
      )
      .join("");
    list.querySelectorAll("button[data-ticket-id]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const note = prompt("Resolution note:", "Reviewed by admin");
        if (note === null) return;
        try {
          await apiCall("admin/supportTickets", { ticketId: btn.dataset.ticketId, status: "resolved", adminNote: note });
          showToast("Ticket resolved.");
          loadTickets();
        } catch (err) {
          showToast(err.message);
        }
      });
    });
  } catch (err) {
    list.innerHTML = `<div class="empty">${escapeHtml(err.message)}</div>`;
  }
}

async function loadModeration() {
  const list = $("moderation-list");
  list.innerHTML = `<div class="empty">Loading community posts...</div>`;
  try {
    const res = await apiCall("admin/communityModeration", {});
    const lost = (res.lostPets || []).map((p) => ({ ...p, collection: "lostPets" }));
    const adopt = (res.adoptions || []).map((p) => ({ ...p, collection: "adoptions" }));
    const posts = [...lost, ...adopt];
    if (!posts.length) {
      list.innerHTML = `<div class="empty">No community posts to moderate.</div>`;
      return;
    }
    list.innerHTML = posts
      .map((p) => {
        const isResolved = ["found", "adopted", "resolved"].includes(String(p.status || "").toLowerCase());
        return `
        <div class="card stack">
          <div class="row-between">
            <strong>${escapeHtml(p.name || p.id)} (${p.collection === "lostPets" ? "Lost" : "Adopt"})</strong>
            <span class="${pillClass(p.status)}">${escapeHtml(p.status || "")}</span>
          </div>
          <div class="muted tiny">${escapeHtml(p.area || "")}</div>
          <div class="row-end">
            ${!isResolved ? `<button class="btn btn-primary btn-sm" data-mod="resolve" data-col="${escapeHtml(p.collection)}" data-id="${escapeHtml(p.id)}">${p.collection === "lostPets" ? "Mark Found" : "Mark Adopted"}</button>` : ""}
            <button class="btn btn-secondary btn-sm" data-mod="hide" data-col="${escapeHtml(p.collection)}" data-id="${escapeHtml(p.id)}">Hide</button>
            <button class="btn btn-danger btn-sm" data-mod="delete" data-col="${escapeHtml(p.collection)}" data-id="${escapeHtml(p.id)}">Delete</button>
          </div>
        </div>`;
      })
      .join("");
    list.querySelectorAll("button[data-mod]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        if (!confirm(`${btn.dataset.mod.toUpperCase()} this post?`)) return;
        try {
          await apiCall("admin/communityModeration", {
            collection: btn.dataset.col,
            postId: btn.dataset.id,
            action: btn.dataset.mod,
          });
          showToast(`Post updated (${btn.dataset.mod}).`);
          loadModeration();
        } catch (err) {
          showToast(err.message);
        }
      });
    });
  } catch (err) {
    list.innerHTML = `<div class="empty">${escapeHtml(err.message)}</div>`;
  }
}

async function loadAuditLogs() {
  const list = $("audit-list");
  list.innerHTML = `<div class="empty">Loading audit logs...</div>`;
  try {
    const res = await apiCall("admin/auditLogs", { limit: 50 });
    const logs = res.logs || [];
    if (!logs.length) {
      list.innerHTML = `<div class="empty">No audit logs yet.</div>`;
      return;
    }
    list.innerHTML = logs
      .map(
        (l) => `
        <div class="card row-between">
          <div>
            <strong>${escapeHtml(l.action)}</strong>
            <div class="muted tiny">Actor: ${escapeHtml(l.actorUid)} ${l.providerUid ? `· Provider: ${escapeHtml(l.providerUid)}` : ""} ${l.reason ? `· ${escapeHtml(l.reason)}` : ""}</div>
          </div>
          <span class="muted tiny">${l.createdAtMs ? new Date(l.createdAtMs).toLocaleString() : ""}</span>
        </div>`,
      )
      .join("");
  } catch (err) {
    list.innerHTML = `<div class="empty">${escapeHtml(err.message)}</div>`;
  }
}

async function loadControls() {
  $("ctrl-save-btn").disabled = true;
  try {
    const res = await apiCall("admin/appConfig", { mode: "get" });
    $("ctrl-booking-enabled").checked = res.bookingEnabled !== false;
    $("ctrl-maintenance-mode").checked = res.maintenanceMode === true;
    $("ctrl-min-version").value = res.minVersionCode ?? 1;
    $("ctrl-announcement").value = res.announcementText ?? "";
    $("ctrl-save-btn").disabled = false;
  } catch (err) {
    showToast(err.message);
  }
}

$("controls-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const maintenance = $("ctrl-maintenance-mode").checked;
  if (maintenance && !confirm("Turn ON maintenance mode?")) return;
  $("ctrl-save-btn").disabled = true;
  try {
    const saved = await apiCall("admin/appConfig", {
      mode: "update",
      bookingEnabled: $("ctrl-booking-enabled").checked,
      maintenanceMode: maintenance,
      minVersionCode: Number($("ctrl-min-version").value) || 1,
      announcementText: $("ctrl-announcement").value.trim(),
    });
    $("ctrl-booking-enabled").checked = saved.bookingEnabled !== false;
    $("ctrl-maintenance-mode").checked = saved.maintenanceMode === true;
    $("ctrl-min-version").value = saved.minVersionCode ?? 1;
    $("ctrl-announcement").value = saved.announcementText ?? "";
    showToast("Global controls saved.");
  } catch (err) {
    showToast(err.message);
  } finally {
    $("ctrl-save-btn").disabled = false;
  }
});

$("role-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const email = $("role-email-input").value.trim().toLowerCase();
  const role = $("role-select").value;
  if (!email || !email.includes("@")) return;
  const label = role === "revoke" ? `REVOKE admin/staff access from ${email}` : `grant "${role}" access to ${email}`;
  if (!confirm(`Are you sure you want to ${label}?`)) return;
  const btn = $("role-save-btn");
  const status = $("role-status");
  btn.disabled = true;
  status.classList.add("hidden");
  try {
    const res = await apiCall("admin/setRole", { email, role });
    status.textContent = `Done! ${res.email || email} is now: ${res.role}. Have them sign out and back in to refresh their session.`;
    status.classList.remove("hidden", "error-text");
    showToast(`Updated role for ${res.email || email}`);
  } catch (err) {
    status.textContent = err.message || "Could not update role.";
    status.classList.remove("hidden");
    status.classList.add("error-text");
    showToast(err.message || "Could not update role.");
  } finally {
    btn.disabled = false;
  }
});
