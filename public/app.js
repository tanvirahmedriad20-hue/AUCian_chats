const socket = io();
const $ = (id) => document.getElementById(id);

let myProfile = { nick: "", year: "", area: "" };
let hostPassword = "";
let isMatched = false;

let settings = {
  chat_enabled: true,
  maintenance_mode: false,
  show_community: true,
  community_url: "https://example.com",
  allow_slang: false,
  allow_links: false,
  allow_phones: false
};

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function addMsg(text, type = "system") {
  const div = document.createElement("div");
  div.className = `msg msg-${type}`;
  div.textContent = text;
  $("messages").appendChild(div);
  $("messages").scrollTop = $("messages").scrollHeight;
}

function setComposerEnabled(enabled) {
  $("msgInput").disabled = false;
  $("sendBtn").disabled = !enabled;
  if (enabled) $("msgInput").focus();
}

function setActiveRail(target = "home") {
  $("railHomeBtn")?.classList.toggle("active", target === "home");
  $("mainAppLink")?.classList.toggle("active", target === "additional");
}

function goToFirstPage(statusNotice = "") {
  isMatched = false;
  setComposerEnabled(false);
  $("messages").innerHTML = "";
  $("matchStatus").textContent = statusNotice || "Waiting for a stranger...";
  $("stage2").classList.add("hidden");
  $("stage1").classList.remove("hidden");
  setActiveRail("home");
}

function applySettings(next) {
  if (!next) return;
  settings = { ...settings, ...next };

  $("maintenanceBanner").classList.toggle("hidden", !settings.maintenance_mode);
  $("communityLinkBtn").classList.toggle("hidden", !settings.show_community);
  $("communityLinkBtn").href = settings.community_url || "https://example.com";

  $("toggleChat").checked = Boolean(settings.chat_enabled);
  $("toggleMaintenance").checked = Boolean(settings.maintenance_mode);
  $("toggleCommunity").checked = Boolean(settings.show_community);
  $("toggleSlang").checked = Boolean(settings.allow_slang);
  $("toggleLinks").checked = Boolean(settings.allow_links);
  $("togglePhones").checked = Boolean(settings.allow_phones);
  $("communityUrlInput").value = settings.community_url || "";
}

function startSearch(isNext = false) {
  isMatched = false;
  setComposerEnabled(false);
  $("messages").innerHTML = "";
  $("matchStatus").textContent = "Looking for a stranger...";
  addMsg(isNext ? "Finding next stranger..." : "Looking for someone online right now...", "system");
  socket.emit(isNext ? "nextStranger" : "findStranger", myProfile);
}

$("mainAppLink")?.addEventListener("click", (e) => {
  const link = $("mainAppLink");
  const href = (link.dataset.href || link.getAttribute("href") || "").trim();
  if (!href || href === "#") {
    e.preventDefault();
    return;
  }
  link.href = href;
  setActiveRail("additional");
});

$("railHomeBtn")?.addEventListener("click", () => {
  socket.emit("endChat");
  goToFirstPage("Returned to AUCIAN Home.");
});

$("enterBtn").addEventListener("click", () => {
  if (settings.maintenance_mode) return alert("Site is under Maintenance Mode.");
  if (!settings.chat_enabled) return alert("Chat is disabled by Host.");

  const nick = $("nickname").value.trim();
  if (!nick) return alert("Please enter a nickname.");

  myProfile = {
    nick,
    year: $("year").value,
    area: $("area").value
  };

  $("meLabel").textContent = `${myProfile.nick} • ${myProfile.year} • ${myProfile.area}`;
  $("stage1").classList.add("hidden");
  $("stage2").classList.remove("hidden");
  setActiveRail("home");
  startSearch(false);
});

function sendMessage() {
  const text = $("msgInput").value.trim();
  if (!text) return;

  if (!socket.connected) {
    addMsg("Connection lost. Reconnecting...", "system");
    return;
  }
  if (!isMatched) {
    addMsg("Waiting for match. Connect হলে মেসেজ যাবে.", "system");
    return;
  }

  socket.emit("chatMessage", { text });
  addMsg(text, "me");
  $("msgInput").value = "";
}

$("sendBtn").addEventListener("click", sendMessage);
$("msgInput").addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    sendMessage();
  }
});

$("nextBtn").addEventListener("click", () => startSearch(true));

$("endBtn").addEventListener("click", () => {
  socket.emit("endChat");
  goToFirstPage("Chat ended.");
});

$("reportBtn").addEventListener("click", () => {
  socket.emit("reportStranger");
  addMsg("Report saved. Finding next stranger...", "system");
  startSearch(true);
});

socket.on("statsUpdate", (stats) => {
  $("onlineCount").textContent = stats?.online ?? 0;
  $("loginOnlineCount").textContent = stats?.online ?? 0;
  $("inChatCount").textContent = stats?.inChat ?? 0;
});

socket.on("settingsUpdate", (next) => applySettings(next));

socket.on("matched", () => {
  isMatched = true;
  setComposerEnabled(true);
  $("matchStatus").textContent = "Strangers connected";
  addMsg("Strangers connected! Say hi.", "system");
});

socket.on("chatMessage", (payload) => {
  if (payload?.text) addMsg(payload.text, "stranger");
});

socket.on("messageBlocked", (warningText) => {
  addMsg(warningText || "Message blocked by moderation.", "system");
});

socket.on("partnerLeft", () => {
  goToFirstPage("Stranger left the chat.");
});

socket.on("forceNewChat", (reason) => {
  const msg = reason || "Slang detected! Chat ended.";
  alert(msg);
  goToFirstPage(msg);
});

socket.on("forceDisconnect", (reason) => {
  goToFirstPage(reason || "Disconnected by Host.");
});

$("openHostBtn").addEventListener("click", () => $("hostModal").classList.remove("hidden"));
$("closeHostBtn").addEventListener("click", () => $("hostModal").classList.add("hidden"));

async function loadArchiveMessages(archiveId) {
  if (!hostPassword) return;
  $("archiveMessagesBox").textContent = "Loading messages...";

  const res = await fetch(`/api/host/messages/${archiveId}`, {
    headers: { "x-host-password": hostPassword }
  });

  if (!res.ok) {
    $("archiveMessagesBox").textContent = "Failed to load messages.";
    return;
  }

  const data = await res.json();
  const msgs = data?.messages || [];
  if (!msgs.length) {
    $("archiveMessagesBox").textContent = "No messages saved in this session.";
    return;
  }

  $("archiveMessagesBox").innerHTML = msgs
    .map((m) => {
      const time = m.created_at ? new Date(m.created_at).toLocaleTimeString() : "";
      return `<div class="log-row"><strong>${escapeHtml(m.sender_nick || "Anonymous")}</strong> [${escapeHtml(time)}]: ${escapeHtml(m.message_text)}</div>`;
    })
    .join("");
}

function renderHostOverview(data) {
  $("hostAuthView").classList.add("hidden");
  $("hostControlsView").classList.remove("hidden");
  if (data?.settings) applySettings(data.settings);

  const logs = data?.logs || [];
  $("auditLog").innerHTML = logs.length
    ? logs.map((l) => `<div class="log-row">[${escapeHtml(l.rule)}] ${escapeHtml(l.detail || "")}</div>`).join("")
    : "No logs yet.";

  const archives = data?.archives || [];
  if (!archives.length) {
    $("chatArchiveBox").innerHTML = "No saved chats yet.";
    return;
  }

  $("chatArchiveBox").innerHTML = archives
    .map(
      (a) => `
        <div class="archive-item">
          <span>#${a.id} — ${escapeHtml(a.summary || "Session")}</span>
          <button class="archive-open-btn" type="button" data-archive-id="${a.id}">Read</button>
        </div>
      `
    )
    .join("");

  $("chatArchiveBox").querySelectorAll(".archive-open-btn").forEach((btn) => {
    btn.addEventListener("click", () => loadArchiveMessages(btn.dataset.archiveId));
  });
}

$("unlockHostBtn").addEventListener("click", async () => {
  const pass = $("hostPassInput").value.trim();
  if (!pass) return alert("Enter Host Password.");

  const res = await fetch("/api/host/overview", {
    headers: { "x-host-password": pass }
  });
  if (!res.ok) return alert("Wrong Host Password.");

  hostPassword = pass;
  const data = await res.json();
  renderHostOverview(data);
});

$("saveHostSettingsBtn").addEventListener("click", async () => {
  if (!hostPassword) return alert("Unlock Host Panel first.");

  const payload = {
    chat_enabled: $("toggleChat").checked,
    maintenance_mode: $("toggleMaintenance").checked,
    show_community: $("toggleCommunity").checked,
    community_url: $("communityUrlInput").value.trim(),
    allow_slang: $("toggleSlang").checked,
    allow_links: $("toggleLinks").checked,
    allow_phones: $("togglePhones").checked
  };

  const res = await fetch("/api/host/settings", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-host-password": hostPassword
    },
    body: JSON.stringify(payload)
  });
  if (!res.ok) return alert("Failed to save settings.");

  const data = await res.json();
  applySettings(data.settings || payload);
  alert("Host settings saved!");
});
