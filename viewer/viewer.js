// The signaling server is on port 3000; this viewer page is served on port 4000.
const API = `${location.protocol}//${location.hostname}:3000`;

const ICE_CONFIG = {
  iceServers: [
    { urls: "stun:stun.l.google.com:19302" },
    { urls: "stun:stun1.l.google.com:19302" }
  ]
};

const statusEl = document.getElementById("status");
const remoteVideo = document.getElementById("remoteVideo");

let viewerId = null;
let pc = null;
let polling = false;
let pendingIce = [];

function setStatus(message, hide = false) {
  statusEl.textContent = message;
  statusEl.classList.toggle("hidden", hide);
}

async function api(url, options = {}) {
  const response = await fetch(`${API}${url}`, {
    ...options,
    headers: { "Content-Type": "application/json", ...(options.headers || {}) }
  });

  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(body.error || `HTTP ${response.status}`);
    error.status = response.status;
    throw error;
  }
  return body;
}

async function sendSignal(type, data) {
  await api("/api/message", {
    method: "POST",
    body: JSON.stringify({ from: viewerId, to: "sender", type, data })
  });
}

function closePeer() {
  if (pc) {
    pc.ontrack = null;
    pc.onicecandidate = null;
    pc.onconnectionstatechange = null;
    pc.close();
    pc = null;
  }
  pendingIce = [];
}

async function flushIce() {
  const candidates = pendingIce;
  pendingIce = [];

  for (const candidate of candidates) {
    try {
      await pc.addIceCandidate(new RTCIceCandidate(candidate));
    } catch (error) {
      console.warn("Could not add queued ICE candidate:", error);
    }
  }
}

async function handleViewerMessage(message) {
  if (message.type === "offer") {
    await pc.setRemoteDescription(new RTCSessionDescription(message.data));
    await flushIce();

    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    await sendSignal("answer", pc.localDescription);
  } else if (message.type === "ice-candidate") {
    if (pc.remoteDescription) {
      try {
        await pc.addIceCandidate(new RTCIceCandidate(message.data));
      } catch (error) {
        console.warn("Adding ICE candidate failed:", error);
      }
    } else {
      pendingIce.push(message.data);
    }
  }
}

async function pollViewerInbox() {
  if (!polling) return;

  try {
    const result = await api(`/api/poll/${viewerId}`);
    for (const message of result.messages) {
      await handleViewerMessage(message);
    }
  } catch (error) {
    console.error("Viewer polling error:", error);
    if (error.status === 409) {
      polling = false;
      closePeer();
      remoteVideo.srcObject = null;
      setStatus("Another viewer took over the stream.");
      return;
    }
  }

  setTimeout(pollViewerInbox, 300);
}

async function startViewing() {
  closePeer();

  try {
    setStatus("Waiting for live stream...");
    const joined = await api("/api/viewer/join", { method: "POST" });
    viewerId = joined.viewerId;

    pc = new RTCPeerConnection(ICE_CONFIG);

    pc.ontrack = event => {
      remoteVideo.srcObject = event.streams[0];
      setStatus("", true);
    };

    pc.onicecandidate = event => {
      if (event.candidate) {
        sendSignal("ice-candidate", event.candidate.toJSON())
          .catch(error => console.error("Sending ICE candidate failed:", error));
      }
    };

    pc.onconnectionstatechange = () => {
      const state = pc.connectionState;
      if (state === "connected") {
        setStatus("", true);
      } else if (state === "disconnected" || state === "failed" || state === "closed") {
        remoteVideo.srcObject = null;
        setStatus("Reconnecting...");
        polling = false;
        setTimeout(startViewing, 1500);
      }
    };

    polling = true;
    pollViewerInbox();
  } catch (error) {
    console.error(error);
    setStatus("Waiting for server...");
    setTimeout(startViewing, 1500);
  }
}

startViewing();
