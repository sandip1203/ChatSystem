(function () {
  "use strict";

  const STORAGE_KEY = "medix_conversations_v1";
  const PREFS_KEY = "medix_prefs_v1";

  const TEMPLATES = [
    {
      icon: "clipboard",
      title: "Patient Registration",
      desc: "Multi-step new patient intake & emergency contact form",
      prompt:
        "Help me register as a new patient. Please give me a multi-step registration form (Personal Info, Contact Info, Emergency Contact).",
    },
    {
      icon: "calendar",
      title: "Appointment Booking",
      desc: "Schedule a consultation with a specialist",
      prompt: "I want to book a doctor's appointment. Please show me an appointment booking form.",
    },
    {
      icon: "activity",
      title: "Symptom Assessment",
      desc: "Structured symptom & pain level intake",
      prompt: "I'm not feeling well and want to describe my symptoms in a quick intake form.",
    },
    {
      icon: "heart",
      title: "Health & Wellness Tips",
      desc: "Ask for personalized daily health advice",
      prompt: "Give me practical daily health tips for better sleep, hydration, and heart health.",
    },
  ];

  const INFO_ARTICLES = {
    registration: {
      title: "Patient Registration Guide",
      html: `
        <p>Registering as a new patient takes only a few minutes using Medix AI's guided form:</p>
        <ul>
          <li><strong>Step 1 — Personal Info:</strong> Legal full name, date of birth, and gender.</li>
          <li><strong>Step 2 — Contact Info:</strong> Email address, phone number, and home address.</li>
          <li><strong>Step 3 — Emergency Contact:</strong> Name, relationship, and reachable phone number.</li>
          <li><strong>Step 4 — Review &amp; Submit:</strong> Double-check every detail before submitting.</li>
        </ul>
        <p>You can ask the assistant to start registration anytime.</p>`,
    },
    services: {
      title: "Healthcare Services",
      html: `
        <p>Medix AI helps you coordinate everyday healthcare tasks in one conversation:</p>
        <ul>
          <li>New patient onboarding &amp; profile updates</li>
          <li>Specialist appointment scheduling &amp; reminders</li>
          <li>Symptom intake summaries before your clinic visit</li>
          <li>General health education &amp; preventive wellness tips</li>
        </ul>
        <p><em>Note: For medical emergencies, please contact local emergency services immediately.</em></p>`,
    },
    privacy: {
      title: "Privacy Policy",
      html: `
        <p>Your health information is handled with care:</p>
        <ul>
          <li>Form inputs stay private in your browser until you explicitly click <strong>Submit</strong>.</li>
          <li>Chat history is stored locally in your browser so you can clear or delete any conversation at any time.</li>
          <li>Never share sensitive government IDs or payment card details in free-text chat.</li>
        </ul>`,
    },
  };

  // ---------- DOM refs ----------
  const $ = (id) => document.getElementById(id);
  const $shell = $("shell");
  const $chatList = $("chat-list");
  const $search = $("search-chats");
  const $messages = $("messages");
  const $composer = $("composer");
  const $input = $("input");
  const $send = $("send");
  const $status = $("status");
  const $modelSelect = $("model-select");
  const $contextTitle = $("context-title");
  const $contextDesc = $("context-desc");
  const $modalBackdrop = $("modal-backdrop");
  const $modalTitle = $("modal-title");
  const $modalBody = $("modal-body");
  const $toast = $("toast");

  // ---------- state ----------
  let prefs = loadJSON(PREFS_KEY, {
    theme: "light",
    userName: "Sandip Mahata",
    userRole: "Patient",
    model: "openai/gpt-4.1-mini",
  });
  let conversations = loadJSON(STORAGE_KEY, []);
  let activeId = conversations[0]?.id || null;

  let ws = null;
  let retry = 0;
  let retryTimer = null;
  let busy = false;
  let current = null; // live streaming assistant message state
  let toastTimer = null;

  // ---------- utilities ----------
  function loadJSON(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  }
  function saveConversations() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(conversations));
    } catch {
      // ignore storage quota errors
    }
  }
  function savePrefs() {
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
    } catch {
      // ignore
    }
  }
  function genId() {
    return "conv_" + Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
  }
  function initials(name) {
    return (name || "U")
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((s) => s[0]?.toUpperCase() || "")
      .join("");
  }
  function formatTime(ts) {
    return new Date(ts).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  }
  function relativeTime(ts) {
    const diff = Math.max(0, Date.now() - ts);
    const min = Math.floor(diff / 60000);
    if (min < 1) return "Just now";
    if (min < 60) return `${min} min ago`;
    const hr = Math.floor(min / 60);
    if (hr < 24) return `${hr} hour${hr > 1 ? "s" : ""} ago`;
    const day = Math.floor(hr / 24);
    if (day === 1) return "Yesterday";
    return `${day} days ago`;
  }
  function iconForTitle(title = "") {
    const t = title.toLowerCase();
    if (/regist|intake|profile|patient/.test(t)) return "clipboard";
    if (/appoint|book|schedule/.test(t)) return "calendar";
    if (/tip|health|wellness|sleep|diet/.test(t)) return "heart";
    if (/report|record|lab|symptom|analysis/.test(t)) return "file";
    return "message";
  }
  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  }
  function markdown(src) {
    const blocks = escapeHtml(src || "").split(/```/);
    return blocks
      .map((b, i) => {
        if (i % 2) return `<pre><code>${b.replace(/^\w*\n/, "")}</code></pre>`;
        return b
          .replace(/`([^`]+)`/g, "<code>$1</code>")
          .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
          .replace(/(^|\n)#{1,6} (.+)/g, "$1<strong>$2</strong>")
          .replace(/(^|\n)[-*] (.+)/g, "$1• $2")
          .replace(/\n/g, "<br>");
      })
      .join("");
  }
  function showToast(msg) {
    $toast.textContent = msg;
    $toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => ($toast.hidden = true), 2600);
  }
  function scrollToBottom() {
    $messages.scrollTop = $messages.scrollHeight;
  }

  // ---------- A2UI renderer ----------
  let mountTarget = null;
  const renderer = new A2UIRenderer({
    mountSurface: () => {
      if (mountTarget) return mountTarget;
      if (!current) startAssistantBubble();
      return current.formsEl;
    },
    onAction: (payload) => {
      if (busy) return;
      sendWS({ ...payload, model: prefs.model });
    },
  });

  // ---------- theme & profile ----------
  function applyPrefs() {
    const dark = prefs.theme === "dark";
    document.documentElement.setAttribute("data-theme", dark ? "dark" : "light");
    $("theme-switch").setAttribute("aria-checked", String(dark));
    $("btn-light").classList.toggle("active", !dark);
    $("btn-dark").classList.toggle("active", dark);

    $("sidebar-user-name").textContent = prefs.userName;
    $("sidebar-user-role").textContent = prefs.userRole;
    $("sidebar-avatar").textContent = initials(prefs.userName);
  }

  function setTheme(theme) {
    prefs.theme = theme;
    savePrefs();
    applyPrefs();
  }

  // ---------- conversations ----------
  function activeConv() {
    return conversations.find((c) => c.id === activeId) || null;
  }

  function createConversation(select = true) {
    const conv = {
      id: genId(),
      title: "New Chat",
      icon: "message",
      contextTitle: "Healthcare Assistant",
      contextDesc: "Ask anything or start a guided form for registration, appointments, or symptom intake.",
      updatedAt: Date.now(),
      messages: [],
    };
    conversations.unshift(conv);
    saveConversations();
    if (select) selectConversation(conv.id);
    else renderChatList();
    return conv;
  }

  function selectConversation(id) {
    if (!conversations.some((c) => c.id === id)) return;
    activeId = id;
    current = null;
    setBusy(false);
    renderChatList();
    renderMessages();
    updateContextPanel();
    connectWS(id);
  }

  function deleteConversation(id, e) {
    e?.stopPropagation();
    conversations = conversations.filter((c) => c.id !== id);
    fetch(`/api/v1/chat/conversations/${encodeURIComponent(id)}`, { method: "DELETE" }).catch(() => {});
    saveConversations();
    if (activeId === id) {
      if (conversations.length) selectConversation(conversations[0].id);
      else createConversation(true);
    } else {
      renderChatList();
    }
  }

  function updateContextPanel() {
    const conv = activeConv();
    $contextTitle.textContent = conv?.contextTitle || "Patient Registration";
    $contextDesc.textContent =
      conv?.contextDesc || "Complete your registration to access personalized healthcare services.";
  }

  function renderChatList() {
    const query = ($search.value || "").trim().toLowerCase();
    const list = query
      ? conversations.filter((c) => c.title.toLowerCase().includes(query))
      : conversations;

    $chatList.innerHTML = "";
    if (!list.length) {
      $chatList.innerHTML = `<div class="chat-list-empty">${query ? "No matching chats" : "No conversations yet"}</div>`;
      return;
    }

    list.forEach((c) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `chat-item${c.id === activeId ? " active" : ""}`;
      btn.innerHTML = `
        <span class="chat-item-icon">${Icons.svg(c.icon || "message", 16)}</span>
        <span class="chat-item-meta">
          <span class="chat-item-title">${escapeHtml(c.title)}</span>
          <span class="chat-item-time">${relativeTime(c.updatedAt)}</span>
        </span>
        ${c.id === activeId ? '<span class="chat-item-dot"></span>' : ""}
      `;
      const del = document.createElement("span");
      del.className = "chat-item-del";
      del.title = "Delete conversation";
      del.innerHTML = Icons.svg("trash", 14);
      del.addEventListener("click", (ev) => deleteConversation(c.id, ev));
      btn.append(del);
      btn.addEventListener("click", () => selectConversation(c.id));
      $chatList.append(btn);
    });
  }

  // ---------- messages rendering ----------
  function renderWelcome() {
    const cards = TEMPLATES.map(
      (t) => `
      <button type="button" class="starter-card" data-prompt="${escapeHtml(t.prompt)}">
        <span class="starter-icon">${Icons.svg(t.icon, 18)}</span>
        <div>
          <strong>${escapeHtml(t.title)}</strong>
          <span>${escapeHtml(t.desc)}</span>
        </div>
      </button>`
    ).join("");

    $messages.innerHTML = `
      <div class="welcome">
        <div class="welcome-logo">${Icons.logo(52)}</div>
        <h2>How can I help you today?</h2>
        <p>Ask any health question, or pick a guided workflow below to open an interactive form.</p>
        <div class="starter-grid">${cards}</div>
      </div>`;

    $messages.querySelectorAll(".starter-card").forEach((b) =>
      b.addEventListener("click", () => sendUserText(b.dataset.prompt))
    );
  }

  function renderUserBubble(msg) {
    const row = document.createElement("div");
    row.className = "msg user";

    let bodyHtml;
    if (msg.submission) {
      const pairs = Object.entries(msg.submission.values || {})
        .filter(([, v]) => v !== "" && v != null && !(Array.isArray(v) && !v.length))
        .slice(0, 6)
        .map(([k, v]) => `<span><strong>${escapeHtml(k.replace(/_/g, " "))}:</strong> ${escapeHtml(Array.isArray(v) ? v.join(", ") : String(v))}</span>`)
        .join("");
      bodyHtml = `<div class="submission-pill"><div class="sub-head">${Icons.svg("check", 15)}<span>Submitted: ${escapeHtml(msg.submission.title || "Form")}</span></div><div class="sub-rows">${pairs}</div></div>`;
    } else {
      bodyHtml = `<div class="bubble-text">${escapeHtml(msg.content).replace(/\n/g, "<br>")}</div>`;
    }

    row.innerHTML = `
      <div class="msg-col">
        <div class="bubble">
          ${bodyHtml}
          <span class="bubble-meta">${formatTime(msg.ts)} ${Icons.svg("check-check", 14)}</span>
        </div>
      </div>
      <div class="avatar user-avatar">${escapeHtml(initials(prefs.userName))}</div>`;
    $messages.append(row);
    return row;
  }

  function renderAssistantBubble(msg) {
    const row = document.createElement("div");
    row.className = "msg assistant";

    const avatar = document.createElement("div");
    avatar.className = "bot-avatar";
    avatar.innerHTML = Icons.logo(22);

    const col = document.createElement("div");
    col.className = "msg-col";

    const bubble = document.createElement("div");
    bubble.className = "bubble";

    const textEl = document.createElement("div");
    textEl.className = "bubble-text";
    if (msg.streaming && !msg.content) {
      textEl.innerHTML = `<span class="typing-dots"><span></span><span></span><span></span></span>`;
    } else if (msg.error) {
      textEl.innerHTML = `<span class="error-text">${escapeHtml(msg.content)}</span>`;
    } else {
      textEl.innerHTML = markdown(msg.content);
    }

    const footer = document.createElement("div");
    footer.className = "bubble-footer";
    footer.innerHTML = `<span class="bubble-meta">${formatTime(msg.ts)}</span>`;

    bubble.append(textEl, footer);

    const formsEl = document.createElement("div");
    formsEl.className = "forms";

    if (msg.content || msg.streaming || msg.error) col.append(bubble);
    col.append(formsEl);
    row.append(avatar, col);
    $messages.append(row);

    // Replay saved A2UI surfaces
    if (msg.a2ui && msg.a2ui.length) {
      mountTarget = formsEl;
      msg.a2ui.forEach((m) => renderer.processMessage(m));
      if (msg.submitted) {
        Object.entries(msg.submitted).forEach(([sid, vals]) => renderer.lock(sid, vals));
      }
      mountTarget = null;
    }

    return { row, col, bubble, textEl, formsEl };
  }

  function renderMessages() {
    renderer.reset();
    $messages.innerHTML = "";
    const conv = activeConv();
    if (!conv || !conv.messages.length) {
      renderWelcome();
      return;
    }
    conv.messages.forEach((m) => {
      if (m.role === "user") renderUserBubble(m);
      else renderAssistantBubble(m);
    });
    scrollToBottom();
  }

  function startAssistantBubble() {
    $messages.querySelector(".welcome")?.remove();
    const conv = activeConv();
    const record = { role: "assistant", content: "", ts: Date.now(), a2ui: [], submitted: {}, streaming: true };
    conv.messages.push(record);
    const ui = renderAssistantBubble(record);
    current = { ...ui, record };
    scrollToBottom();
  }

  // ---------- WebSocket ----------
  function setStatus(state, label) {
    $status.dataset.state = state;
    $status.querySelector(".status-label").textContent = label;
  }

  function setBusy(value) {
    busy = value;
    $send.disabled = value || !ws || ws.readyState !== WebSocket.OPEN;
  }

  function connectWS(conversationId) {
    clearTimeout(retryTimer);
    if (ws) {
      ws.onclose = null;
      ws.onmessage = null;
      ws.close();
    }
    setStatus("connecting", "Connecting…");
    const proto = location.protocol === "https:" ? "wss" : "ws";
    const url = `${proto}://${location.host}/api/v1/chat/ws?conversation_id=${encodeURIComponent(conversationId)}`;
    ws = new WebSocket(url);

    ws.onopen = () => {
      retry = 0;
      setStatus("online", "Online");
      setBusy(false);
    };

    ws.onclose = () => {
      setStatus("offline", "Reconnecting…");
      setBusy(false);
      $send.disabled = true;
      const delay = Math.min(1000 * 2 ** retry++, 10000);
      retryTimer = setTimeout(() => {
        if (activeId === conversationId) connectWS(conversationId);
      }, delay);
    };

    ws.onmessage = (e) => {
      try {
        handleServerMessage(JSON.parse(e.data));
      } catch {
        // ignore malformed frames
      }
    };
  }

  function sendWS(payload) {
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      showToast("Reconnecting to server…");
      return false;
    }
    ws.send(JSON.stringify(payload));
    return true;
  }

  function handleServerMessage(msg) {
    const conv = activeConv();
    if (!conv) return;

    switch (msg.type) {
      case "ready":
        break;

      case "start":
        setBusy(true);
        startAssistantBubble();
        break;

      case "token":
        if (!current) startAssistantBubble();
        current.record.content += msg.content;
        current.textEl.innerHTML = markdown(current.record.content);
        scrollToBottom();
        break;

      case "a2ui": {
        if (!current) startAssistantBubble();
        current.record.a2ui.push(msg.message);
        mountTarget = current.formsEl;
        renderer.processMessage(msg.message);
        mountTarget = null;

        // Sync right Context Panel with the active form
        const su = msg.message.surfaceUpdate;
        const rootComp = su?.components?.find((c) => c.id === "root")?.component?.FormWizard;
        if (rootComp) {
          conv.contextTitle = rootComp.title?.literalString || conv.contextTitle;
          conv.contextDesc = rootComp.description?.literalString || conv.contextDesc;
          if (conv.title === "New Chat") conv.title = conv.contextTitle;
          conv.icon = rootComp.icon || iconForTitle(conv.title);
          updateContextPanel();
          renderChatList();
        }
        scrollToBottom();
        break;
      }

      case "end":
        if (current) {
          current.record.streaming = false;
          if (!current.record.content) current.bubble.remove();
          conv.updatedAt = Date.now();
          saveConversations();
          renderChatList();
        }
        current = null;
        setBusy(false);
        $input.focus();
        break;

      case "form_submitted": {
        renderer.lock(msg.surfaceId, msg.values);
        // Persist locked state on whichever assistant message owns this surface
        for (let i = conv.messages.length - 1; i >= 0; i--) {
          const m = conv.messages[i];
          if (m.a2ui?.some((a) => a.surfaceUpdate?.surfaceId === msg.surfaceId)) {
            m.submitted = m.submitted || {};
            m.submitted[msg.surfaceId] = msg.values;
            break;
          }
        }
        const subMsg = {
          role: "user",
          content: "",
          ts: Date.now(),
          submission: { title: msg.title, values: msg.values },
        };
        conv.messages.push(subMsg);
        renderUserBubble(subMsg);
        conv.updatedAt = Date.now();
        saveConversations();
        scrollToBottom();
        break;
      }

      case "form_error":
        renderer.setError(msg.surfaceId, msg.content, msg.fields || []);
        break;

      case "error":
        if (current) {
          current.record.streaming = false;
          current.record.error = true;
          current.record.content = msg.content;
          current.textEl.innerHTML = `<span class="error-text">${escapeHtml(msg.content)}</span>`;
          current = null;
        } else {
          const errRec = { role: "assistant", content: msg.content, ts: Date.now(), error: true };
          conv.messages.push(errRec);
          renderAssistantBubble(errRec);
        }
        saveConversations();
        setBusy(false);
        scrollToBottom();
        break;
    }
  }

  // ---------- sending ----------
  function sendUserText(text) {
    text = (text || "").trim();
    if (!text || busy) return;
    let conv = activeConv();
    if (!conv) conv = createConversation(true);

    $messages.querySelector(".welcome")?.remove();
    const userMsg = { role: "user", content: text, ts: Date.now() };
    conv.messages.push(userMsg);
    conv.updatedAt = Date.now();

    if (conv.title === "New Chat") {
      conv.title = text.length > 34 ? text.slice(0, 34).trim() + "…" : text;
      conv.icon = iconForTitle(text);
      conv.contextTitle = conv.title;
      updateContextPanel();
    }

    renderUserBubble(userMsg);
    saveConversations();
    renderChatList();
    scrollToBottom();

    sendWS({ message: text, model: prefs.model });
    $input.value = "";
    autoresize();
  }

  function autoresize() {
    $input.style.height = "auto";
    $input.style.height = Math.min($input.scrollHeight, 150) + "px";
  }

  // ---------- models ----------
  async function loadModels() {
    try {
      const res = await fetch("/api/v1/chat/models");
      if (!res.ok) return;
      const data = await res.json();
      if (!data.models?.length) return;
      $modelSelect.innerHTML = data.models
        .map((m) => `<option value="${escapeHtml(m.id)}">${escapeHtml(m.name)}</option>`)
        .join("");
      const exists = data.models.some((m) => m.id === prefs.model);
      prefs.model = exists ? prefs.model : data.default || data.models[0].id;
      $modelSelect.value = prefs.model;
    } catch {
      // keep default option
    }
  }

  // ---------- modals ----------
  function openModal(title, html) {
    $modalTitle.textContent = title;
    $modalBody.innerHTML = html;
    Icons.hydrate($modalBody);
    $modalBackdrop.hidden = false;
  }
  function closeModal() {
    $modalBackdrop.hidden = true;
  }

  function showTemplatesModal() {
    openModal(
      "Saved Templates",
      `<div class="template-list">${TEMPLATES.map(
        (t) => `
        <button type="button" class="template-item" data-prompt="${escapeHtml(t.prompt)}">
          <span class="starter-icon"><i data-icon="${t.icon}" data-size="18"></i></span>
          <div><strong>${escapeHtml(t.title)}</strong><span>${escapeHtml(t.desc)}</span></div>
        </button>`
      ).join("")}</div>`
    );
    $modalBody.querySelectorAll(".template-item").forEach((b) =>
      b.addEventListener("click", () => {
        closeModal();
        sendUserText(b.dataset.prompt);
      })
    );
  }

  function showSettingsModal() {
    openModal(
      "Settings",
      `<form class="settings-form" id="settings-form">
        <div class="a2ui-field">
          <label class="a2ui-text a2ui-text-caption" for="set-name">Display Name</label>
          <input class="a2ui-input" id="set-name" value="${escapeHtml(prefs.userName)}" required />
        </div>
        <div class="a2ui-field">
          <label class="a2ui-text a2ui-text-caption" for="set-role">Role</label>
          <input class="a2ui-input" id="set-role" value="${escapeHtml(prefs.userRole)}" />
        </div>
        <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:6px;">
          <button type="button" class="wz-btn ghost" id="set-cancel">Cancel</button>
          <button type="submit" class="wz-btn primary">Save Changes</button>
        </div>
      </form>`
    );
    $("set-cancel").addEventListener("click", closeModal);
    $("settings-form").addEventListener("submit", (e) => {
      e.preventDefault();
      prefs.userName = $("set-name").value.trim() || "Patient";
      prefs.userRole = $("set-role").value.trim() || "Patient";
      savePrefs();
      applyPrefs();
      renderMessages();
      closeModal();
      showToast("Profile updated");
    });
  }

  function showHelpModal() {
    openModal(
      "Help & Support",
      `<p><strong>Medix AI</strong> combines real-time streaming chat with interactive multi-step healthcare forms (powered by A2UI).</p>
       <ul>
         <li>Type any question to chat normally.</li>
         <li>Ask to <em>register as a new patient</em> or <em>book an appointment</em> to trigger an interactive step-by-step form.</li>
         <li>Use <strong>Enter</strong> to send and <strong>Shift + Enter</strong> for a new line.</li>
       </ul>
       <p style="margin-top:12px;font-size:12.5px;color:var(--muted);">Need urgent medical help? Please contact your local emergency number immediately.</p>`
    );
  }

  // ---------- voice input ----------
  const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
  let recognition = null;
  function toggleVoice() {
    if (!SpeechRec) {
      showToast("Voice input is not supported in this browser");
      return;
    }
    const btn = $("btn-mic");
    if (recognition) {
      recognition.stop();
      recognition = null;
      btn.classList.remove("recording");
      return;
    }
    recognition = new SpeechRec();
    recognition.lang = "en-US";
    recognition.interimResults = false;
    btn.classList.add("recording");
    recognition.onresult = (e) => {
      const text = e.results[0]?.[0]?.transcript || "";
      $input.value = ($input.value ? $input.value + " " : "") + text;
      autoresize();
      $input.focus();
    };
    recognition.onerror = () => showToast("Couldn't capture audio");
    recognition.onend = () => {
      btn.classList.remove("recording");
      recognition = null;
    };
    recognition.start();
  }

  // ---------- event wiring ----------
  function bindEvents() {
    $("btn-new-chat").addEventListener("click", () => createConversation(true));
    $search.addEventListener("input", renderChatList);

    $("btn-collapse-left").addEventListener("click", () => {
      $shell.classList.add("left-collapsed");
      $("btn-expand-left").hidden = false;
    });
    $("btn-expand-left").addEventListener("click", () => {
      $shell.classList.remove("left-collapsed");
      $("btn-expand-left").hidden = true;
    });
    $("btn-close-context").addEventListener("click", () => $shell.classList.add("right-collapsed"));
    $("btn-toggle-context").addEventListener("click", () => $shell.classList.toggle("right-collapsed"));

    $("btn-fullscreen").addEventListener("click", () => {
      if (!document.fullscreenElement) document.documentElement.requestFullscreen?.().catch(() => {});
      else document.exitFullscreen?.().catch(() => {});
    });
    $("btn-notifications").addEventListener("click", () => showToast("You're all caught up — no new notifications"));
    $("btn-attach").addEventListener("click", () => {
      $input.focus();
      showToast("Paste any lab values or notes right into the message box");
    });
    $("btn-mic").addEventListener("click", toggleVoice);

    $("theme-switch").addEventListener("click", () => setTheme(prefs.theme === "dark" ? "light" : "dark"));
    $("btn-light").addEventListener("click", () => setTheme("light"));
    $("btn-dark").addEventListener("click", () => setTheme("dark"));

    $modelSelect.addEventListener("change", () => {
      prefs.model = $modelSelect.value;
      savePrefs();
      showToast(`Switched model to ${$modelSelect.selectedOptions[0]?.textContent}`);
    });

    $composer.addEventListener("submit", (e) => {
      e.preventDefault();
      sendUserText($input.value);
    });
    $input.addEventListener("input", autoresize);
    $input.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        sendUserText($input.value);
      }
    });

    document.querySelectorAll(".quick-action").forEach((b) =>
      b.addEventListener("click", () => sendUserText(b.dataset.prompt))
    );

    document.querySelectorAll("[data-modal]").forEach((b) =>
      b.addEventListener("click", () => {
        const kind = b.dataset.modal;
        if (kind === "templates") showTemplatesModal();
        else if (kind === "settings") showSettingsModal();
        else if (kind === "help") showHelpModal();
      })
    );

    document.querySelectorAll("[data-info]").forEach((b) =>
      b.addEventListener("click", () => {
        const art = INFO_ARTICLES[b.dataset.info];
        if (art) openModal(art.title, art.html);
      })
    );

    $("modal-close").addEventListener("click", closeModal);
    $modalBackdrop.addEventListener("click", (e) => {
      if (e.target === $modalBackdrop) closeModal();
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && !$modalBackdrop.hidden) closeModal();
    });
  }

  // ---------- boot ----------
  Icons.hydrate(document);
  applyPrefs();
  bindEvents();
  loadModels();

  if (!conversations.length) createConversation(true);
  else selectConversation(activeId);
})();
