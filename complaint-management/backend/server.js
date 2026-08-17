/**
 * Apartment / PG Complaint Management System — Backend API
 * Node.js + Express + a JSON file as the data store (no database required)
 *
 * Data lives in data/complaints.json on disk, so it survives server restarts
 * and travels with the project folder (e.g. if you zip it up and send it,
 * whatever complaints were saved at that moment go along with the zip).
 */

const express = require("express");
const fs = require("fs");
const path = require("path");

const app = express();
const PORT = process.env.PORT || 5050;

const DATA_DIR = path.join(__dirname, "data");
const DATA_FILE = path.join(DATA_DIR, "complaints.json");

// Owner PIN — protects "mark as done" and "delete" actions only.
// Change this to whatever 4-digit PIN you want. In a real deployment you'd
// set this via an environment variable instead of hardcoding it.
const OWNER_PIN = process.env.OWNER_PIN || "1234";

// Simple CORS middleware (no extra dependency required)
app.use((req, res, next) => {
  res.header("Access-Control-Allow-Origin", "*");
  res.header("Access-Control-Allow-Methods", "GET,POST,PUT,PATCH,DELETE,OPTIONS");
  res.header("Access-Control-Allow-Headers", "Content-Type, x-owner-pin");
  if (req.method === "OPTIONS") return res.sendStatus(204);
  next();
});

app.use(express.json());

// ---------------------------------------------------------------------------
// File-backed "database"
// complaints.json holds: { "nextId": <number>, "complaints": [ ... ] }
// ---------------------------------------------------------------------------

const CATEGORIES = [
  "Electricity",
  "Plumbing",
  "Water Supply",
  "Internet",
  "Housekeeping",
  "Maintenance",
  "Security",
  "Other",
];

const PRIORITIES = ["Low", "Medium", "High"];

const STATUSES = ["Open", "In Progress", "Resolved", "Cancelled"];

let complaints = [];
let nextId = 1;

function seedSamples() {
  return [
    {
      residentName: "Aditi Sharma",
      roomNumber: "B-204",
      contact: "9876543210",
      category: "Plumbing",
      description: "Kitchen sink is leaking continuously since morning.",
      priority: "High",
      status: "Open",
      additionalInfo: "Water is pooling near the cabinet.",
    },
    {
      residentName: "Rohan Mehta",
      roomNumber: "A-101",
      contact: "9123456780",
      category: "Internet",
      description: "Wi-Fi has been down in the whole wing since last night.",
      priority: "Medium",
      status: "In Progress",
      additionalInfo: "",
    },
    {
      residentName: "Priya Nair",
      roomNumber: "C-305",
      contact: "9988776655",
      category: "Housekeeping",
      description: "Common corridor on the 3rd floor has not been cleaned in 3 days.",
      priority: "Low",
      status: "Resolved",
      additionalInfo: "Reported earlier via warden too.",
    },
  ];
}

function createComplaintRecord(data) {
  const now = new Date().toISOString();
  return {
    id: nextId++,
    residentName: data.residentName,
    roomNumber: data.roomNumber,
    contact: data.contact,
    category: data.category,
    description: data.description,
    priority: data.priority || "Medium",
    status: data.status || "Open",
    additionalInfo: data.additionalInfo || "",
    createdAt: now,
    updatedAt: now,
    resolvedAt: data.status === "Resolved" ? now : null,
  };
}

// ---------------------------------------------------------------------------
// Persistence: load complaints.json on boot, save after every mutation
// ---------------------------------------------------------------------------

function loadData() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }

  if (!fs.existsSync(DATA_FILE)) {
    // First run ever: seed with sample complaints and write the file.
    complaints = [];
    nextId = 1;
    seedSamples().forEach((s) => complaints.push(createComplaintRecord(s)));
    saveData();
    console.log(`No existing data found — created ${DATA_FILE} with sample complaints.`);
    return;
  }

  try {
    const raw = fs.readFileSync(DATA_FILE, "utf-8");
    const parsed = JSON.parse(raw);
    complaints = Array.isArray(parsed.complaints) ? parsed.complaints : [];
    nextId = typeof parsed.nextId === "number" ? parsed.nextId : complaints.length + 1;
    console.log(`Loaded ${complaints.length} complaint(s) from ${DATA_FILE}.`);
  } catch (err) {
    console.error(`Failed to read ${DATA_FILE}, starting with an empty list.`, err.message);
    complaints = [];
    nextId = 1;
  }
}

function saveData() {
  const payload = { nextId, complaints };
  try {
    fs.writeFileSync(DATA_FILE, JSON.stringify(payload, null, 2), "utf-8");
  } catch (err) {
    console.error(`Failed to write ${DATA_FILE}:`, err.message);
  }
}

// ---------------------------------------------------------------------------
// Validation helpers
// ---------------------------------------------------------------------------

function validateComplaintPayload(body, { partial = false } = {}) {
  const errors = [];
  const required = [
    "residentName",
    "roomNumber",
    "contact",
    "category",
    "description",
  ];

  if (!partial) {
    required.forEach((field) => {
      if (
        body[field] === undefined ||
        body[field] === null ||
        String(body[field]).trim() === ""
      ) {
        errors.push(`'${field}' is required.`);
      }
    });
  }

  if (body.residentName !== undefined && String(body.residentName).trim().length > 0) {
    if (String(body.residentName).trim().length < 2) {
      errors.push("'residentName' must be at least 2 characters.");
    }
  }

  if (body.contact !== undefined && String(body.contact).trim().length > 0) {
    const contactStr = String(body.contact).trim();
    const phoneRegex = /^[0-9+\-\s]{7,15}$/;
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!phoneRegex.test(contactStr) && !emailRegex.test(contactStr)) {
      errors.push("'contact' must be a valid phone number or email address.");
    }
  }

  if (body.category !== undefined && String(body.category).trim().length > 0) {
    if (!CATEGORIES.includes(body.category)) {
      errors.push(`'category' must be one of: ${CATEGORIES.join(", ")}.`);
    }
  }

  if (body.description !== undefined && String(body.description).trim().length > 0) {
    if (String(body.description).trim().length < 5) {
      errors.push("'description' must be at least 5 characters.");
    }
  }

  if (body.priority !== undefined && body.priority !== "") {
    if (!PRIORITIES.includes(body.priority)) {
      errors.push(`'priority' must be one of: ${PRIORITIES.join(", ")}.`);
    }
  }

  if (body.status !== undefined && body.status !== "") {
    if (!STATUSES.includes(body.status)) {
      errors.push(`'status' must be one of: ${STATUSES.join(", ")}.`);
    }
  }

  return errors;
}

function findComplaintOr404(req, res) {
  const id = Number(req.params.id);
  if (Number.isNaN(id)) {
    res.status(400).json({ success: false, message: "Invalid complaint id." });
    return null;
  }
  const complaint = complaints.find((c) => c.id === id);
  if (!complaint) {
    res.status(404).json({ success: false, message: `Complaint with id ${id} not found.` });
    return null;
  }
  return complaint;
}

// ---------------------------------------------------------------------------
// Owner PIN protection
// Accepts the PIN either as a header (x-owner-pin) or in the JSON body ({pin}).
// Used to gate "mark as done" (status updates) and "delete" only — viewing
// and submitting complaints stays completely open to everyone.
// ---------------------------------------------------------------------------

function verifyOwnerPin(req, res, next) {
  const providedPin = req.header("x-owner-pin") || req.body?.pin;

  if (!providedPin) {
    return res.status(401).json({
      success: false,
      message: "Owner PIN required for this action.",
    });
  }

  if (String(providedPin) !== OWNER_PIN) {
    return res.status(401).json({
      success: false,
      message: "Incorrect owner PIN.",
    });
  }

  next();
}

// ---------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------

// Health check / metadata
app.get("/api/health", (req, res) => {
  res.status(200).json({ success: true, message: "API is running.", timestamp: new Date().toISOString() });
});

// Lookup lists for frontend dropdowns
app.get("/api/meta", (req, res) => {
  res.status(200).json({ success: true, categories: CATEGORIES, priorities: PRIORITIES, statuses: STATUSES });
});

// POST /api/verify-pin - check a PIN is correct, without changing any data.
// Used by the frontend to "unlock" owner actions (mark done / delete).
app.post("/api/verify-pin", (req, res) => {
  const { pin } = req.body;
  if (!pin) {
    return res.status(400).json({ success: false, message: "PIN is required." });
  }
  if (String(pin) !== OWNER_PIN) {
    return res.status(401).json({ success: false, message: "Incorrect owner PIN." });
  }
  res.status(200).json({ success: true, message: "PIN verified." });
});

// GET /api/complaints - list all, with search/filter/sort via query params
app.get("/api/complaints", (req, res) => {
  let result = [...complaints];
  const { search, category, status, priority, sortBy, order } = req.query;

  if (search) {
    const q = String(search).toLowerCase();
    result = result.filter(
      (c) =>
        c.residentName.toLowerCase().includes(q) ||
        c.roomNumber.toLowerCase().includes(q) ||
        c.description.toLowerCase().includes(q)
    );
  }

  if (category) {
    result = result.filter((c) => c.category.toLowerCase() === String(category).toLowerCase());
  }

  if (status) {
    result = result.filter((c) => c.status.toLowerCase() === String(status).toLowerCase());
  }

  if (priority) {
    result = result.filter((c) => c.priority.toLowerCase() === String(priority).toLowerCase());
  }

  const sortField = sortBy || "createdAt";
  const sortOrder = order === "asc" ? 1 : -1;
  result.sort((a, b) => {
    if (a[sortField] < b[sortField]) return -1 * sortOrder;
    if (a[sortField] > b[sortField]) return 1 * sortOrder;
    return 0;
  });

  res.status(200).json({ success: true, count: result.length, data: result });
});

// GET /api/complaints/:id - single complaint
app.get("/api/complaints/:id", (req, res) => {
  const complaint = findComplaintOr404(req, res);
  if (!complaint) return;
  res.status(200).json({ success: true, data: complaint });
});

// POST /api/complaints - create a new complaint
app.post("/api/complaints", (req, res) => {
  const errors = validateComplaintPayload(req.body);
  if (errors.length > 0) {
    return res.status(400).json({ success: false, message: "Validation failed.", errors });
  }
  const complaint = createComplaintRecord(req.body);
  complaints.push(complaint);
  saveData();
  res.status(201).json({ success: true, message: "Complaint submitted successfully.", data: complaint });
});

// PUT /api/complaints/:id - update an existing complaint (full/partial fields)
app.put("/api/complaints/:id", (req, res) => {
  const complaint = findComplaintOr404(req, res);
  if (!complaint) return;

  const errors = validateComplaintPayload(req.body, { partial: true });
  if (errors.length > 0) {
    return res.status(400).json({ success: false, message: "Validation failed.", errors });
  }

  const editableFields = [
    "residentName",
    "roomNumber",
    "contact",
    "category",
    "description",
    "priority",
    "status",
    "additionalInfo",
  ];
  editableFields.forEach((field) => {
    if (req.body[field] !== undefined) {
      complaint[field] = req.body[field];
    }
  });
  complaint.updatedAt = new Date().toISOString();
  saveData();

  res.status(200).json({ success: true, message: "Complaint updated successfully.", data: complaint });
});

// PATCH /api/complaints/:id/status - update only status (owner action, PIN-protected)
app.patch("/api/complaints/:id/status", verifyOwnerPin, (req, res) => {
  const complaint = findComplaintOr404(req, res);
  if (!complaint) return;

  const { status } = req.body;
  if (!status || !STATUSES.includes(status)) {
    return res.status(400).json({
      success: false,
      message: `'status' is required and must be one of: ${STATUSES.join(", ")}.`,
    });
  }

  complaint.status = status;
  complaint.resolvedAt = status === "Resolved" ? new Date().toISOString() : null;
  complaint.updatedAt = new Date().toISOString();
  saveData();
  res.status(200).json({ success: true, message: "Status updated successfully.", data: complaint });
});

// DELETE /api/complaints/:id - cancel/delete a complaint (owner action, PIN-protected)
app.delete("/api/complaints/:id", verifyOwnerPin, (req, res) => {
  const id = Number(req.params.id);
  const index = complaints.findIndex((c) => c.id === id);
  if (index === -1) {
    return res.status(404).json({ success: false, message: `Complaint with id ${id} not found.` });
  }
  const [removed] = complaints.splice(index, 1);
  saveData();
  res.status(200).json({ success: true, message: "Complaint deleted successfully.", data: removed });
});

// ---------------------------------------------------------------------------
// Fallback handlers
// ---------------------------------------------------------------------------

app.use("/api", (req, res) => {
  res.status(404).json({ success: false, message: "API route not found." });
});

app.use((err, req, res, next) => {
  console.error(err.stack);
  res.status(500).json({ success: false, message: "Internal server error." });
});

loadData();

app.listen(PORT, () => {
  console.log(`Complaint Management API running at http://localhost:${PORT}`);
  console.log(`Data file: ${DATA_FILE}`);
});
