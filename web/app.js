// Recruiter Sim — frontend da chamada.
"use strict";

const $ = (id) => document.getElementById(id);

// Ajustes de detecção de voz (VAD)
const VAD = {
  silenceMs: 2600,        // silêncio após a fala que encerra a resposta
  minSpeechMs: 400,       // fala mínima para considerar que começou a responder
  calibrateMs: 600,       // mede o ruído ambiente no início de cada escuta
  minThreshold: 0.012,
  maxAnswerMs: 4 * 60 * 1000,
};

const state = {
  config: null,
  sessionId: null,
  stream: null,
  audioCtx: null,
  analyser: null,
  recorder: null,
  chunks: [],
  listening: false,
  lastSpoken: "",
  startedAt: 0,
  busy: false,
  report: null,
};

// ------------------------------------------------------------ util UI
function setScreen(id) {
  document.querySelectorAll(".screen").forEach((s) => s.classList.toggle("active", s.id === id));
}
function setState(text) { $("state-label").textContent = text; }
function addCaption(who, text) {
  if (!text) return;
  const p = document.createElement("p");
  const span = document.createElement("span");
  span.className = "who " + (who === "ai" ? "ai" : "me");
  span.textContent = who === "ai" ? state.config.interviewer_name + ":" : "Você:";
  p.appendChild(span);
  p.appendChild(document.createTextNode(text));
  $("captions").appendChild(p);
  $("captions").scrollTop = $("captions").scrollHeight;
}
function setProgress(p) { if (p) $("progress").textContent = `${p.current} / ${p.total}`; }
function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

async function api(path, opts = {}) {
  const r = await fetch(path, opts);
  if (!r.ok) {
    let msg = r.statusText;
    try { msg = (await r.json()).detail || msg; } catch { /* sem json */ }
    throw new Error(msg);
  }
  return r;
}

// ------------------------------------------------------------ init
(async function init() {
  try {
    state.config = await (await api("/api/config")).json();
  } catch (e) {
    $("setup-status").textContent = "Servidor indisponível: " + e.message;
    $("setup-status").classList.add("error");
    return;
  }
  const c = state.config;
  $("num-questions").value = c.num_questions;
  $("interviewer-name").textContent = c.interviewer_name;
  $("avatar-initial").textContent = c.interviewer_name.charAt(0).toUpperCase();
  $("room-title").textContent = `Entrevista técnica · ${c.company_name}`;
  $("provider-info").textContent = `Modelo: ${c.llm_provider} / ${c.llm_model} · Voz: ${c.tts_engine}`;
})();

// ------------------------------------------------------------ setup
$("setup-form").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const btn = $("start-btn");
  const status = $("setup-status");
  status.classList.remove("error");
  btn.disabled = true;

  try {
    status.textContent = "Pedindo acesso à câmera e ao microfone…";
    await setupMedia();

    status.textContent = "Lendo o currículo e preparando as perguntas (pode levar até 1 minuto)…";
    const fd = new FormData(ev.target);
    const res = await (await api("/api/session", { method: "POST", body: fd })).json();
    state.sessionId = res.session_id;
    $("room-title").textContent = `Entrevista técnica · ${fd.get("role")}`;

    setScreen("room");
    startClock();
    setProgress(res.progress);
    await interviewerSays(res.spoken);
  } catch (e) {
    status.textContent = "Erro: " + e.message;
    status.classList.add("error");
    btn.disabled = false;
  }
});

async function setupMedia() {
  state.stream = await navigator.mediaDevices.getUserMedia({
    video: { width: 1280, height: 720 },
    audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
  });
  $("self-video").srcObject = state.stream;
  state.audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  const src = state.audioCtx.createMediaStreamSource(new MediaStream(state.stream.getAudioTracks()));
  state.analyser = state.audioCtx.createAnalyser();
  state.analyser.fftSize = 1024;
  src.connect(state.analyser);
}

function startClock() {
  state.startedAt = Date.now();
  setInterval(() => {
    const s = Math.floor((Date.now() - state.startedAt) / 1000);
    $("clock").textContent = `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
  }, 1000);
}

// ------------------------------------------------------------ fala da IA
async function interviewerSays(text, { listenAfter = true } = {}) {
  state.lastSpoken = text;
  addCaption("ai", text);
  setControls({ done: false, repeat: false });
  setState(`${state.config.interviewer_name} está falando…`);
  $("avatar").classList.add("speaking");
  try {
    await speak(text);
  } finally {
    $("avatar").classList.remove("speaking");
  }
  if (listenAfter) startListening();
}

async function speak(text) {
  if (state.config.tts_engine === "kokoro") {
    try {
      const r = await api("/api/speak", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text }),
      });
      const url = URL.createObjectURL(await r.blob());
      await playAudio(url);
      URL.revokeObjectURL(url);
      return;
    } catch (e) {
      console.warn("TTS do servidor falhou, usando voz do navegador:", e);
    }
  }
  await browserSpeak(text);
}

function playAudio(url) {
  return new Promise((resolve) => {
    const a = new Audio(url);
    a.onended = resolve;
    a.onerror = resolve;
    a.play().catch(resolve);
  });
}

function browserSpeak(text) {
  return new Promise((resolve) => {
    if (!("speechSynthesis" in window)) return resolve();
    const u = new SpeechSynthesisUtterance(text);
    const lang = state.config.lang.toLowerCase().startsWith("pt") ? "pt-BR" : "en-US";
    u.lang = lang;
    const voices = speechSynthesis.getVoices().filter((v) => v.lang.replace("_", "-").startsWith(lang.slice(0, 2)));
    const female = voices.find((v) => /female|francisca|luciana|maria|vit[oó]ria|thalita|samantha/i.test(v.name));
    if (female || voices[0]) u.voice = female || voices[0];
    u.rate = 1.02;
    u.onend = resolve;
    u.onerror = resolve;
    speechSynthesis.cancel();
    speechSynthesis.speak(u);
  });
}

// ------------------------------------------------------------ escuta + VAD
function rms() {
  const buf = new Float32Array(state.analyser.fftSize);
  state.analyser.getFloatTimeDomainData(buf);
  let sum = 0;
  for (const v of buf) sum += v * v;
  return Math.sqrt(sum / buf.length);
}

function pickMime() {
  const types = ["audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus", "audio/mp4"];
  return types.find((t) => window.MediaRecorder && MediaRecorder.isTypeSupported(t)) || "";
}

function startListening() {
  if (!state.sessionId) return;
  if (state.audioCtx.state === "suspended") state.audioCtx.resume();

  const mime = pickMime();
  state.chunks = [];
  state.recorder = new MediaRecorder(new MediaStream(state.stream.getAudioTracks()), mime ? { mimeType: mime } : {});
  state.recorder.ondataavailable = (e) => e.data.size && state.chunks.push(e.data);
  state.recorder.start(250);
  state.listening = true;
  setControls({ done: true, repeat: true });
  setState("Sua vez — pode responder");
  $("mic-indicator").classList.add("live");

  const t0 = performance.now();
  let noise = 0, noiseN = 0, threshold = VAD.minThreshold;
  let speechStart = 0, speaking = false, lastVoice = 0;

  const tick = () => {
    if (!state.listening) return;
    const now = performance.now();
    const level = rms();
    $("mic-indicator").style.transform = `scale(${1 + Math.min(level * 25, 1.2)})`;

    if (now - t0 < VAD.calibrateMs) {
      noise += level; noiseN++;
      threshold = Math.max(VAD.minThreshold, (noise / noiseN) * 3);
    } else if (level > threshold) {
      if (!speechStart) speechStart = now;
      if (now - speechStart > VAD.minSpeechMs) speaking = true;
      lastVoice = now;
    } else if (!speaking) {
      speechStart = 0;
    }

    if (speaking && now - lastVoice > VAD.silenceMs) return finishAnswer();
    if (now - t0 > VAD.maxAnswerMs) return finishAnswer();
    if (speaking) setState("Ouvindo…");
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

function stopRecorder() {
  return new Promise((resolve) => {
    const rec = state.recorder;
    if (!rec || rec.state === "inactive") return resolve(null);
    rec.onstop = () => resolve(new Blob(state.chunks, { type: rec.mimeType || "audio/webm" }));
    rec.stop();
  });
}

async function finishAnswer({ typed = null } = {}) {
  if (!state.listening || state.busy) return;
  state.listening = false;
  state.busy = true;
  $("mic-indicator").classList.remove("live");
  $("mic-indicator").style.transform = "";
  setControls({ done: false, repeat: false });

  const blob = await stopRecorder();
  const fd = new FormData();
  if (typed !== null) {
    fd.append("text", typed);
  } else if (blob && blob.size > 0) {
    const ext = (blob.type.includes("mp4") ? "mp4" : blob.type.includes("ogg") ? "ogg" : "webm");
    fd.append("audio", blob, `answer.${ext}`);
  }

  setState(typed !== null ? "Processando…" : "Transcrevendo…");
  $("avatar").classList.add("thinking");
  try {
    const res = await (await api(`/api/session/${state.sessionId}/answer`, { method: "POST", body: fd })).json();
    addCaption("me", res.transcript || "(sem resposta)");
    setProgress(res.progress);
    $("avatar").classList.remove("thinking");
    state.busy = false;
    if (res.done) {
      await interviewerSays(res.spoken, { listenAfter: false });
      return showReport();
    }
    await interviewerSays(res.spoken);
  } catch (e) {
    $("avatar").classList.remove("thinking");
    state.busy = false;
    setState("Erro: " + e.message + " — tente responder de novo");
    startListening();
  }
}

function setControls({ done, repeat }) {
  $("done-btn").disabled = !done;
  $("repeat-btn").disabled = !repeat;
}

$("done-btn").addEventListener("click", () => finishAnswer());
$("repeat-btn").addEventListener("click", async () => {
  if (!state.listening) return;
  state.listening = false;
  await stopRecorder();
  $("mic-indicator").classList.remove("live");
  await interviewerSays(state.lastSpoken);
});
$("type-btn").addEventListener("click", () => {
  $("type-form").classList.toggle("hidden");
  $("type-input").focus();
});
$("type-form").addEventListener("submit", (ev) => {
  ev.preventDefault();
  const v = $("type-input").value.trim();
  if (!v || !state.listening) return;
  $("type-input").value = "";
  finishAnswer({ typed: v });
});
$("end-btn").addEventListener("click", async () => {
  if (!state.sessionId) return;
  if (!confirm("Encerrar a entrevista agora e ver a avaliação das perguntas respondidas?")) return;
  state.listening = false;
  await stopRecorder();
  speechSynthesis?.cancel?.();
  showReport();
});

// ------------------------------------------------------------ relatório
async function showReport() {
  state.listening = false;
  state.stream?.getTracks().forEach((t) => t.stop());
  setScreen("report");
  try {
    state.report = await (await api(`/api/session/${state.sessionId}/report`, { method: "POST" })).json();
    renderReport(state.report);
  } catch (e) {
    $("report-loading").innerHTML =
      `<p>Não consegui gerar a avaliação: ${esc(e.message)}</p><button id="retry-report">Tentar de novo</button>`;
    $("retry-report").onclick = () => {
      $("report-loading").innerHTML = '<div class="spinner"></div><p>Tentando de novo…</p>';
      showReport();
    };
  }
}

function color(score10) {
  return score10 >= 7.5 ? "var(--ok)" : score10 >= 5 ? "var(--warn)" : "var(--bad)";
}

function renderReport(r) {
  const overall = Number(r.overall_score) || 0;
  const recColor = { "Fortemente recomendado": "var(--ok)", "Recomendado": "var(--ok)", "Talvez": "var(--warn)" }[r.recommendation] || "var(--bad)";
  const comps = (r.competencies || []).map((c) => `
    <div class="comp">
      <div class="comp-head"><span>${esc(c.name)}</span><span>${esc(c.score)}/10</span></div>
      <div class="bar"><span style="width:${(Number(c.score) || 0) * 10}%;background:${color(Number(c.score) || 0)}"></span></div>
      <div class="muted small">${esc(c.comment)}</div>
    </div>`).join("");
  const transcript = r.transcript || [];
  const qs = (r.questions || []).map((q, i) => {
    const t = transcript[(Number(q.index) || i + 1) - 1];
    return `
    <details>
      <summary><span class="qscore" style="color:${color(Number(q.score) || 0)}">${esc(q.score)}/10</span>
        <span>${esc(t ? t.question : `Pergunta ${q.index}`)}</span></summary>
      <dl class="body">
        ${q.evidence ? `<dt>O que você disse</dt><dd>“${esc(q.evidence)}”</dd>` : ""}
        <dt>Pontos fortes</dt><dd>${esc(q.strengths) || "—"}</dd>
        <dt>Lacunas</dt><dd>${esc(q.gaps) || "—"}</dd>
        <dt>Uma resposta forte cobriria</dt><dd>${esc(q.ideal_answer) || "—"}</dd>
      </dl>
    </details>`;
  }).join("");

  $("report-body").innerHTML = `
    <div class="card hero">
      <div class="score-ring" style="border:6px solid ${color(overall / 10)}">${overall}</div>
      <div style="flex:1;min-width:240px">
        <span class="rec" style="background:${recColor};color:#202124">${esc(r.recommendation)}</span>
        <div class="muted small">${esc(r.role)} · ${esc(r.seniority)} · ${esc(r.answered)} de ${esc(r.total)} perguntas respondidas</div>
        <p>${esc(r.summary)}</p>
      </div>
    </div>
    <div class="card"><h2>Competências</h2>${comps || '<p class="muted">—</p>'}</div>
    <div class="card"><h2>Pergunta a pergunta</h2>${qs}</div>
    <div class="card"><h2>Comunicação</h2><p>${esc(r.communication)}</p></div>
    <div class="card"><h2>Seus pontos fortes</h2><ul class="plan">${(r.top_strengths || []).map((s) => `<li>${esc(s)}</li>`).join("")}</ul></div>
    <div class="card"><h2>Plano de melhoria</h2><ul class="plan">${(r.improvement_plan || []).map((s) => `<li>${esc(s)}</li>`).join("")}</ul></div>
    <div class="actions">
      <button class="primary" id="dl-md">Baixar relatório (.md)</button>
      <button id="print-btn">Imprimir / PDF</button>
      <button id="again-btn">Nova entrevista</button>
    </div>`;
  $("report-loading").classList.add("hidden");
  $("report-body").classList.remove("hidden");
  $("dl-md").onclick = () => downloadMarkdown(r);
  $("print-btn").onclick = () => { document.querySelectorAll("details").forEach((d) => (d.open = true)); window.print(); };
  $("again-btn").onclick = () => location.reload();
}

function downloadMarkdown(r) {
  const transcript = r.transcript || [];
  const lines = [
    `# Avaliação — ${r.role} (${r.seniority})`, "",
    `**Nota geral:** ${r.overall_score}/100 · **Recomendação:** ${r.recommendation}`,
    `**Data:** ${r.date} · **Respondidas:** ${r.answered}/${r.total}`, "",
    r.summary || "", "", "## Competências", "",
    ...(r.competencies || []).map((c) => `- **${c.name}** — ${c.score}/10: ${c.comment}`), "",
    "## Pergunta a pergunta", "",
  ];
  (r.questions || []).forEach((q, i) => {
    const t = transcript[(Number(q.index) || i + 1) - 1];
    lines.push(`### ${q.index || i + 1}. ${t ? t.question : ""} — ${q.score}/10`, "");
    if (t) t.exchange.forEach((x) => lines.push(`> **${x.role === "interviewer" ? "Entrevistador" : "Você"}:** ${x.text}`, ">"));
    lines.push("", `- **Pontos fortes:** ${q.strengths || "—"}`, `- **Lacunas:** ${q.gaps || "—"}`,
      `- **Resposta forte cobriria:** ${q.ideal_answer || "—"}`, "");
  });
  lines.push("## Comunicação", "", r.communication || "", "", "## Pontos fortes", "",
    ...(r.top_strengths || []).map((s) => `- ${s}`), "", "## Plano de melhoria", "",
    ...(r.improvement_plan || []).map((s) => `- ${s}`), "");
  const blob = new Blob([lines.join("\n")], { type: "text/markdown" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `avaliacao-entrevista-${(r.date || "").slice(0, 10)}.md`;
  a.click();
}
