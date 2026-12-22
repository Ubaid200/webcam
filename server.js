const express = require("express");
const cors = require("cors");
const crypto = require("crypto");
const path = require("path");

const app = express();
const viewerApp = express();

app.use(cors());
app.use(express.json({ limit: "1mb" }));
app.use(express.static(path.join(__dirname, "public")));

viewerApp.use(express.static(path.join(__dirname, "viewer")));

const state = {
  senderReady: false,
  viewerId: null,
  senderInbox: [],
  viewerInbox: []
};

// Sender page: http://localhost:3000
app.get("/", (_req, res) => {
  res.sendFile(path.join(__dirname, "public", "sender.html"));
});

// Sender marks itself ready to stream (single one-to-one session).
app.post("/api/sender/start", (_req, res) => {
  state.senderReady = true;
  state.senderInbox = [];
  state.viewerInbox = [];

  if (state.viewerId) {
    state.senderInbox.push({
      type: "viewer-joined",
      from: state.viewerId
    });
  }

  res.json({ ok: true });
});

// A viewer auto-joins the single sender stream (replaces any previous viewer).
app.post("/api/viewer/join", (_req, res) => {
  const viewerId = crypto.randomUUID();
  state.viewerId = viewerId;
  state.viewerInbox = [];

  if (state.senderReady) {
    state.senderInbox.push({
      type: "viewer-joined",
      from: viewerId
    });
  }

  res.json({ viewerId, senderReady: state.senderReady });
});

// Clients poll for queued signaling messages.
app.get("/api/poll/:peerId", (req, res) => {
  const peerId = req.params.peerId;

  if (peerId === "sender") {
    const messages = state.senderInbox.splice(0, state.senderInbox.length);
    return res.json({ messages });
  }

  if (peerId !== state.viewerId) {
    return res.status(409).json({ error: "Viewer session replaced." });
  }

  const messages = state.viewerInbox.splice(0, state.viewerInbox.length);
  res.json({ messages });
});

// Relay an SDP offer/answer or ICE candidate between sender and active viewer.
app.post("/api/message", (req, res) => {
  const { from, to, type, data } = req.body || {};
  if (!to || !type) {
    return res.status(400).json({ error: "Both 'to' and 'type' are required." });
  }

  const message = { from, type, data };

  if (to === "sender") {
    state.senderInbox.push(message);
  } else if (to === state.viewerId) {
    state.viewerInbox.push(message);
  } else {
    return res.status(404).json({ error: "Target viewer not active." });
  }

  res.json({ ok: true });
});

// Viewer page runs on a separate port to demonstrate cross-port viewing.
viewerApp.get("/", (_req, res) => {
  res.sendFile(path.join(__dirname, "viewer", "viewer.html"));
});

const SIGNAL_PORT = 3000;
const VIEWER_PORT = 4000;

app.listen(SIGNAL_PORT, "0.0.0.0", () => {
  console.log(`Sender + HTTP signaling: http://localhost:${SIGNAL_PORT}`);
});

viewerApp.listen(VIEWER_PORT, "0.0.0.0", () => {
  console.log(`Viewer page:              http://localhost:${VIEWER_PORT}`);
});
