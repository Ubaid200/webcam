const API = "";

const ICE_CONFIG = {
  iceServers: [
    { urls: "stun:stun.l.google.com:19302" },
    { urls: "stun:stun1.l.google.com:19302" }
  ]
};

const localVideo = document.getElementById("localVideo");

let localStream = null;
let polling = false;
let pc = null;
let activeViewerId = null;
let pendingIce = [];

function setStatus(message) {
  console.log(`Status: ${message}`);
}

async function api(url, options = {}) {
  const response = await fetch(`${API}${url}`, {
    ...options,
    headers: { "Content-Type": "application/json", ...(options.headers || {}) }
  });

  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || `HTTP ${response.status}`);
  return body;
}

async function sendSignal(to, type, data) {
  await api("/api/message", {
    method: "POST",
    body: JSON.stringify({ from: "sender", to, type, data })
  });
}

function closeCurrentPeer() {
  if (pc) {
    pc.onicecandidate = null;
    pc.onconnectionstatechange = null;
    pc.close();
    pc = null;
  }
  activeViewerId = null;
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

async function createPeer(viewerId) {
  closeCurrentPeer();

  activeViewerId = viewerId;
  pc = new RTCPeerConnection(ICE_CONFIG);

  localStream.getTracks().forEach(track => pc.addTrack(track, localStream));

  pc.onicecandidate = event => {
    if (event.candidate && activeViewerId === viewerId) {
      sendSignal(viewerId, "ice-candidate", event.candidate.toJSON())
        .catch(error => console.error("Sending ICE candidate failed:", error));
    }
  };

  pc.onconnectionstatechange = () => {
    if (activeViewerId !== viewerId || !pc) return;
    const state = pc.connectionState;
    console.log(`Viewer status: ${state}`);
    setStatus(`Viewer: ${state}`);
    if (state === "failed" || state === "closed") {
      closeCurrentPeer();
      console.log("Viewer status: Disconnected");
      setStatus("Live. Waiting for viewer...");
    }
  };

  const offer = await pc.createOffer();
  await pc.setLocalDescription(offer);

  await sendSignal(viewerId, "offer", pc.localDescription);
  console.log("Viewer status: Connecting...");
}

async function handleSenderMessage(message) {
  if (message.type === "viewer-joined") {
    await createPeer(message.from);
    return;
  }

  if (!pc || message.from !== activeViewerId) return;

  if (message.type === "answer") {
    await pc.setRemoteDescription(new RTCSessionDescription(message.data));
    await flushIce();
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

async function pollSenderInbox() {
  if (!polling) return;

  try {
    const result = await api("/api/poll/sender");
    for (const message of result.messages) {
      await handleSenderMessage(message);
    }
  } catch (error) {
    console.error("Sender polling error:", error);
  }

  setTimeout(pollSenderInbox, 300);
}

async function startStreaming() {
  try {
    localStream = await navigator.mediaDevices.getUserMedia({
      video: true,
      audio: false
    });

    localVideo.srcObject = localStream;

    await api("/api/sender/start", { method: "POST" });

    polling = true;
    setStatus("Live. Waiting for viewer...");
    pollSenderInbox();
  } catch (error) {
    console.error("Sender error:", error);
  }
}

startStreaming();
