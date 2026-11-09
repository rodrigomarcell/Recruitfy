// Recruiter Sim — frontend da chamada.
"use strict";

const $ = (id) => document.getElementById(id);

// Ajustes de detecção de voz (VAD)
const VAD = {
  silenceMs: 2000,        // silêncio após a fala que encerra a resposta (reduzido p/ mais agilidade)
  minSpeechMs: 300,       // fala mínima para considerar que começou a responder
  calibrateMs: 400,       // mede o ruído ambiente no início de cada escuta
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
// Mostra quanto tempo uma espera está levando; devolve a função que para o cronômetro.
function waitState(label) {
  const t0 = Date.now();
  setState(label + "…");
  const id = setInterval(() => setState(`${label}… ${Math.round((Date.now() - t0) / 1000)}s`), 1000);
  return () => clearInterval(id);
}
function addCaption(who, text = "") {
  const p = document.createElement("p");
  const span = document.createElement("span");
  span.className = "who " + (who === "ai" ? "ai" : "me");
  span.textContent = who === "ai" ? state.config.interviewer_name + ":" : "Você:";
  const body = document.createElement("span");
  body.className = "text";
  body.textContent = text;
  p.appendChild(span);
  p.appendChild(document.createTextNode(" "));
  p.appendChild(body);
  $("captions").appendChild(p);
  scrollCaptions();
  return body;
}
function scrollCaptions() { $("captions").scrollTop = $("captions").scrollHeight; }
// Mostra o texto até `chars` caracteres, sempre completando a palavra atual.
function revealTo(el, text, chars) {
  let end = Math.max(0, Math.min(text.length, Math.round(chars)));
  if (end > 0 && end < text.length) {
    const sp = text.indexOf(" ", end);
    end = sp === -1 ? text.length : sp;
  }
  if (el.textContent.length !== end) {
    el.textContent = text.slice(0, end);
    scrollCaptions();
  }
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
  pollStatus();
})();

// Espera os modelos de voz carregarem (na 1ª vez eles são baixados).
async function pollStatus() {
  const btn = $("start-btn");
  try {
    const st = await (await api("/api/status")).json();
    if (st.stt === "idle" || st.stt === "loading" || st.tts === "loading") {
      btn.disabled = true;
      btn.textContent = st.stt === "ready" ? "Preparando a voz da IA…" : "Preparando reconhecimento de voz…";
      $("setup-status").textContent = "Na primeira vez os modelos de voz são baixados (centenas de MB). Aguarde.";
      setTimeout(pollStatus, 1500);
      return;
    }
    btn.disabled = false;
    btn.textContent = "Entrar na entrevista";
    const notes = [];
    if (st.stt.startsWith("error")) notes.push("Reconhecimento de voz indisponível — responda pelo botão Digitar. (" + st.stt + ")");
    if (st.tts.startsWith("error")) {
      notes.push("Voz da IA indisponível, usando a voz do navegador. (" + st.tts + ")");
      state.config.tts_engine = "browser";
    }
    $("setup-status").textContent = notes.join(" ");
    $("setup-status").classList.toggle("error", notes.length > 0);
  } catch {
    setTimeout(pollStatus, 3000);
  }
}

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

    status.textContent = "";
    const fd = new FormData(ev.target);
    showPrep();
    setPrep("read", "active", "Extraindo o texto do arquivo…");
    const job = await (await api("/api/session", { method: "POST", body: fd })).json();
    setPrep("read", "done");
    const res = await waitForPlan(job.job_id);
    setPrep("room", "active", "Conectando…");
    state.sessionId = res.session_id;
    $("room-title").textContent = `Entrevista técnica · ${fd.get("role")}`;

    setScreen("room");
    startClock();
    setProgress(res.progress);
    await interviewerSays(res.spoken);
  } catch (e) {
    const active = $("prep").querySelector("li.active");
    if (active) active.className = "error";
    status.textContent = "Erro: " + e.message;
    status.classList.add("error");
    btn.disabled = false;
  }
});

// ------------------------------------------------------------ progresso da preparação
const PREP_STEPS = [
  ["read", "Ler o currículo"],
  ["plan", "Montar o roteiro da entrevista"],
  ["room", "Abrir a sala"],
];

function showPrep() {
  const ol = $("prep");
  ol.innerHTML = "";
  for (const [id, label] of PREP_STEPS) {
    const li = document.createElement("li");
    li.dataset.step = id;
    li.innerHTML = '<span class="ic"></span><div><div class="lbl"></div><div class="sub"></div>' +
      '<div class="bar hidden"><span></span></div></div>';
    li.querySelector(".lbl").textContent = label;
    ol.appendChild(li);
  }
  ol.classList.remove("hidden");
}

function setPrep(id, status, sub = "", fraction = null) {
  const li = $("prep").querySelector(`[data-step="${id}"]`);
  if (!li) return;
  li.className = status;
  li.querySelector(".sub").textContent = sub;
  const bar = li.querySelector(".bar");
  bar.classList.toggle("hidden", fraction === null);
  if (fraction !== null) bar.firstElementChild.style.width = Math.round(fraction * 100) + "%";
}

// Acompanha a geração do roteiro no servidor até ficar pronto.
async function waitForPlan(jobId) {
  const model = state.config.llm_model;
  for (;;) {
    await new Promise((r) => setTimeout(r, 600));
    const j = await (await api(`/api/jobs/${jobId}`)).json();
    if (j.stage === "error") throw new Error(j.error);
    if (j.stage === "done") {
      setPrep("plan", "done", `${j.result.progress.total} perguntas em ${j.elapsed}s`);
      return j.result;
    }
    if (j.stage === "thinking") {
      setPrep("plan", "active", `${model} está analisando seu currículo e a vaga… ${j.elapsed}s`);
    } else {
      setPrep("plan", "active", `Escrevendo as perguntas: ${j.questions} de ${j.total} · ${j.elapsed}s`,
        j.questions / j.total);
    }
  }
}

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
  const el = addCaption("ai", "");
  setControls({ done: false, repeat: false });
  setState(`${state.config.interviewer_name} está falando…`);
  $("avatar").classList.add("speaking");
  try {
    await speak(text, (chars) => revealTo(el, text, chars));
  } finally {
    el.textContent = text;
    scrollCaptions();
    $("avatar").classList.remove("speaking");
  }
  if (listenAfter) startListening();
}

async function speak(text, onProgress = () => {}) {
  if (state.config.tts_engine === "kokoro") {
    try {
      const r = await api("/api/speak", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text }),
      });
      const url = URL.createObjectURL(await r.blob());
      await playAudio(url, text, onProgress);
      URL.revokeObjectURL(url);
      return;
    } catch (e) {
      console.warn("TTS do servidor falhou, usando voz do navegador:", e);
    }
  }
  await browserSpeak(text, onProgress);
}

// Áudio gerado no servidor: a legenda acompanha a posição da reprodução.
function playAudio(url, text, onProgress) {
  return new Promise((resolve) => {
    const a = new Audio(url);
    let raf = 0;
    const tick = () => {
      if (a.duration && isFinite(a.duration)) onProgress((a.currentTime / a.duration) * text.length);
      raf = requestAnimationFrame(tick);
    };
    const done = () => { cancelAnimationFrame(raf); onProgress(text.length); resolve(); };
    a.onplay = () => { raf = requestAnimationFrame(tick); };
    a.onended = done;
    a.onerror = done;
    a.play().catch(done);
  });
}

const BROWSER_RATE = 1.02;
const CHARS_PER_SEC = 14.5; // ritmo médio de fala em pt-BR, usado quando a voz não informa as palavras

function pickVoice() {
  const lang = state.config.lang.toLowerCase().startsWith("pt") ? "pt" : "en";
  const voices = speechSynthesis.getVoices().filter((v) => v.lang.toLowerCase().replace("_", "-").startsWith(lang));
  return voices.find((v) => /female|francisca|luciana|maria|vit[oó]ria|thalita|samantha/i.test(v.name)) || voices[0] || null;
}

// Voz do navegador: fala frase a frase (o Chrome corta falas longas) e a legenda
// segue os eventos de palavra quando a voz os emite, ou uma estimativa de tempo.
async function browserSpeak(text, onProgress) {
  if (!("speechSynthesis" in window)) { onProgress(text.length); return; }
  speechSynthesis.cancel();
  const voice = pickVoice();
  const parts = text.match(/[^.!?]+[.!?]*\s*/g) || [text];
  let offset = 0;
  for (const part of parts) {
    await speakPart(part, voice, (n) => onProgress(offset + n));
    offset += part.length;
  }
  onProgress(text.length);
}

function speakPart(part, voice, onProgress) {
  return new Promise((resolve) => {
    const u = new SpeechSynthesisUtterance(part);
    u.lang = state.config.lang.toLowerCase().startsWith("pt") ? "pt-BR" : "en-US";
    if (voice) u.voice = voice;
    u.rate = BROWSER_RATE;
    let boundary = -1, start = 0, timer = 0, finished = false;
    const done = () => {
      if (finished) return;
      finished = true;
      clearInterval(timer);
      clearTimeout(guard);
      onProgress(part.length);
      resolve();
    };
    u.onstart = () => {
      start = performance.now();
      timer = setInterval(() => {
        const est = ((performance.now() - start) / 1000) * CHARS_PER_SEC * BROWSER_RATE;
        onProgress(Math.min(part.length, boundary >= 0 ? boundary : est));
      }, 60);
    };
    u.onboundary = (e) => { boundary = e.charIndex + (e.charLength || 0); };
    u.onend = done;
    u.onerror = done;
    // Rede de segurança: alguns navegadores nunca disparam onend.
    const guard = setTimeout(done, (part.length / (CHARS_PER_SEC * BROWSER_RATE)) * 2000 + 4000);
    speechSynthesis.speak(u);
  });
}

// ------------------------------------------------------------ legenda ao vivo da sua fala
const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;

function startLiveCaption() {
  state.liveEl = null;
  if (!SpeechRec || !state.config.live_captions) return;
  const rec = new SpeechRec();
  rec.lang = state.config.lang.toLowerCase().startsWith("pt") ? "pt-BR" : "en-US";
  rec.continuous = true;
  rec.interimResults = true;
  let finals = "";
  rec.onresult = (e) => {
    let interim = "";
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const t = e.results[i][0].transcript;
      if (e.results[i].isFinal) finals += t + " ";
      else interim += t;
    }
    const text = (finals + interim).trim();
    if (!text) return;
    if (!state.liveEl) {
      state.liveEl = addCaption("me", "");
      state.liveEl.classList.add("live");
    }
    state.liveEl.textContent = text;
    scrollCaptions();
  };
  // O Chrome encerra o reconhecimento após pausas; reinicia enquanto ainda for sua vez.
  rec.onend = () => {
    if (state.liveRec === rec && state.listening) {
      try { rec.start(); } catch { /* já reiniciando */ }
    }
  };
  rec.onerror = (e) => {
    if (e.error === "not-allowed" || e.error === "service-not-allowed") state.liveRec = null;
  };
  state.liveRec = rec;
  try { rec.start(); } catch { state.liveRec = null; }
}

function stopLiveCaption() {
  const rec = state.liveRec;
  state.liveRec = null;
  if (rec) { try { rec.stop(); } catch { /* ok */ } }
}

// Troca o texto ao vivo pela transcrição final do Whisper.
function finalizeLiveCaption(text) {
  if (state.liveEl) {
    state.liveEl.textContent = text;
    state.liveEl.classList.remove("live");
    state.liveEl = null;
    scrollCaptions();
  } else {
    addCaption("me", text);
  }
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
  startLiveCaption();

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
  stopLiveCaption();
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

  const stopWait = waitState(typed !== null ? "Analisando sua resposta" : "Transcrevendo e analisando sua resposta");
  $("avatar").classList.add("thinking");
  try {
    const res = await (await api(`/api/session/${state.sessionId}/answer`, { method: "POST", body: fd })).json();
    stopWait();
    state.failures = 0;
    finalizeLiveCaption(res.transcript || "(sem resposta)");
    setProgress(res.progress);
    $("avatar").classList.remove("thinking");
    state.busy = false;
    if (res.done) {
      await interviewerSays(res.spoken, { listenAfter: false });
      return showReport();
    }
    await interviewerSays(res.spoken);
  } catch (e) {
    stopWait();
    $("avatar").classList.remove("thinking");
    state.busy = false;
    state.failures = (state.failures || 0) + 1;
    if (state.liveEl) {
      state.liveEl.textContent = "(não consegui transcrever)";
      state.liveEl.classList.remove("live");
      state.liveEl = null;
    }
    if (state.failures >= 2) {
      // Para de insistir no microfone: libera a resposta digitada.
      setState("Erro: " + e.message + " — responda digitando");
      $("type-form").classList.remove("hidden");
      $("type-input").focus();
      state.listening = true;
      return;
    }
    setState("Erro: " + e.message + " — fale de novo");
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
  stopLiveCaption();
  if (state.liveEl) { state.liveEl.parentElement.remove(); state.liveEl = null; }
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
  stopLiveCaption();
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
