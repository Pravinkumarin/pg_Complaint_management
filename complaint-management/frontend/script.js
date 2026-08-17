// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------
const API_BASE = "http://localhost:5050/api";

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------
let allComplaints = [];
let metaLoaded = false;
let editingId = null;
let pendingDeleteId = null;

// Owner mode: unlocked with a 4-digit PIN, kept only for this browser tab's
// session (cleared when the tab is closed). Anyone can view/submit
// complaints without it — it only gates "mark as done" and "delete".
let ownerPin = sessionStorage.getItem("ownerPin") || null;
let pendingOwnerAction = null; // function to run once the PIN is verified

// ---------------------------------------------------------------------------
// DOM references
// ---------------------------------------------------------------------------
const form = document.getElementById("complaint-form");
const submitBtn = document.getElementById("submit-btn");
const cancelEditBtn = document.getElementById("cancel-edit-btn");
const complaintIdField = document.getElementById("complaint-id");

const fields = {
  residentName: document.getElementById("residentName"),
  roomNumber: document.getElementById("roomNumber"),
  contact: document.getElementById("contact"),
  category: document.getElementById("category"),
  priority: document.getElementById("priority"),
  description: document.getElementById("description"),
  additionalInfo: document.getElementById("additionalInfo"),
};

const searchInput = document.getElementById("search-input");
const filterCategory = document.getElementById("filter-category");
const filterStatus = document.getElementById("filter-status");
const filterPriority = document.getElementById("filter-priority");
const sortSelect = document.getElementById("sort-select");
const resetFiltersBtn = document.getElementById("reset-filters-btn");

const listEl = document.getElementById("complaint-list");
const loadingState = document.getElementById("loading-state");
const emptyState = document.getElementById("empty-state");
const resultsCount = document.getElementById("results-count");

const toastEl = document.getElementById("toast");

const detailsModal = document.getElementById("details-modal");
const modalBody = document.getElementById("modal-body");
const modalCloseBtn = document.getElementById("modal-close-btn");

const confirmModal = document.getElementById("confirm-modal");
const confirmDeleteBtn = document.getElementById("confirm-delete-btn");
const confirmCancelBtn = document.getElementById("confirm-cancel-btn");

const ownerToggleBtn = document.getElementById("owner-toggle-btn");
const ownerToggleIcon = document.getElementById("owner-toggle-icon");
const ownerToggleLabel = document.getElementById("owner-toggle-label");

const pinModal = document.getElementById("pin-modal");
const pinForm = document.getElementById("pin-form");
const pinInput = document.getElementById("pin-input");
const pinError = document.getElementById("pin-error");
const pinCancelBtn = document.getElementById("pin-cancel-btn");
const pinModalTitle = document.getElementById("pin-modal-title");
const pinModalSubtitle = document.getElementById("pin-modal-subtitle");

// ---------------------------------------------------------------------------
// Utility: toast feedback
// ---------------------------------------------------------------------------
let toastTimer = null;
function showToast(message, type = "success") {
  toastEl.textContent = message;
  toastEl.className = `toast show ${type}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toastEl.classList.remove("show");
  }, 3200);
}

// ---------------------------------------------------------------------------
// Owner mode: unlock/lock, PIN modal
// ---------------------------------------------------------------------------
function isOwnerUnlocked() {
  return !!ownerPin;
}

function updateOwnerToggleUI() {
  if (isOwnerUnlocked()) {
    ownerToggleBtn.classList.add("unlocked");
    ownerToggleIcon.textContent = "🔓";
    ownerToggleLabel.textContent = "Owner Mode: ON";
  } else {
    ownerToggleBtn.classList.remove("unlocked");
    ownerToggleIcon.textContent = "🔒";
    ownerToggleLabel.textContent = "Owner Login";
  }
}

function lockOwnerMode() {
  ownerPin = null;
  sessionStorage.removeItem("ownerPin");
  updateOwnerToggleUI();
}

function openPinModal(subtitle, onVerified) {
  pendingOwnerAction = onVerified;
  pinModalSubtitle.textContent =
    subtitle || "Enter the 4-digit owner PIN to mark complaints done or delete them.";
  pinInput.value = "";
  pinError.textContent = "";
  pinModal.hidden = false;
  pinInput.focus();
}

function closePinModal() {
  pinModal.hidden = true;
  pendingOwnerAction = null;
}

ownerToggleBtn.addEventListener("click", () => {
  if (isOwnerUnlocked()) {
    lockOwnerMode();
    showToast("Owner mode locked.", "success");
    renderComplaints(allComplaints); // refresh action buttons on cards
  } else {
    openPinModal("Enter the 4-digit owner PIN to unlock owner actions.", () => {
      showToast("Owner mode unlocked.", "success");
      renderComplaints(allComplaints);
    });
  }
});

pinCancelBtn.addEventListener("click", closePinModal);
pinModal.addEventListener("click", (e) => {
  if (e.target === pinModal) closePinModal();
});

pinInput.addEventListener("input", () => {
  pinInput.value = pinInput.value.replace(/\D/g, "").slice(0, 4);
});

pinForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const candidate = pinInput.value.trim();

  if (!/^\d{4}$/.test(candidate)) {
    pinError.textContent = "PIN must be exactly 4 digits.";
    return;
  }

  try {
    await fetch(`${API_BASE}/verify-pin`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pin: candidate }),
    }).then(async (res) => {
      const body = await res.json();
      if (!res.ok) throw new Error(body.message || "Incorrect PIN.");
    });

    ownerPin = candidate;
    sessionStorage.setItem("ownerPin", candidate);
    updateOwnerToggleUI();

    const action = pendingOwnerAction;
    closePinModal();
    if (action) action();
  } catch (err) {
    pinError.textContent = err.message;
  }
});

// ---------------------------------------------------------------------------
// Owner-protected action wrapper
// Tries the action; if the API says a PIN is needed/wrong (401), it opens
// the PIN modal, and retries the same action once the PIN checks out.
// ---------------------------------------------------------------------------
async function performOwnerAction(actionFn, promptMessage) {
  try {
    await actionFn();
    return true;
  } catch (err) {
    if (/pin/i.test(err.message)) {
      return new Promise((resolve) => {
        openPinModal(promptMessage, async () => {
          try {
            await actionFn();
            resolve(true);
          } catch (err2) {
            showToast(err2.message, "error");
            resolve(false);
          }
        });
      });
    }
    showToast(err.message, "error");
    return false;
  }
}

async function requestMarkDone(id) {
  const ok = await performOwnerAction(
    () =>
      apiRequest(`/complaints/${id}/status`, {
        method: "PATCH",
        body: JSON.stringify({ status: "Resolved" }),
      }),
    "Enter the 4-digit owner PIN to mark this complaint as done."
  );
  if (ok) {
    showToast("Complaint marked as done.", "success");
    await loadComplaints();
  }
}

// ---------------------------------------------------------------------------
// API helper
// ---------------------------------------------------------------------------
async function apiRequest(path, options = {}, _isRetry = false) {
  const method = (options.method || "GET").toUpperCase();
  const isSafeToRetry = method === "GET"; // never auto-retry POST/PUT/PATCH/DELETE

  let response;
  try {
    response = await fetch(`${API_BASE}${path}`, {
      headers: {
        "Content-Type": "application/json",
        ...(ownerPin ? { "x-owner-pin": ownerPin } : {}),
      },
      ...options,
    });
  } catch (networkErr) {
    // The very first GET on page load can occasionally race a backend
    // that's mid-restart (e.g. right after saving a file). Silently retry
    // once, half a second later, before bothering the user with an error.
    // Only done for GET — retrying a POST/DELETE could risk a duplicate
    // action if the original request actually reached the server.
    if (isSafeToRetry && !_isRetry) {
      await new Promise((resolve) => setTimeout(resolve, 600));
      return apiRequest(path, options, true);
    }
    throw new Error(
      "Could not reach the server. Make sure the backend is running on http://localhost:5050."
    );
  }

  let payload = null;
  try {
    payload = await response.json();
  } catch (_) {
    // no JSON body
  }

  if (response.status === 401) {
    // Owner PIN missing/incorrect for this action — clear any stale PIN
    // and let the caller re-prompt.
    lockOwnerMode();
    const msg = (payload && payload.message) || "Owner PIN required for this action.";
    throw new Error(msg);
  }

  if (!response.ok) {
    const msg =
      (payload && (payload.message || (payload.errors && payload.errors.join(" ")))) ||
      `Request failed with status ${response.status}`;
    throw new Error(msg);
  }

  return payload;
}

// ---------------------------------------------------------------------------
// Load metadata (categories/statuses/priorities) into selects
// ---------------------------------------------------------------------------
async function loadMeta() {
  try {
    const res = await apiRequest("/meta");
    const { categories, statuses } = res;

    populateSelect(fields.category, categories, "Select a category");
    populateSelect(filterCategory, categories, "All Categories", true);
    populateSelect(filterStatus, statuses, "All Statuses", true);

    metaLoaded = true;
  } catch (err) {
    showToast(err.message, "error");
  }
}

function populateSelect(selectEl, values, placeholder, keepExisting = false) {
  if (!keepExisting) selectEl.innerHTML = "";
  const placeholderOption = document.createElement("option");
  placeholderOption.value = "";
  placeholderOption.textContent = placeholder;
  if (selectEl.options.length === 0) selectEl.appendChild(placeholderOption);

  values.forEach((val) => {
    const opt = document.createElement("option");
    opt.value = val;
    opt.textContent = val;
    selectEl.appendChild(opt);
  });
}

// ---------------------------------------------------------------------------
// Load & render complaints
// ---------------------------------------------------------------------------
async function loadComplaints() {
  loadingState.hidden = false;
  emptyState.hidden = true;
  listEl.innerHTML = "";

  try {
    const params = new URLSearchParams();
    if (searchInput.value.trim()) params.set("search", searchInput.value.trim());
    if (filterCategory.value) params.set("category", filterCategory.value);
    if (filterStatus.value) params.set("status", filterStatus.value);
    if (filterPriority.value) params.set("priority", filterPriority.value);

    const [sortBy, order] = sortSelect.value.split("-");
    params.set("sortBy", sortBy);
    params.set("order", order);

    const res = await apiRequest(`/complaints?${params.toString()}`);
    allComplaints = res.data;
    renderComplaints(allComplaints);
  } catch (err) {
    showToast(err.message, "error");
    emptyState.hidden = false;
    emptyState.textContent = "Unable to load complaints. " + err.message;
  } finally {
    loadingState.hidden = true;
  }
}

function renderComplaints(complaints) {
  listEl.innerHTML = "";
  resultsCount.textContent = `${complaints.length} complaint${complaints.length === 1 ? "" : "s"}`;

  if (complaints.length === 0) {
    emptyState.hidden = false;
    emptyState.textContent = "No complaints found. Try adjusting your filters, or submit a new one above.";
    return;
  }
  emptyState.hidden = true;

  const fragment = document.createDocumentFragment();
  complaints.forEach((c) => fragment.appendChild(buildComplaintCard(c)));
  listEl.appendChild(fragment);
}

function buildComplaintCard(c) {
  const card = document.createElement("article");
  card.className = "complaint-card";
  card.dataset.priority = c.priority;
  card.dataset.id = c.id;

  const statusClass = `status-${c.status.replace(/\s+/g, "-")}`;
  const isDone = c.status === "Resolved";

  card.innerHTML = `
    <div class="card-top-row">
      <span class="card-category">${escapeHtml(c.category)}</span>
      <span class="card-room">${escapeHtml(c.roomNumber)}</span>
    </div>
    <p class="card-desc">${escapeHtml(c.description)}</p>
    <div class="card-meta-row">
      <span class="status-badge ${statusClass}">${escapeHtml(c.status)}</span>
      <span>${formatDate(c.createdAt)}</span>
    </div>
    ${
      isDone && c.resolvedAt
        ? `<div class="resolved-date">✓ Marked done on ${formatDate(c.resolvedAt)}</div>`
        : ""
    }
    <div class="card-actions">
      <button class="btn btn-ghost btn-sm" data-action="view">View</button>
      <button class="btn btn-ghost btn-sm" data-action="edit">Edit</button>
      ${
        !isDone
          ? `<button class="btn btn-ghost btn-sm" data-action="mark-done">Mark Done</button>`
          : ""
      }
      <button class="btn btn-danger btn-sm" data-action="delete">Cancel</button>
    </div>
  `;

  card.querySelector('[data-action="view"]').addEventListener("click", () => openDetails(c.id));
  card.querySelector('[data-action="edit"]').addEventListener("click", () => startEdit(c.id));
  card.querySelector('[data-action="delete"]').addEventListener("click", () => askDelete(c.id));
  const markDoneBtn = card.querySelector('[data-action="mark-done"]');
  if (markDoneBtn) markDoneBtn.addEventListener("click", () => requestMarkDone(c.id));

  return card;
}

function formatDate(iso) {
  const d = new Date(iso);
  return d.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

function escapeHtml(str) {
  const div = document.createElement("div");
  div.textContent = str ?? "";
  return div.innerHTML;
}

// ---------------------------------------------------------------------------
// Form validation (client-side)
// ---------------------------------------------------------------------------
function clearFieldErrors() {
  document.querySelectorAll(".error-text").forEach((el) => (el.textContent = ""));
  Object.values(fields).forEach((el) => el.classList.remove("invalid"));
}

function setFieldError(fieldName, message) {
  const errorEl = document.querySelector(`[data-error-for="${fieldName}"]`);
  if (errorEl) errorEl.textContent = message;
  if (fields[fieldName]) fields[fieldName].classList.add("invalid");
}

function validateForm() {
  clearFieldErrors();
  let isValid = true;

  const name = fields.residentName.value.trim();
  if (!name) {
    setFieldError("residentName", "Resident name is required.");
    isValid = false;
  } else if (name.length < 2) {
    setFieldError("residentName", "Name must be at least 2 characters.");
    isValid = false;
  }

  const room = fields.roomNumber.value.trim();
  if (!room) {
    setFieldError("roomNumber", "Room/flat number is required.");
    isValid = false;
  }

  const contact = fields.contact.value.trim();
  const phoneRegex = /^[0-9+\-\s]{7,15}$/;
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  if (!contact) {
    setFieldError("contact", "Contact information is required.");
    isValid = false;
  } else if (!phoneRegex.test(contact) && !emailRegex.test(contact)) {
    setFieldError("contact", "Enter a valid phone number or email.");
    isValid = false;
  }

  if (!fields.category.value) {
    setFieldError("category", "Please select a category.");
    isValid = false;
  }

  const description = fields.description.value.trim();
  if (!description) {
    setFieldError("description", "Please describe the issue.");
    isValid = false;
  } else if (description.length < 5) {
    setFieldError("description", "Description must be at least 5 characters.");
    isValid = false;
  }

  return isValid;
}

// Live validation on blur
Object.entries(fields).forEach(([name, el]) => {
  if (["residentName", "roomNumber", "contact", "category", "description"].includes(name)) {
    el.addEventListener("blur", () => {
      if (form.dataset.submitted === "true") validateForm();
    });
  }
});

// ---------------------------------------------------------------------------
// Form submit (create or update)
// ---------------------------------------------------------------------------
form.addEventListener("submit", async (e) => {
  e.preventDefault();
  form.dataset.submitted = "true";

  if (!validateForm()) {
    showToast("Please fix the highlighted fields.", "error");
    return;
  }

  const payload = {
    residentName: fields.residentName.value.trim(),
    roomNumber: fields.roomNumber.value.trim(),
    contact: fields.contact.value.trim(),
    category: fields.category.value,
    priority: fields.priority.value,
    description: fields.description.value.trim(),
    additionalInfo: fields.additionalInfo.value.trim(),
  };

  submitBtn.disabled = true;
  submitBtn.textContent = editingId ? "Saving..." : "Submitting...";

  try {
    if (editingId) {
      await apiRequest(`/complaints/${editingId}`, {
        method: "PUT",
        body: JSON.stringify(payload),
      });
      showToast("Complaint updated successfully.", "success");
    } else {
      await apiRequest("/complaints", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      showToast("Complaint submitted successfully.", "success");
    }
    resetForm();
    await loadComplaints();
  } catch (err) {
    showToast(err.message, "error");
  } finally {
    submitBtn.disabled = false;
    submitBtn.textContent = editingId ? "Save Changes" : "Submit Complaint";
  }
});

function resetForm() {
  form.reset();
  fields.priority.value = "Medium";
  complaintIdField.value = "";
  editingId = null;
  form.dataset.submitted = "false";
  clearFieldErrors();
  submitBtn.textContent = "Submit Complaint";
  cancelEditBtn.hidden = true;
}

cancelEditBtn.addEventListener("click", () => {
  resetForm();
  showToast("Edit cancelled.", "success");
});

// ---------------------------------------------------------------------------
// Edit flow
// ---------------------------------------------------------------------------
function startEdit(id) {
  const c = allComplaints.find((item) => item.id === id);
  if (!c) return;

  editingId = id;
  complaintIdField.value = id;
  fields.residentName.value = c.residentName;
  fields.roomNumber.value = c.roomNumber;
  fields.contact.value = c.contact;
  fields.category.value = c.category;
  fields.priority.value = c.priority;
  fields.description.value = c.description;
  fields.additionalInfo.value = c.additionalInfo || "";

  submitBtn.textContent = "Save Changes";
  cancelEditBtn.hidden = false;
  clearFieldErrors();

  document.getElementById("form-card").scrollIntoView({ behavior: "smooth", block: "start" });
}

// ---------------------------------------------------------------------------
// Details modal
// ---------------------------------------------------------------------------
function openDetails(id) {
  const c = allComplaints.find((item) => item.id === id);
  if (!c) return;

  modalBody.innerHTML = `
    <h3 class="detail-title">${escapeHtml(c.category)}</h3>
    <p style="color:var(--slate-600); margin-top:0; font-size:13px;">Complaint #${c.id}</p>

    <div class="detail-row"><span>Resident</span><span>${escapeHtml(c.residentName)}</span></div>
    <div class="detail-row"><span>Room / Flat</span><span>${escapeHtml(c.roomNumber)}</span></div>
    <div class="detail-row"><span>Contact</span><span>${escapeHtml(c.contact)}</span></div>
    <div class="detail-row"><span>Priority</span><span>${escapeHtml(c.priority)}</span></div>
    <div class="detail-row"><span>Status</span><span>${escapeHtml(c.status)}</span></div>
    <div class="detail-row"><span>Submitted</span><span>${formatDate(c.createdAt)}</span></div>
    <div class="detail-row"><span>Last Updated</span><span>${formatDate(c.updatedAt)}</span></div>
    ${
      c.resolvedAt
        ? `<div class="detail-row"><span>Marked Done On</span><span>${formatDate(c.resolvedAt)}</span></div>`
        : ""
    }
    <div class="detail-row" style="flex-direction:column; align-items:flex-start;">
      <span>Description</span>
      <span style="text-align:left; max-width:100%; margin-top:6px; font-weight:400;">${escapeHtml(c.description)}</span>
    </div>
    ${
      c.additionalInfo
        ? `<div class="detail-row" style="flex-direction:column; align-items:flex-start;">
            <span>Additional Info</span>
            <span style="text-align:left; max-width:100%; margin-top:6px; font-weight:400;">${escapeHtml(c.additionalInfo)}</span>
          </div>`
        : ""
    }

    <div class="status-update-row">
      <select id="status-update-select">
        ${["Open", "In Progress", "Resolved", "Cancelled"]
          .map((s) => `<option value="${s}" ${s === c.status ? "selected" : ""}>${s}</option>`)
          .join("")}
      </select>
      <button class="btn btn-primary btn-sm" id="status-update-btn">Update Status</button>
    </div>
    <p class="locked-hint">🔒 Changing status requires the owner PIN.</p>
  `;

  document.getElementById("status-update-btn").addEventListener("click", () => updateStatus(c.id));

  detailsModal.hidden = false;
}

async function updateStatus(id) {
  const select = document.getElementById("status-update-select");
  const newStatus = select.value;

  const ok = await performOwnerAction(
    () =>
      apiRequest(`/complaints/${id}/status`, {
        method: "PATCH",
        body: JSON.stringify({ status: newStatus }),
      }),
    "Enter the 4-digit owner PIN to update this complaint's status."
  );

  if (ok) {
    showToast("Status updated successfully.", "success");
    detailsModal.hidden = true;
    await loadComplaints();
  }
}

modalCloseBtn.addEventListener("click", () => (detailsModal.hidden = true));
detailsModal.addEventListener("click", (e) => {
  if (e.target === detailsModal) detailsModal.hidden = true;
});

// ---------------------------------------------------------------------------
// Delete flow
// ---------------------------------------------------------------------------
function askDelete(id) {
  pendingDeleteId = id;
  confirmModal.hidden = false;
}

confirmCancelBtn.addEventListener("click", () => {
  pendingDeleteId = null;
  confirmModal.hidden = true;
});

confirmDeleteBtn.addEventListener("click", async () => {
  if (pendingDeleteId == null) return;
  const idToDelete = pendingDeleteId;
  confirmModal.hidden = true;

  const ok = await performOwnerAction(
    () => apiRequest(`/complaints/${idToDelete}`, { method: "DELETE" }),
    "Enter the 4-digit owner PIN to delete this complaint."
  );

  if (ok) {
    showToast("Complaint deleted successfully.", "success");
    if (editingId === idToDelete) resetForm();
    await loadComplaints();
  }
  pendingDeleteId = null;
});

confirmModal.addEventListener("click", (e) => {
  if (e.target === confirmModal) {
    confirmModal.hidden = true;
    pendingDeleteId = null;
  }
});

// ---------------------------------------------------------------------------
// Filters
// ---------------------------------------------------------------------------
let searchDebounce = null;
searchInput.addEventListener("input", () => {
  clearTimeout(searchDebounce);
  searchDebounce = setTimeout(loadComplaints, 300);
});
[filterCategory, filterStatus, filterPriority, sortSelect].forEach((el) =>
  el.addEventListener("change", loadComplaints)
);

resetFiltersBtn.addEventListener("click", () => {
  searchInput.value = "";
  filterCategory.value = "";
  filterStatus.value = "";
  filterPriority.value = "";
  sortSelect.value = "createdAt-desc";
  loadComplaints();
});

// Populate priority filter statically (fixed small set)
populateSelect(filterPriority, ["Low", "Medium", "High"], "All Priorities", true);

// ---------------------------------------------------------------------------
// Keyboard: close modals with Escape
// ---------------------------------------------------------------------------
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    detailsModal.hidden = true;
    confirmModal.hidden = true;
    closePinModal();
  }
});

// ---------------------------------------------------------------------------
// Init
// ---------------------------------------------------------------------------
(async function init() {
  updateOwnerToggleUI();
  await loadMeta();
  await loadComplaints();
})();
