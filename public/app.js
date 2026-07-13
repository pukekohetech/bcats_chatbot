(function () {
  const chatForm = document.getElementById("chatForm");
  const questionInput = document.getElementById("questionInput");
  const modeSelect = document.getElementById("modeSelect");
  const useWeb = document.getElementById("useWeb");
  const useKnowledge = document.getElementById("useKnowledge");
  const messages = document.getElementById("messages");
  const sendBtn = document.getElementById("sendBtn");
  const healthBtn = document.getElementById("healthBtn");
  const testBtn = document.getElementById("testBtn");
  const searchBtn = document.getElementById("searchBtn");
  const debugBox = document.getElementById("debugBox");

  function setDebug(data) {
    debugBox.textContent = typeof data === "string" ? data : JSON.stringify(data, null, 2);
  }

  function addMessage(text, type) {
    const div = document.createElement("div");
    div.className = `message ${type}`;
    div.textContent = text;
    messages.appendChild(div);
    messages.scrollTop = messages.scrollHeight;
    return div;
  }

  async function postJson(url, data) {
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data || {})
    });

    const text = await response.text();
    let json;
    try {
      json = text ? JSON.parse(text) : {};
    } catch {
      json = { raw: text };
    }

    if (!response.ok) {
      const error = new Error(json.message || `Request failed with status ${response.status}`);
      error.data = json;
      throw error;
    }

    return json;
  }

  async function streamChat(question, targetMessage) {
    const response = await fetch("/api/chat-stream", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        question,
        mode: modeSelect.value,
        useWeb: useWeb.checked,
        useKnowledge: useKnowledge.checked
      })
    });

    if (!response.ok) {
      const text = await response.text();
      let data;
      try { data = JSON.parse(text); } catch { data = { raw: text }; }
      const error = new Error(data.message || `Request failed with status ${response.status}`);
      error.data = data;
      throw error;
    }

    if (!response.body) {
      targetMessage.textContent = await response.text();
      return;
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let answer = "";

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      answer += decoder.decode(value, { stream: true });
      targetMessage.textContent = answer || "Thinking...";
      messages.scrollTop = messages.scrollHeight;
    }

    answer += decoder.decode();
    targetMessage.textContent = answer.trim() || "No answer was returned.";
    messages.scrollTop = messages.scrollHeight;
  }

  healthBtn.addEventListener("click", async () => {
    try {
      const response = await fetch("/api/health");
      const data = await response.json();
      setDebug(data);
    } catch (error) {
      setDebug(`Server check failed: ${error.message}`);
    }
  });

  testBtn.addEventListener("click", async () => {
    setDebug("Testing NVIDIA...");
    try {
      const data = await postJson("/api/test-nvidia", {});
      setDebug(data);
    } catch (error) {
      setDebug(error.data || error.message);
    }
  });

  searchBtn.addEventListener("click", async () => {
    setDebug("Testing internet search...");
    try {
      const data = await postJson("/api/test-search", {
        q: "What is the most common exotic timber grown in plantations in New Zealand?"
      });
      setDebug(data);
    } catch (error) {
      setDebug(error.data || error.message);
    }
  });

  chatForm.addEventListener("submit", async event => {
    event.preventDefault();
    const question = questionInput.value.trim();
    if (!question) return;

    addMessage(question, "user");
    questionInput.value = "";
    questionInput.style.height = "auto";
    sendBtn.disabled = true;

    const botMessage = addMessage(useWeb.checked ? "Searching + thinking..." : "Thinking...", "bot");

    try {
      await streamChat(question, botMessage);
    } catch (error) {
      botMessage.className = "message error";
      botMessage.textContent = `${error.message}\n\n${JSON.stringify(error.data || {}, null, 2)}`;
    } finally {
      sendBtn.disabled = false;
      questionInput.focus();
    }
  });

  questionInput.addEventListener("keydown", event => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      chatForm.requestSubmit();
    }
  });

  questionInput.addEventListener("input", () => {
    questionInput.style.height = "auto";
    questionInput.style.height = Math.min(questionInput.scrollHeight, 150) + "px";
  });

  window.addEventListener("load", () => {
    questionInput.focus();
  });
})();
