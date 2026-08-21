/**
 * Signaling Server
 * -----------------
 * Ye server sirf WebRTC connection SETUP karne ke liye use hota hai
 * (offer/answer/ICE candidates exchange). Actual screen video aur
 * control data isse hokar NAHI jaata - wo direct P2P (WebRTC) jaata hai.
 * Isliye ye server hamesha halka rahega, chahe screen share kitni bhi
 * der chale.
 *
 * Flow:
 *  1. Host app connect hoke ek room ID + PIN generate/register karta hai
 *  2. Viewer app us ID+PIN se "join" karta hai
 *  3. Server dono ko ek dusre se jodta hai aur unke beech offer/answer/
 *     ICE candidate messages relay karta hai
 *  4. Connection ban jaane ke baad server ka kaam khatam
 */

const WebSocket = require("ws");
const crypto = require("crypto");

const PORT = process.env.PORT || 8080;
const wss = new WebSocket.Server({ port: PORT });

// roomId -> { hostWs, pin, viewerWs }
const rooms = new Map();

function generateRoomId() {
  return Math.floor(100000 + Math.random() * 900000).toString(); // 6-digit ID
}

function generatePin() {
  return crypto.randomBytes(3).toString("hex"); // 6-char pin
}

function send(ws, data) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(data));
  }
}

wss.on("connection", (ws) => {
  ws.role = null;
  ws.roomId = null;

  ws.on("message", (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch (e) {
      return;
    }

    switch (msg.type) {
      // Host apna room register karta hai
      case "host-register": {
        const roomId = generateRoomId();
        const pin = generatePin();
        rooms.set(roomId, { hostWs: ws, pin, viewerWs: null });
        ws.role = "host";
        ws.roomId = roomId;
        send(ws, { type: "host-registered", roomId, pin });
        console.log(`[+] Host registered room ${roomId}`);
        break;
      }

      // Viewer room ID + PIN se join karta hai
      case "join-request": {
        const room = rooms.get(msg.roomId);
        if (!room) {
          send(ws, { type: "join-error", reason: "Room not found" });
          return;
        }
        if (room.pin !== msg.pin) {
          send(ws, { type: "join-error", reason: "Incorrect PIN" });
          return;
        }
        if (room.viewerWs) {
          send(ws, { type: "join-error", reason: "Room already has a viewer" });
          return;
        }
        room.viewerWs = ws;
        ws.role = "viewer";
        ws.roomId = msg.roomId;

        // Host ko batao viewer aa gaya, WebRTC offer banana shuru karo
        send(room.hostWs, { type: "viewer-joined" });
        send(ws, { type: "join-accepted" });
        console.log(`[+] Viewer joined room ${msg.roomId}`);
        break;
      }

      // WebRTC signaling messages (offer/answer/ice) relay karo
      case "signal": {
        const room = rooms.get(ws.roomId);
        if (!room) return;
        const target = ws.role === "host" ? room.viewerWs : room.hostWs;
        send(target, { type: "signal", data: msg.data });
        break;
      }

      default:
        break;
    }
  });

  ws.on("close", () => {
    if (!ws.roomId) return;
    const room = rooms.get(ws.roomId);
    if (!room) return;

    if (ws.role === "host") {
      // Host disconnect hua -> viewer ko batao aur room hata do
      send(room.viewerWs, { type: "peer-disconnected" });
      rooms.delete(ws.roomId);
      console.log(`[-] Host left, room ${ws.roomId} closed`);
    } else if (ws.role === "viewer") {
      send(room.hostWs, { type: "peer-disconnected" });
      room.viewerWs = null;
      console.log(`[-] Viewer left room ${ws.roomId}`);
    }
  });
});

console.log(`Signaling server chal raha hai ws://localhost:${PORT}`);
