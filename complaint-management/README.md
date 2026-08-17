# Nestly — Apartment / PG Complaint Management System

A full-stack capstone project for **Problem Statement 4: Apartment / PG Complaint Management**.
Residents can submit complaints (electricity, plumbing, water, internet, housekeeping, maintenance,
security, etc.), track their status, search/filter them, edit them, and cancel them. The backend
exposes a REST API backed by a **JSON file on disk** (`backend/data/complaints.json`) rather than a
database — satisfying the assessment's "database is not mandatory" rule, while still **persisting
across server restarts** and traveling with the project if you zip/share the folder.

```
complaint-management/
├── backend/
│   ├── server.js           # Express app + REST API + file-backed store
│   ├── package.json
│   ├── api-tests.sh         # curl script for API testing evidence
│   └── data/
│       └── complaints.json  # ← the actual data lives here (auto-created/updated)
├── frontend/
│   ├── index.html            # Structure (form, list, filters, modals)
│   ├── style.css             # Flexbox layout, responsive design
│   └── script.js             # fetch() calls, DOM rendering, validation, events
└── README.md
```

### How persistence works

- On every **create / update / status change / delete**, the server rewrites
  `backend/data/complaints.json` with the current full list.
- On **boot**, the server reads that file back in — so stopping and restarting
  `npm start` does **not** lose your data (unlike a pure in-memory array).
- If the file doesn't exist yet (first run), the server creates it and seeds it
  with 3 sample complaints automatically.
- **Sharing the zip**: because the data file lives inside the project folder,
  whatever complaints existed in `complaints.json` at the moment you zipped
  the project are included and visible to whoever unzips it and runs the
  server. This is a **snapshot**, not a live sync — if you and a friend both
  run your own copies afterward, you're each editing your own local file
  again from that point on (see "Multi-user / shared access" below).

## 1. Setup Instructions

### Prerequisites
- [Node.js](https://nodejs.org/) v18+ and npm installed.

### Backend

```bash
cd backend
npm install
npm start
```

The API starts on **http://localhost:5000**. It seeds itself with 3 sample complaints on boot
(data resets whenever the server restarts, since it's stored in memory).

Health check: open `http://localhost:5000/api/health` in a browser — you should see
`{"success":true,"message":"API is running.", ...}`.

### Frontend

The frontend is plain HTML/CSS/JS — no build step. With the backend running on port 5000, simply
open `frontend/index.html` directly in a browser, **or** serve it with any static server, e.g.:

```bash
cd frontend
npx serve .
# or: python3 -m http.server 5500
```

The frontend calls the API at `http://localhost:5000/api` (see the `API_BASE` constant at the top
of `script.js` — change it if you deploy the backend elsewhere).

### Running the API tests (evidence)

With the server running, in a second terminal:

```bash
cd backend
bash api-tests.sh
```

This exercises every endpoint (health check, create, list, get-by-id, update, patch status,
search/filter, delete, and the validation/404 error paths) and prints the JSON responses —
take a screenshot of this output, or import the endpoints below into Postman/Insomnia.

## 2. API Reference

Base URL: `http://localhost:5000/api`

| Method | Endpoint                        | Description                              |
|--------|----------------------------------|-------------------------------------------|
| GET    | `/health`                        | API health check                          |
| GET    | `/meta`                          | Valid categories / priorities / statuses  |
| GET    | `/complaints`                    | List complaints (supports query params below) |
| GET    | `/complaints/:id`                | Get a single complaint                    |
| POST   | `/complaints`                    | Create a new complaint                    |
| PUT    | `/complaints/:id`                | Update an existing complaint (any field)  |
| PATCH  | `/complaints/:id/status`         | Update only the status                    |
| DELETE | `/complaints/:id`                | Delete/cancel a complaint                 |

**Query params on `GET /complaints`:** `search`, `category`, `status`, `priority`, `sortBy`
(`createdAt`\|`priority`\|...), `order` (`asc`\|`desc`).

**Complaint object shape:**
```json
{
  "id": 1,
  "residentName": "Aditi Sharma",
  "roomNumber": "B-204",
  "contact": "9876543210",
  "category": "Plumbing",
  "description": "Kitchen sink is leaking continuously since morning.",
  "priority": "High",
  "status": "Open",
  "additionalInfo": "Water is pooling near the cabinet.",
  "createdAt": "2026-08-15T10:00:00.000Z",
  "updatedAt": "2026-08-15T10:00:00.000Z"
}
```

**Validation & status codes:**
- `201` — complaint created
- `200` — successful read/update/delete
- `400` — validation failure (missing/invalid fields) — response includes an `errors` array
- `404` — complaint id not found, or unknown API route
- `500` — unexpected server error (caught by a global error-handling middleware)

## 3. Owner PIN Protection (Access Control)

Anyone can **view** the complaint list and **submit** or **edit** a complaint — no login needed,
matching how residents would actually use this. But **marking a complaint as done** and
**deleting** a complaint are gated behind a 4-digit **owner PIN**, since those are actions a
warden/PG owner should control, not any random visitor.

- Default PIN: **`1234`** — set in `backend/server.js` (`OWNER_PIN` constant), or override it with
  an environment variable: `OWNER_PIN=5678 npm start`.
- Click **"Owner Login"** in the top-right of the header, enter the PIN, and you're unlocked for
  the rest of that browser tab's session (stored in `sessionStorage`, cleared when the tab closes).
- You don't have to unlock ahead of time — if you click **"Mark Done"**, **"Cancel"** (delete), or
  try to change status from the details modal while locked, the app will prompt for the PIN right
  then, and retries the action automatically once it's correct.
- The backend independently re-checks the PIN on every `PATCH /complaints/:id/status` and
  `DELETE /complaints/:id` request — the frontend gate is just for UX; the API is the real
  enforcement point (returns `401 Unauthorized` if the PIN is missing or wrong).
- When a complaint's status is set to **"Resolved"**, the server stamps a `resolvedAt` timestamp;
  the frontend shows this as **"✓ Marked done on [date]"** on the card and in the details modal.

**Note on security level:** this is intentionally simple (a shared PIN, no per-user accounts, no
hashing/encryption) — appropriate for a bootcamp screening assessment demonstrating Express
middleware and conditional logic, not production-grade auth. A real deployment would want proper
accounts (e.g. JWT + bcrypt-hashed passwords per admin user).

## 4. Implementation Notes / Design Decisions

Since the problem statement leaves several details open-ended, here's what was decided and why:

- **Storage:** a single in-memory array (`complaints`) inside `server.js`, as permitted by the
  assessment. Data resets on server restart — acceptable for a screening assessment; the API layer
  is written so it could be swapped for a real database later without changing route logic much.
- **Complaint fields:** resident name, room/flat number, contact (phone *or* email, validated with
  a regex), category (fixed enum), free-text description, priority (Low/Medium/High), status
  (Open/In Progress/Resolved/Cancelled), optional additional info, plus server-generated
  `id`, `createdAt`, `updatedAt`.
- **Status vs. general update:** a dedicated `PATCH /complaints/:id/status` endpoint was added
  alongside the general `PUT` so the "track/update status" requirement has a clear, minimal
  single-purpose action (mirrors how a resident/admin would just move a ticket forward), while
  `PUT` still allows editing any field (e.g. fixing a typo in the description).
  the same is also possible entirely through `PUT`.
- **Search/filter:** implemented server-side via query parameters (`search`, `category`, `status`,
  `priority`, `sortBy`, `order`) rather than only client-side, to demonstrate REST query handling;
  the frontend debounces the search input (300ms) before calling the API.
- **Validation:** duplicated intentionally on both sides — the frontend blocks obviously bad input
  before it's sent (fast feedback, inline error text under each field), and the backend
  re-validates independently (never trusts the client), returning a `400` with a list of specific
  error messages.
- **Delete vs. cancel:** the brief says "delete/cancel where appropriate" — implemented as a real
  `DELETE`, with a confirmation modal on the frontend to prevent accidental clicks. `Cancelled` is
  also available as a status (via PATCH) for a resident who wants a record kept but marked closed.
  Both options exist.
- **Feedback:** a toast notification system (top-right) confirms every success/error, and a modal
  shows full complaint details plus an inline status updater — avoiding page reloads throughout.
- **Frontend architecture:** deliberately vanilla HTML/CSS/JS (no framework) per the bootcamp's
  stated focus (DOM manipulation, events, Flexbox), using `fetch()` against the REST API,
  client-side state (`allComplaints`) refreshed after every mutation, and `escapeHtml()` on all
  rendered user input to avoid basic HTML injection when rendering complaint cards/details.
- **Responsive design:** Flexbox-based grid of complaint cards that reflow from a 3-column layout
  down to a single column on narrow screens; the form and filter bar also stack vertically on
  mobile (see the `@media (max-width: 640px)` block in `style.css`).

## 5. Manual Test Checklist (also see `api-tests.sh`)

- [x] Submit a complaint with valid data → success toast, appears in the list.
- [x] Submit with empty/invalid fields → inline errors shown, nothing sent to server.
- [x] Submit with a bad contact (e.g. `"abc"`) → rejected both client- and server-side.
- [x] Search by resident name / room number / description keyword.
- [x] Filter by category, status, and priority independently and combined.
- [x] Sort by newest/oldest/priority.
- [x] Click "View" → modal shows full details.
- [x] Click "Edit" → form pre-fills, "Save Changes" updates via `PUT` (no PIN needed).
- [x] Click "Mark Done" while locked → PIN prompt appears → correct PIN → status becomes
      "Resolved" and a "Marked done on [date]" line appears.
- [x] Click "Cancel" (delete) while locked → confirm modal → PIN prompt → correct PIN → removed.
- [x] Try the PIN flow with a wrong PIN → inline error, action does not go through.
- [x] Click "Owner Login", unlock once → subsequent Mark Done/Delete clicks don't re-prompt in the
      same tab session.
- [x] Backend restart → data persists from `complaints.json` (not lost, unlike a pure in-memory store).

## 6. Screenshots / API Testing Evidence

Add screenshots here after running the app locally, e.g.:
- Complaint submission form (empty + with validation errors)
- Complaint list with filters applied, including a "Marked done on [date]" card
- Complaint details modal
- The PIN unlock modal, and a `401` response for a wrong/missing PIN
- Terminal output of `bash api-tests.sh`
- Postman/Insomnia collection run (optional, if used instead of curl)
