import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = process.env.PORT || 8787;
const NVIDIA_INVOKE_URL = "https://integrate.api.nvidia.com/v1/chat/completions";
const DEFAULT_MODEL = "google/diffusiongemma-26b-a4b-it";

function readLocalApiKey() {
  // Optional local-only helper. Create api_key.local.txt beside server.js if you want
  // to test locally without setting an environment variable. Do not upload that file.
  try {
    const localKey = fs.readFileSync(path.join(__dirname, "api_key.local.txt"), "utf8").trim();
    return localKey || null;
  } catch {
    return null;
  }
}

function getNvidiaApiKey() {
  return process.env.NVIDIA_API_KEY || readLocalApiKey();
}

const USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/125 Safari/537.36";

function getContentType(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  const types = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".txt": "text/plain; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".ico": "image/x-icon"
  };
  return types[ext] || "application/octet-stream";
}

function sendJson(res, statusCode, data) {
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type"
  });
  res.end(JSON.stringify(data, null, 2));
}

function readRequestBody(req) {
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", chunk => {
      body += chunk.toString();
      if (body.length > 2_000_000) {
        reject(new Error("Request body too large."));
        req.destroy();
      }
    });
    req.on("end", () => resolve(body));
    req.on("error", reject);
  });
}

function readKnowledgeBase() {
  try {
    return fs.readFileSync(path.join(__dirname, "knowledge_base.txt"), "utf8");
  } catch {
    return "No knowledge base file was found.";
  }
}

function normaliseWords(text) {
  const stopWords = new Set([
    "the", "and", "for", "with", "that", "this", "what", "when", "where", "why", "how",
    "does", "did", "do", "can", "could", "should", "would", "about", "into", "from",
    "have", "has", "are", "was", "were", "will", "just", "please", "student", "students",
    "bcats", "building", "course", "question", "answer", "help", "need", "know", "learn",
    "common", "most", "tell", "explain", "info", "information", "using", "use"
  ]);

  return String(text || "")
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, " ")
    .split(/\s+/)
    .filter(word => word.length > 2 && !stopWords.has(word));
}

function getRelevantKnowledgeBase(question, mode = "standard") {
  const fullText = readKnowledgeBase();
  const topFacts = fullText.slice(0, 7000);

  const blocks = fullText
    .split(/(?=^SECTION \d+:|^QUESTION:)/gmi)
    .map(block => block.trim())
    .filter(Boolean);

  const queryWords = normaliseWords(question);

  const scored = blocks.map((block, index) => {
    const text = block.toLowerCase();
    let score = 0;

    for (const word of queryWords) {
      const matches = text.split(word).length - 1;
      score += Math.min(matches, 20);
      if (text.includes("question: ") && text.includes(word)) score += 4;
      if (text.slice(0, 180).includes(word)) score += 3;
    }

    if (/SECTION 1:|SECTION 2:|SECTION 3:|SECTION 4:|SECTION 7:|SECTION 8:|SECTION 15:|SECTION 21:|SECTION 22:/i.test(block)) {
      score += 2;
    }

    if (/timber|plantation|exotic|radiata|pine|wood|native/.test(String(question).toLowerCase()) && /radiata|plantation|exotic|timber|pine|wood|native/.test(text)) {
      score += 12;
    }

    return { block, index, score };
  });

  scored.sort((a, b) => b.score - a.score || a.index - b.index);

  const maxBlocks = mode === "detailed" ? 28 : mode === "short" ? 8 : 18;
  const maxChars = mode === "detailed" ? 60000 : mode === "short" ? 18000 : 36000;

  const chosen = scored
    .filter(item => item.score > 0)
    .slice(0, maxBlocks)
    .sort((a, b) => a.index - b.index)
    .map(item => item.block);

  let result = [topFacts, ...chosen].join("\n\n---\n\n").trim();

  if (!result || result.length < 3000) {
    result = fullText.slice(0, maxChars);
  }

  return result.slice(0, maxChars);
}

function decodeHtml(str) {
  return String(str || "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/&#x2F;/g, "/")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)));
}

function stripTags(html) {
  return decodeHtml(String(html || "").replace(/<[^>]*>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

function cleanUrl(url) {
  let cleaned = decodeHtml(url || "").trim();
  try {
    const parsed = new URL(cleaned, "https://duckduckgo.com");
    const uddg = parsed.searchParams.get("uddg");
    if (uddg) cleaned = decodeURIComponent(uddg);
    else cleaned = parsed.href;
  } catch {
    // leave as-is
  }
  return cleaned;
}

function hostnameOf(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "unknown source";
  }
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 8000) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      ...options,
      signal: controller.signal,
      headers: {
        "User-Agent": USER_AGENT,
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,application/json;q=0.8,*/*;q=0.7",
        ...(options.headers || {})
      }
    });
  } finally {
    clearTimeout(timeout);
  }
}

async function duckDuckGoInstantSearch(query) {
  const url = `https://api.duckduckgo.com/?q=${encodeURIComponent(query)}&format=json&no_html=1&skip_disambig=1`;
  const response = await fetchWithTimeout(url, { headers: { "Accept": "application/json" } }, 7000);
  if (!response.ok) return [];
  const json = await response.json();
  const results = [];

  if (json.AbstractText) {
    results.push({
      title: json.Heading || "DuckDuckGo instant answer",
      url: json.AbstractURL || url,
      snippet: json.AbstractText
    });
  }

  const related = Array.isArray(json.RelatedTopics) ? json.RelatedTopics : [];
  for (const item of related) {
    if (results.length >= 5) break;
    if (item.Text && item.FirstURL) {
      results.push({ title: item.Text.split(" - ")[0], url: item.FirstURL, snippet: item.Text });
    } else if (Array.isArray(item.Topics)) {
      for (const sub of item.Topics) {
        if (results.length >= 5) break;
        if (sub.Text && sub.FirstURL) results.push({ title: sub.Text.split(" - ")[0], url: sub.FirstURL, snippet: sub.Text });
      }
    }
  }

  return results;
}

async function duckDuckGoHtmlSearch(query) {
  const url = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`;
  const response = await fetchWithTimeout(url, {
    method: "GET",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded"
    }
  }, 9000);

  if (!response.ok) {
    throw new Error(`DuckDuckGo HTML search failed with status ${response.status}`);
  }

  const html = await response.text();
  const blocks = html.split(/<div class="result results_links|<div class="web-result/g).slice(1);
  const results = [];

  for (const block of blocks) {
    if (results.length >= 8) break;
    const linkMatch = block.match(/<a[^>]+class="result__a"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i);
    if (!linkMatch) continue;

    const rawUrl = cleanUrl(linkMatch[1]);
    const title = stripTags(linkMatch[2]);
    const snippetMatch = block.match(/<a[^>]+class="result__snippet"[^>]*>([\s\S]*?)<\/a>/i) || block.match(/<div[^>]+class="result__snippet"[^>]*>([\s\S]*?)<\/div>/i);
    const snippet = snippetMatch ? stripTags(snippetMatch[1]) : "";

    if (!title || !rawUrl || rawUrl.includes("duckduckgo.com/y.js")) continue;
    results.push({ title, url: rawUrl, snippet });
  }

  return results;
}

async function fetchPageText(result) {
  if (!result?.url || !/^https?:\/\//i.test(result.url)) return null;
  if (/\.pdf($|\?)/i.test(result.url)) return null;

  try {
    const response = await fetchWithTimeout(result.url, {}, 6000);
    const type = response.headers.get("content-type") || "";
    if (!response.ok || !/text\/html|application\/xhtml\+xml|text\/plain/i.test(type)) return null;

    let html = await response.text();
    html = html.slice(0, 500000);
    const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    const pageTitle = titleMatch ? stripTags(titleMatch[1]) : result.title;

    html = html
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
      .replace(/<svg[\s\S]*?<\/svg>/gi, " ");

    let text = stripTags(html);
    text = text.replace(/\s+/g, " ").trim();
    if (text.length < 250) return null;

    return {
      title: pageTitle || result.title,
      url: result.url,
      source: hostnameOf(result.url),
      text: text.slice(0, 2500)
    };
  } catch {
    return null;
  }
}

async function searchInternet(question, mode = "standard") {
  const baseQuery = String(question || "").trim();
  const query = /bcats|building|timber|workshop|construction|ncea|unit standard|nzqa|new zealand|nz/i.test(baseQuery)
    ? baseQuery
    : `${baseQuery} New Zealand building BCATS`;

  const resultsMap = new Map();
  const addResults = (items) => {
    for (const item of items || []) {
      if (!item?.url || !item?.title) continue;
      const key = item.url.split("#")[0];
      if (!resultsMap.has(key)) resultsMap.set(key, item);
    }
  };

  let searchNotes = [];
  try {
    addResults(await duckDuckGoInstantSearch(query));
  } catch (error) {
    searchNotes.push(`Instant search failed: ${error.message}`);
  }

  try {
    addResults(await duckDuckGoHtmlSearch(query));
  } catch (error) {
    searchNotes.push(`Web search failed: ${error.message}`);
  }

  let results = Array.from(resultsMap.values()).slice(0, mode === "detailed" ? 8 : 5);

  const pagesToFetch = results.slice(0, mode === "detailed" ? 4 : 3);
  const pageTexts = (await Promise.all(pagesToFetch.map(fetchPageText))).filter(Boolean);

  if (results.length === 0 && pageTexts.length === 0) {
    return {
      ok: false,
      query,
      context: `Internet search was attempted for: ${query}\nNo usable web results were returned. ${searchNotes.join(" ")}`,
      results: [],
      notes: searchNotes
    };
  }

  const resultLines = results.map((r, i) => {
    const snippet = r.snippet ? ` - ${r.snippet}` : "";
    return `${i + 1}. ${r.title} (${hostnameOf(r.url)})\nURL: ${r.url}${snippet}`;
  }).join("\n\n");

  const pageLines = pageTexts.map((p, i) => {
    return `PAGE ${i + 1}: ${p.title} (${p.source})\nURL: ${p.url}\n${p.text}`;
  }).join("\n\n---\n\n");

  return {
    ok: true,
    query,
    context: `Internet search query: ${query}\n\nSearch results:\n${resultLines}\n\nFetched page excerpts:\n${pageLines || "No page excerpts could be fetched."}\n\nSearch notes: ${searchNotes.join(" ") || "none"}`,
    results,
    pages: pageTexts,
    notes: searchNotes
  };
}

async function buildPrompt({ question, mode = "standard", useWeb = true, useKnowledge = true }) {
  const answerLengthInstruction = mode === "detailed"
    ? "Give a detailed, useful answer. Use clear headings, bullet points, examples, and step-by-step guidance when helpful."
    : mode === "short"
      ? "Give a short direct answer first, then key reminders."
      : "Give a clear student-friendly answer with enough detail to be useful.";

  const knowledgeBase = useKnowledge ? getRelevantKnowledgeBase(question, mode) : "BCATS knowledge base was turned off for this question.";
  const webSearch = useWeb ? await searchInternet(question, mode) : { ok: false, context: "Internet search was turned off for this question." };

  return `You are a helpful Technology Department chatbot for New Zealand secondary students doing a BCATS building course.

You are less restricted than a knowledge-base-only bot. You may use:
1. The BCATS course knowledge base excerpts.
2. Internet search results and fetched page excerpts.
3. Your general knowledge when the answer is a general learning explanation.

Important rules:
- Use NZ English.
- Be practical, clear, and student-friendly.
- Do not show hidden reasoning or chain-of-thought. Give the final answer only.
- Do not invent school-specific rules, due dates, assessment conditions, safety permissions, or teacher decisions.
- Do not provide a final assessment response that a student can submit as their own work.
- You may explain, guide, define terms, give examples, and help students understand the next step.
- For workshop, tool, machinery, or safety questions, remind students to follow teacher instructions and local workshop rules.
- If internet search results conflict with the BCATS course information, say that the student should check with the teacher.
- If you use web information, include a small "Sources checked" line with the source names or URLs when helpful.
- ${answerLengthInstruction}

BCATS knowledge base excerpts:
${knowledgeBase}

Internet search information:
${webSearch.context}

Student question:
${question}

Answer:`;
}

function buildNvidiaPayload({ prompt, stream = true }) {
  return {
    model: DEFAULT_MODEL,
    messages: [
      {
        role: "user",
        content: prompt
      }
    ],
    max_tokens: 4096,
    temperature: 1.0,
    top_p: 0.95,
    stream,
    chat_template_kwargs: {
      enable_thinking: true
    }
  };
}

async function callNvidia(payload, stream = true) {
  const apiKey = getNvidiaApiKey();
  if (!apiKey) {
    throw new Error("NVIDIA_API_KEY is missing. Add it as a Render environment variable, or create api_key.local.txt for local testing.");
  }

  return await fetch(NVIDIA_INVOKE_URL, {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      "Accept": stream ? "text/event-stream" : "application/json"
    },
    body: JSON.stringify(payload)
  });
}

function extractTokenFromSseData(dataText) {
  if (!dataText || dataText === "[DONE]") return "";
  try {
    const json = JSON.parse(dataText);
    return (
      json?.choices?.[0]?.delta?.content ||
      json?.choices?.[0]?.message?.content ||
      json?.choices?.[0]?.text ||
      ""
    );
  } catch {
    return "";
  }
}

async function relayNvidiaSseToPlainText(nvidiaResponse, res) {
  if (!nvidiaResponse.body) {
    res.end("No response body was returned by NVIDIA.");
    return;
  }

  const reader = nvidiaResponse.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;

    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() || "";

    for (const line of lines) {
      if (!line.startsWith("data:")) continue;
      const dataText = line.slice(5).trim();
      if (dataText === "[DONE]") continue;
      const token = extractTokenFromSseData(dataText);
      if (token) res.write(token);
    }
  }

  if (buffer.startsWith("data:")) {
    const token = extractTokenFromSseData(buffer.slice(5).trim());
    if (token) res.write(token);
  }

  res.end();
}

async function handleChatStream(req, res) {
  try {
    const bodyText = await readRequestBody(req);
    const body = bodyText ? JSON.parse(bodyText) : {};
    const question = String(body.question || "").trim();
    const mode = ["short", "standard", "detailed"].includes(body.mode) ? body.mode : "standard";
    const useWeb = body.useWeb !== false;
    const useKnowledge = body.useKnowledge !== false;

    if (!question) {
      return sendJson(res, 400, { ok: false, message: "Please enter a question." });
    }

    const prompt = await buildPrompt({ question, mode, useWeb, useKnowledge });
    const payload = buildNvidiaPayload({ prompt, stream: true });
    const nvidiaResponse = await callNvidia(payload, true);

    if (!nvidiaResponse.ok) {
      const errorText = await nvidiaResponse.text();
      let parsed;
      try { parsed = JSON.parse(errorText); } catch { parsed = { raw: errorText }; }
      return sendJson(res, 502, {
        ok: false,
        status: nvidiaResponse.status,
        message: `NVIDIA request failed with status ${nvidiaResponse.status}.`,
        data: parsed
      });
    }

    res.writeHead(200, {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      "Connection": "keep-alive",
      "Access-Control-Allow-Origin": "*"
    });

    await relayNvidiaSseToPlainText(nvidiaResponse, res);
  } catch (error) {
    if (!res.headersSent) {
      sendJson(res, 500, { ok: false, message: error.message, stack: error.stack });
    } else {
      res.write(`\n\n[Server error: ${error.message}]`);
      res.end();
    }
  }
}

async function handleTestNvidia(req, res) {
  try {
    const prompt = "Answer in one short sentence: What is PPE in a school workshop?";
    const payload = buildNvidiaPayload({ prompt, stream: false });
    const nvidiaResponse = await callNvidia(payload, false);
    const text = await nvidiaResponse.text();
    let data;
    try { data = JSON.parse(text); } catch { data = { raw: text }; }

    if (!nvidiaResponse.ok) {
      return sendJson(res, 502, {
        ok: false,
        status: nvidiaResponse.status,
        message: `NVIDIA request failed with status ${nvidiaResponse.status}.`,
        data
      });
    }

    sendJson(res, 200, {
      ok: true,
      status: nvidiaResponse.status,
      model: DEFAULT_MODEL,
      answer: data?.choices?.[0]?.message?.content || data?.choices?.[0]?.text || "No answer field found.",
      raw: data
    });
  } catch (error) {
    sendJson(res, 500, { ok: false, message: error.message, stack: error.stack });
  }
}

async function handleTestSearch(req, res) {
  try {
    const bodyText = await readRequestBody(req);
    const body = bodyText ? JSON.parse(bodyText) : {};
    const q = String(body.q || "What is the most common exotic timber grown in plantations in New Zealand?").trim();
    const result = await searchInternet(q, "standard");
    sendJson(res, 200, result);
  } catch (error) {
    sendJson(res, 500, { ok: false, message: error.message, stack: error.stack });
  }
}

function serveStatic(req, res) {
  const url = new URL(req.url, `http://${req.headers.host}`);
  let pathname = decodeURIComponent(url.pathname);

  if (pathname === "/") pathname = "/public/index.html";
  else if (pathname === "/knowledge_base.txt") pathname = "/knowledge_base.txt";
  else if (pathname === "/favicon.ico") {
    res.writeHead(204);
    res.end();
    return;
  } else pathname = `/public${pathname}`;

  const filePath = path.join(__dirname, pathname);
  if (!filePath.startsWith(__dirname)) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }

  fs.readFile(filePath, (error, data) => {
    if (error) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("File not found");
      return;
    }

    res.writeHead(200, { "Content-Type": getContentType(filePath) });
    res.end(data);
  });
}

const server = http.createServer(async (req, res) => {
  if (req.method === "OPTIONS") {
    res.writeHead(204, {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type"
    });
    res.end();
    return;
  }

  const url = new URL(req.url, `http://${req.headers.host}`);

  if (req.method === "GET" && url.pathname === "/api/health") {
    return sendJson(res, 200, {
      ok: true,
      message: "Server is running.",
      model: DEFAULT_MODEL,
      internetSearch: "enabled when checkbox is ticked",
      node: process.version,
      hasNvidiaApiKey: Boolean(getNvidiaApiKey())
    });
  }

  if (req.method === "POST" && url.pathname === "/api/test-nvidia") return handleTestNvidia(req, res);
  if (req.method === "POST" && url.pathname === "/api/test-search") return handleTestSearch(req, res);
  if (req.method === "POST" && url.pathname === "/api/chat-stream") return handleChatStream(req, res);

  if (req.method === "GET") return serveStatic(req, res);

  sendJson(res, 405, { ok: false, message: "Method not allowed." });
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`BCATS Internet Chatbot running on port ${PORT}`);
  console.log("Local testing: open http://localhost:" + PORT);
});
