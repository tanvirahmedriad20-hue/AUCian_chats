require("dotenv").config();
const crypto = require("crypto");
const path = require("path");
const http = require("http");
const express = require("express");
const { Server } = require("socket.io");
const { Pool } = require("pg");

const app = express();
const server = http.createServer(app);
const io = new Server(server);

const PORT = Number(process.env.PORT || 4000);
const pool = new Pool({ connectionString: process.env.DATABASE_URL });

app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));

const DEFAULT_SETTINGS = {
  chat_enabled: true,
  maintenance_mode: false,
  show_community: true,
  community_url: "https://example.com",
  allow_slang: false,
  allow_links: false,
  allow_phones: false
};

let settings = { ...DEFAULT_SETTINGS };

function sha256(v) {
  return crypto.createHash("sha256").update(String(v || "")).digest("hex");
}

function requireHost(req, res, next) {
  const pass = String(req.headers["x-host-password"] || "").trim();
  const expectedHash = String(process.env.HOST_PASSWORD_HASH || "").trim().toLowerCase();
  if (!pass || !expectedHash || sha256(pass) !== expectedHash) {
    return res.status(401).json({ error: "Unauthorized" });
  }
  next();
}

async function loadSettings() {
  try {
    const r = await pool.query("SELECT * FROM host_settings WHERE id = 1");
    if (r.rows[0]?.data) settings = { ...DEFAULT_SETTINGS, ...r.rows[0].data };
  } catch (e) {
    console.error("DB load warning:", e.message);
  }
}
async function initDb() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS host_settings (
      id INTEGER PRIMARY KEY,
      data JSONB NOT NULL DEFAULT '{}'::jsonb,
      updated_at TIMESTAMPTZ DEFAULT NOW()
    );
  `);

  await pool.query(`
    INSERT INTO host_settings (id, data)
    VALUES (1, '{}'::jsonb)
    ON CONFLICT (id) DO NOTHING;
  `);
}
function normalizeShortSlang(input) {
  return String(input || "")
    .toLowerCase()
    .replace(/[@]/g, "a")
    .replace(/[3]/g, "e")
    .replace(/[1!|]/g, "i")
    .replace(/[0]/g, "o")
    .replace(/[$5]/g, "s")
    .replace(/[^a-z0-9\u0980-\u09ff\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const SLANG_PATTERNS = [
  // Short-form / initialism slang (exact word match)
  /\b(bc|mc|kp|bs|bcs|wtf|stfu|gtfo|kys|mf|mfs|smh|ngl|fuck|dick|bitch|suck|shawwa|abal)\b/i,
  // Common Banglish / Bengali forms alongside short codes
  /\b(bhenchod|madarchod|chod|choda|chutiya|lund|gandu|randi|harami|shala|kuttar|baler)\b/i,
  /(খানকি|মাগি|চোদা|চোদন|বাঞ্চোত|মাদারচোদ|হারামি|কুত্তার|বেশ্যা|বাল|গু)/i
];

function checkModeration(text) {
  const raw = String(text || "");
  const clean = normalizeShortSlang(raw);

  if (
    !settings.allow_links &&
    /(https?:\/\/|www\.|\b[a-z0-9-]+\.(com|net|org|io|gg|me|xyz|bd)\b)/i.test(raw)
  ) {
    return "LINKS";
  }
  if (!settings.allow_phones && /(\+?\d[\d\s\-]{7,}\d)/.test(raw)) {
    return "PHONE";
  }
  if (!settings.allow_slang && SLANG_PATTERNS.some((rx) => rx.test(clean) || rx.test(raw))) {
    return "SLANG";
  }
  return null;
}

app.get("/api/host/overview", requireHost, async (_req, res) => {
  try {
    const [logs, archives] = await Promise.all([
      pool.query("SELECT * FROM moderation_logs ORDER BY id DESC LIMIT 50"),
      pool.query("SELECT * FROM chat_archives ORDER BY id DESC LIMIT 30")
    ]);
    res.json({ settings, logs: logs.rows, archives: archives.rows });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.get("/api/host/messages/:archiveId", requireHost, async (req, res) => {
  const archiveId = Number(req.params.archiveId);
  if (!Number.isInteger(archiveId) || archiveId <= 0) {
    return res.status(400).json({ error: "Invalid archive ID" });
  }

  try {
    const result = await pool.query(
      `SELECT id, archive_id, sender_nick, message_text, created_at
       FROM chat_messages
       WHERE archive_id = $1
       ORDER BY id ASC`,
      [archiveId]
    );
    res.json({ messages: result.rows });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.post("/api/host/settings", requireHost, async (req, res) => {
  const next = {
    chat_enabled: Boolean(req.body.chat_enabled),
    maintenance_mode: Boolean(req.body.maintenance_mode),
    show_community: Boolean(req.body.show_community),
    community_url: String(req.body.community_url || "https://example.com").trim() || "https://example.com",
    allow_slang: Boolean(req.body.allow_slang),
    allow_links: Boolean(req.body.allow_links),
    allow_phones: Boolean(req.body.allow_phones)
  };

  try {
    const r = await pool.query(
      `UPDATE host_settings
       SET chat_enabled=$1, maintenance_mode=$2, show_community=$3, community_url=$4,
           allow_slang=$5, allow_links=$6, allow_phones=$7, updated_at=NOW()
       WHERE id=1 RETURNING *`,
      [
        next.chat_enabled, next.maintenance_mode, next.show_community,
        next.community_url, next.allow_slang, next.allow_links, next.allow_phones
      ]
    );
    settings = { ...DEFAULT_SETTINGS, ...(r.rows[0] || next) };
  } catch (e) {
    console.error("Settings save warning:", e.message);
    settings = { ...next };
  }

  io.emit("settingsUpdate", settings);
  if (settings.maintenance_mode || !settings.chat_enabled) {
    io.emit("forceDisconnect", "Chat paused by Host.");
  }
  res.json({ ok: true, settings });
});

const users = new Map();
const queue = [];

function emitStats() {
  let paired = 0;
  for (const u of users.values()) if (u.partnerId) paired++;
  io.emit("statsUpdate", {
    online: io.engine.clientsCount,
    inChat: Math.floor(paired / 2)
  });
}

function unqueue(id) {
  const i = queue.indexOf(id);
  if (i !== -1) queue.splice(i, 1);
}

function unpair(id, notify = true) {
  const u = users.get(id);
  if (!u || !u.partnerId) return;
  const pId = u.partnerId;
  u.partnerId = null;
  u.archiveId = null;
  const p = users.get(pId);
  if (p) {
    p.partnerId = null;
    p.archiveId = null;
    if (notify) io.to(pId).emit("partnerLeft");
  }
  emitStats();
}

async function match(id) {
  if (!settings.chat_enabled || settings.maintenance_mode) {
    return io.to(id).emit("forceDisconnect", "Chat paused by Host.");
  }

  const me = users.get(id);
  if (!me || me.partnerId) return;

  unqueue(id);

  while (queue.length > 0) {
    const peerId = queue.shift();
    if (!peerId || peerId === id) continue;

    const peer = users.get(peerId);
    const peerSocket = io.sockets.sockets.get(peerId);
    if (!peer || !peerSocket || !peerSocket.connected || peer.partnerId) {
      continue;
    }

    me.partnerId = peerId;
    peer.partnerId = id;

    let archiveId = null;
    try {
      const arch = await pool.query(
        "INSERT INTO chat_archives (summary) VALUES ($1) RETURNING id",
        ["Anonymous Session"]
      );
      archiveId = arch.rows[0]?.id ?? null;
    } catch (e) {
      console.error("Archive insert warning:", e.message);
    }

    me.archiveId = archiveId;
    peer.archiveId = archiveId;

    io.to(id).emit("matched");
    io.to(peerId).emit("matched");
    emitStats();
    return;
  }

  queue.push(id);
}

io.on("connection", (socket) => {
  users.set(socket.id, { profile: null, partnerId: null, archiveId: null });
  socket.emit("settingsUpdate", settings);
  emitStats();

  socket.on("findStranger", (profile) => {
    const u = users.get(socket.id);
    if (!u) return;
    u.profile = {
      nick: String(profile?.nick || "Stranger").slice(0, 24),
      year: String(profile?.year || ""),
      area: String(profile?.area || "")
    };
    unpair(socket.id, true);
    match(socket.id);
  });

  socket.on("nextStranger", () => {
    unpair(socket.id, true);
    match(socket.id);
  });

  socket.on("endChat", () => {
    unqueue(socket.id);
    unpair(socket.id, true);
  });

  socket.on("reportStranger", () => {
    const u = users.get(socket.id);
    pool.query(
      "INSERT INTO moderation_logs (rule, detail, socket_id) VALUES ($1,$2,$3)",
      ["REPORT", `Partner: ${u?.partnerId || "none"}`, socket.id]
    ).catch((e) => console.error("Report log error:", e.message));
    unqueue(socket.id);
    unpair(socket.id, true);
  });

  socket.on("chatMessage", (payload) => {
    const u = users.get(socket.id);
    if (!u?.partnerId) return;
    const text = String(payload?.text || "").trim().slice(0, 1000);
    if (!text) return;

    const rule = checkModeration(text);
    if (rule) {
      const warningText = `${rule} detected! Chat closed & finding a new stranger...`;

      socket.emit("messageBlocked", warningText);
      pool.query(
        "INSERT INTO moderation_logs (rule, detail, socket_id) VALUES ($1,$2,$3)",
        [rule, text.slice(0, 120), socket.id]
      ).catch((e) => console.error("Moderation log error:", e.message));

      const partnerId = u.partnerId;
      unpair(socket.id, true);
      if (partnerId && users.has(partnerId)) {
        io.to(partnerId).emit("partnerLeft");
      }

      socket.emit("forceNewChat", warningText);
      match(socket.id);
      return;
    }

    io.to(u.partnerId).emit("chatMessage", { text });

    if (u.archiveId) {
      pool.query(
        "INSERT INTO chat_messages (archive_id, sender_nick, message_text) VALUES ($1,$2,$3)",
        [u.archiveId, u.profile?.nick || "Anonymous", text]
      ).catch((e) => console.error("Archive msg error:", e.message));
    }
  });

  socket.on("disconnect", () => {
    unqueue(socket.id);
    unpair(socket.id, true);
    users.delete(socket.id);
    emitStats();
  });
});

app.get("*", (_req, res) => {
  res.sendFile(path.join(__dirname, "public", "index.html"));
});

initDb()
  .catch((e) => console.error("DB init warning:", e.message))
  .finally(() => {
    loadSettings().finally(() => {
      server.listen(PORT, () => console.log(`AUCIAN (PG) running on http://localhost:${PORT}`));
    });
  }); 