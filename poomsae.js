// ==========================================================================
// WT Poomsae Electronic Scoring System - Core Engine
// Supports 3/5/7 judges, independent High/Low drop, Cut-off & PK modes
// ==========================================================================

const pmChannel = new BroadcastChannel("tkd_poomsae_channel");

let pmState = {
  sessionId: Date.now().toString(),
  mode: "cutoff", // "cutoff" | "pk"
  judgeCount: 5, // 3 | 5 | 7
  matchId: "P101",
  division: "個人公認品勢組",
  corner: "blue", // "blue" | "red"
  athleteName: "",
  athleteTeam: "",
  poomsaeIndex: 1, // 1 | 2
  poomsae1Name: "高麗 (Koryo)",
  poomsae2Name: "金剛 (Keumgang)", // "" means NONE (single poomsae)
  poomsaeName: "高麗 (Koryo)",

  // Timer (counts up from 0:00, standard WT limit 30s - 90s)
  timerRunning: false,
  timerElapsed: 0, // seconds
  timerStartTimestamp: null,
  overtimeRedLight: false,

  // Red Light Violation System & Operator special deduction
  deduction: 0,
  redLights: [], // [{ id, type, label, deduction, dots, timestamp }]
  disqualified: false,
  dsqReason: "",
  showJudgeRedLight: true,
  lastRedAlertTimestamp: 0,

  // Judge submissions map: { "1": { judge, accuracy, presentation, presSpeed, presRhythm, presEnergy, total, minorCount, majorCount, submitted, status }, ... }
  judges: {},

  // Reveal & overlay states
  scoreRevealed: false,
  showOverlay: "none", // "none" | "ranking" | "pk"

  // Current athlete's 2-poomsae running scores (for quick display before/after recording)
  currentPoomsaeScores: {
    1: null, // { final, acc, pres, allTotal, poomsaeName }
    2: null
  },

  // Cut-off Ranking List: [{ id, name, team, corner, p1, p2, finalScore, avgPres, avgAllTotal }]
  rankings: [],

  // PK Match data
  pk: {
    blue: { name: "", team: "", p1: null, p2: null },
    red: { name: "", team: "", p1: null, p2: null }
  },

  timestamp: Date.now()
};

// ==========================================================================
// Audio Engine (Distinct Poomsae Reveal Chime & Subtle Notifications)
// ==========================================================================
let pmAudioCtx = null;

function initPmAudio() {
  if (!pmAudioCtx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (AC) pmAudioCtx = new AC();
  }
  if (pmAudioCtx && pmAudioCtx.state === "suspended") {
    pmAudioCtx.resume().catch(() => {});
  }
}

function playToneNote(freq, type, duration, delaySec = 0, vol = 0.2) {
  initPmAudio();
  if (!pmAudioCtx) return;
  try {
    const start = pmAudioCtx.currentTime + delaySec;
    const osc = pmAudioCtx.createOscillator();
    const gain = pmAudioCtx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, start);
    gain.gain.setValueAtTime(0.001, start);
    gain.gain.linearRampToValueAtTime(vol, start + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.001, start + duration);
    osc.connect(gain);
    gain.connect(pmAudioCtx.destination);
    osc.start(start);
    osc.stop(start + duration + 0.02);
  } catch (e) {}
}

// Prestigious Score Reveal Chime (C5 -> E5 -> G5 -> C6)
function playRevealChime() {
  playToneNote(523.25, "triangle", 0.22, 0, 0.22);
  playToneNote(659.25, "triangle", 0.22, 0.09, 0.22);
  playToneNote(783.99, "triangle", 0.26, 0.18, 0.24);
  playToneNote(1046.50, "sine", 0.55, 0.28, 0.26);
}

// Soft tick when a judge submits
function playJudgeSubmitTick() {
  playToneNote(880, "sine", 0.09, 0, 0.1);
}

// Gentle overtime alert at 90s (1:30)
function playOvertimeAlert() {
  playToneNote(440, "square", 0.18, 0, 0.18);
  playToneNote(440, "square", 0.22, 0.24, 0.18);
}

// ==========================================================================
// WT Poomsae Official Score Calculation (Independent High/Low Drop)
// ==========================================================================
function calculatePoomsaeResult(judgesMap, judgeCount, deduction = 0) {
  const valid = [];
  for (let i = 1; i <= judgeCount; i++) {
    const j = judgesMap && judgesMap[String(i)];
    if (j && j.submitted) {
      valid.push({
        judge: i,
        accuracy: Number(j.accuracy) || 0,
        presentation: Number(j.presentation) || 0
      });
    }
  }

  const res = {
    submittedCount: valid.length,
    judgeCount,
    dropApplied: false,
    accHighJudge: null,
    accLowJudge: null,
    presHighJudge: null,
    presLowJudge: null,
    avgAccuracy: 0,
    avgPresentation: 0,
    rawTotal: 0,
    deduction: Number(deduction) || 0,
    finalScore: 0,
    allJudgesTotal: 0
  };

  if (valid.length === 0) return res;

  // All-judges average (for WT 2nd tie-breaker)
  const sumAllAcc = valid.reduce((s, x) => s + x.accuracy, 0);
  const sumAllPres = valid.reduce((s, x) => s + x.presentation, 0);
  res.allJudgesTotal = Math.max(0, (sumAllAcc + sumAllPres) / valid.length - res.deduction);

  // Drop 1 highest & 1 lowest independently when panel >= 5 and at least 4 submitted
  if (judgeCount >= 5 && valid.length >= 4) {
    res.dropApplied = true;

    // Accuracy high/low
    let accHighIdx = 0;
    let accLowIdx = 0;
    for (let i = 1; i < valid.length; i++) {
      if (valid[i].accuracy > valid[accHighIdx].accuracy) accHighIdx = i;
    }
    accLowIdx = accHighIdx === 0 ? 1 : 0;
    for (let i = 0; i < valid.length; i++) {
      if (i === accHighIdx) continue;
      if (valid[i].accuracy < valid[accLowIdx].accuracy) accLowIdx = i;
    }
    res.accHighJudge = valid[accHighIdx].judge;
    res.accLowJudge = valid[accLowIdx].judge;

    const keptAcc = valid.filter((_, idx) => idx !== accHighIdx && idx !== accLowIdx);
    res.avgAccuracy = keptAcc.reduce((s, x) => s + x.accuracy, 0) / keptAcc.length;

    // Presentation high/low
    let presHighIdx = 0;
    let presLowIdx = 0;
    for (let i = 1; i < valid.length; i++) {
      if (valid[i].presentation > valid[presHighIdx].presentation) presHighIdx = i;
    }
    presLowIdx = presHighIdx === 0 ? 1 : 0;
    for (let i = 0; i < valid.length; i++) {
      if (i === presHighIdx) continue;
      if (valid[i].presentation < valid[presLowIdx].presentation) presLowIdx = i;
    }
    res.presHighJudge = valid[presHighIdx].judge;
    res.presLowJudge = valid[presLowIdx].judge;

    const keptPres = valid.filter((_, idx) => idx !== presHighIdx && idx !== presLowIdx);
    res.avgPresentation = keptPres.reduce((s, x) => s + x.presentation, 0) / keptPres.length;
  } else {
    res.avgAccuracy = sumAllAcc / valid.length;
    res.avgPresentation = sumAllPres / valid.length;
  }

  res.rawTotal = res.avgAccuracy + res.avgPresentation;
  res.finalScore = Math.max(0, res.rawTotal - res.deduction);
  return res;
}

function computeTwoPoomsaeSummary(p1, p2) {
  if (p1 && p2) {
    return {
      finalScore: (p1.final + p2.final) / 2,
      avgPres: (p1.pres + p2.pres) / 2,
      avgAllTotal: (p1.allTotal + p2.allTotal) / 2
    };
  }
  const single = p1 || p2;
  if (single) {
    return {
      finalScore: single.final,
      avgPres: single.pres,
      avgAllTotal: single.allTotal
    };
  }
  return null;
}

function compareWtRecords(a, b) {
  // 1. Higher Final Score
  if (Math.abs(b.finalScore - a.finalScore) > 0.0005) return b.finalScore - a.finalScore;
  // 2. Higher Presentation Score
  if (Math.abs(b.avgPres - a.avgPres) > 0.0005) return b.avgPres - a.avgPres;
  // 3. Higher All-Judges Total (including dropped high/low)
  if (Math.abs(b.avgAllTotal - a.avgAllTotal) > 0.0005) return b.avgAllTotal - a.avgAllTotal;
  return 0;
}

function formatTimer(seconds) {
  const s = Math.max(0, Math.floor(seconds));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${rem < 10 ? "0" : ""}${rem}`;
}

function getLiveElapsedSeconds(st) {
  if (st.timerRunning && st.timerStartTimestamp) {
    return st.timerElapsed + (Date.now() - st.timerStartTimestamp) / 1000;
  }
  return st.timerElapsed || 0;
}

// ==========================================================================
// Router
// ==========================================================================
function route() {
  const hash = window.location.hash || "#launcher";
  const vLauncher = document.getElementById("view-launcher");
  const vSplit = document.getElementById("view-split");
  const vControl = document.getElementById("view-control");
  const vScoreboard = document.getElementById("view-scoreboard");

  vLauncher.style.display = "none";
  vSplit.style.display = "none";
  vControl.style.display = "none";
  vScoreboard.style.display = "none";

  if (hash === "#split") {
    vSplit.style.display = "flex";
  } else if (hash === "#control") {
    vControl.style.display = "grid";
    initControl();
  } else if (hash === "#scoreboard") {
    vScoreboard.style.display = "flex";
    initScoreboard();
  } else {
    vLauncher.style.display = "flex";
    initLauncher();
  }
}

function initLauncher() {
  const dualBtn = document.getElementById("btn-pm-launch-dual");
  if (dualBtn) {
    dualBtn.onclick = (e) => {
      e.preventDefault();
      initPmAudio();
      window.open(
        "poomsae.html#scoreboard",
        "TKD_Poomsae_Scoreboard",
        "width=1280,height=720,menubar=no,toolbar=no,location=no,status=no"
      );
      window.location.hash = "#control";
    };
  }
}

// ==========================================================================
// OPERATOR CONTROL PANEL LOGIC (#control)
// ==========================================================================
let ctrlInitialized = false;
let ctrlTimerInterval = null;
let ctrlPollInterval = null;
let lastSubmittedCounts = {};
let overtimeAlerted = false;

function initControl() {
  if (ctrlInitialized) {
    renderControlDOM();
    return;
  }
  ctrlInitialized = true;

  // Load saved state
  try {
    const saved = localStorage.getItem("tkd_poomsae_state");
    if (saved) {
      const parsed = JSON.parse(saved);
      pmState = Object.assign({}, pmState, parsed);
      pmState.timerRunning = false;
      pmState.timerStartTimestamp = null;
      if (!pmState.poomsae1Name) pmState.poomsae1Name = pmState.poomsaeName || "高麗 (Koryo)";
      if (typeof pmState.poomsae2Name !== "string") pmState.poomsae2Name = "金剛 (Keumgang)";
      if (!Array.isArray(pmState.redLights)) pmState.redLights = [];
      if (typeof pmState.showJudgeRedLight !== "boolean") pmState.showJudgeRedLight = true;
      syncActivePoomsaeName();
    }
  } catch (e) {}

  syncFormFromState();
  bindControlEvents();
  initPoomsaeQR();
  renderControlDOM();
  broadcastPoomsaeState();
  logControlEvent("品勢計分主控台已啟動，支援第1/第2品勢預選與紅燈警示系統。", "highlight");

  // Push initial session to server so mobile judges stay aligned
  fetch("/api/poomsae/state", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(pmState)
  }).catch(() => {});

  // Poll mobile judge submissions every 400ms
  ctrlPollInterval = setInterval(pollJudgeSubmissions, 400);

  // Local timer tick for display
  ctrlTimerInterval = setInterval(() => {
    if (!pmState.timerRunning) return;
    const elapsed = getLiveElapsedSeconds(pmState);
    const el = document.getElementById("ctrl-timer-val");
    if (el) {
      el.textContent = formatTimer(elapsed);
      el.style.color = elapsed > 90 ? "#ef4444" : (elapsed >= 30 ? "#34d399" : "#fbbf24");
    }
    if (elapsed >= 90 && !overtimeAlerted) {
      overtimeAlerted = true;
      pmState.overtimeRedLight = true;
      pmState.lastRedAlertTimestamp = Date.now();
      playOvertimeAlert();
      broadcastPoomsaeSound("overtime");
      logControlEvent("🚨 演練時間已達 1:30 (90秒) 上限！大螢幕已亮起逾時紅燈！", "highlight");
      renderControlDOM();
      broadcastPoomsaeState();
    }
  }, 200);
}

function syncActivePoomsaeName() {
  if (pmState.poomsaeIndex === 2 && pmState.poomsae2Name) {
    pmState.poomsaeName = pmState.poomsae2Name;
  } else {
    pmState.poomsaeIndex = 1;
    pmState.poomsaeName = pmState.poomsae1Name || "高麗 (Koryo)";
  }
}

function syncPoomsaeDropdown(selectId, customGroupId, customInputId, value, allowNone = false) {
  const selectEl = document.getElementById(selectId);
  const customGroup = document.getElementById(customGroupId);
  const customInput = document.getElementById(customInputId);
  if (!selectEl) return;

  if (allowNone && !value) {
    selectEl.value = "NONE";
    customGroup.style.display = "none";
    return;
  }
  const hasOption = Array.from(selectEl.options).some(o => o.value === value && o.value !== "CUSTOM" && o.value !== "NONE");
  if (hasOption) {
    selectEl.value = value;
    customGroup.style.display = "none";
  } else {
    selectEl.value = "CUSTOM";
    customInput.value = value || "";
    customGroup.style.display = "flex";
  }
}

function readPoomsaeDropdown(selectId, customInputId, allowNone = false) {
  const sel = document.getElementById(selectId).value;
  if (allowNone && sel === "NONE") return "";
  if (sel === "CUSTOM") return document.getElementById(customInputId).value.trim() || "自訂品勢";
  return sel;
}

function syncFormFromState() {
  document.getElementById("cfg-mode").value = pmState.mode || "cutoff";
  document.getElementById("cfg-judge-count").value = String(pmState.judgeCount || 5);
  document.getElementById("cfg-match-id").value = pmState.matchId || "";
  document.getElementById("cfg-division").value = pmState.division || "";
  document.getElementById("cfg-athlete-name").value = pmState.athleteName || "";
  document.getElementById("cfg-athlete-team").value = pmState.athleteTeam || "";

  syncPoomsaeDropdown("cfg-poomsae1-select", "custom-poomsae1-group", "cfg-poomsae1-custom", pmState.poomsae1Name, false);
  syncPoomsaeDropdown("cfg-poomsae2-select", "custom-poomsae2-group", "cfg-poomsae2-custom", pmState.poomsae2Name, true);

  document.getElementById("btn-corner-blue").classList.toggle("active", pmState.corner !== "red");
  document.getElementById("btn-corner-red").classList.toggle("active", pmState.corner === "red");

  const judgeRlCb = document.getElementById("cfg-show-judge-redlight");
  if (judgeRlCb) judgeRlCb.checked = Boolean(pmState.showJudgeRedLight);
}

function bindControlEvents() {
  // Corner switches
  document.getElementById("btn-corner-blue").onclick = () => {
    pmState.corner = "blue";
    syncFormFromState();
    applyAthleteSettings(false);
  };
  document.getElementById("btn-corner-red").onclick = () => {
    pmState.corner = "red";
    syncFormFromState();
    applyAthleteSettings(false);
  };

  // Pre-select Poomsae 1 & Poomsae 2 dropdowns
  document.getElementById("cfg-poomsae1-select").onchange = (e) => {
    document.getElementById("custom-poomsae1-group").style.display = e.target.value === "CUSTOM" ? "flex" : "none";
    applyAthleteSettings(false);
  };
  document.getElementById("cfg-poomsae1-custom").oninput = () => applyAthleteSettings(false);

  document.getElementById("cfg-poomsae2-select").onchange = (e) => {
    document.getElementById("custom-poomsae2-group").style.display = e.target.value === "CUSTOM" ? "flex" : "none";
    applyAthleteSettings(false);
  };
  document.getElementById("cfg-poomsae2-custom").oninput = () => applyAthleteSettings(false);

  // 1-click Active Poomsae 1 / 2 switcher
  document.getElementById("btn-switch-p1").onclick = () => switchActivePoomsae(1, false);
  document.getElementById("btn-switch-p2").onclick = () => switchActivePoomsae(2, false);

  // Mode & Judge count change immediately
  document.getElementById("cfg-mode").onchange = () => {
    pmState.mode = document.getElementById("cfg-mode").value;
    pmState.showOverlay = "none";
    logControlEvent(`切換賽制模式為：${pmState.mode === "pk" ? "青紅 PK 淘汰制" : "排名制 (Cut-off)"}`);
    renderControlDOM();
    broadcastPoomsaeState();
  };

  document.getElementById("cfg-judge-count").onchange = () => {
    pmState.judgeCount = parseInt(document.getElementById("cfg-judge-count").value, 10) || 5;
    logControlEvent(`裁判編制已變更為 ${pmState.judgeCount} 位裁判制`);
    renderControlDOM();
    broadcastPoomsaeState();
  };

  document.getElementById("btn-apply-athlete").onclick = () => applyAthleteSettings(true);

  // Timer controls
  document.getElementById("btn-timer-toggle").onclick = togglePmTimer;
  document.getElementById("btn-timer-reset").onclick = resetPmTimer;
  document.getElementById("btn-sound-chime").onclick = () => {
    initPmAudio();
    playRevealChime();
    broadcastPoomsaeSound("reveal");
  };

  // Red Light Violation & Deduction controls (WT Official Rules)
  document.getElementById("btn-rl-boundary").onclick = () => addRedLightViolation("boundary", "越界出界", 0.3, 1);
  document.getElementById("btn-rl-overtime").onclick = () => addRedLightViolation("overtime", "演練超時", 0.3, 1);
  document.getElementById("btn-rl-restart").onclick = handleRestartViolation;
  document.getElementById("btn-rl-dsq").onclick = toggleDisqualified;
  document.getElementById("btn-deduct-clear").onclick = clearRedLightsAndDeduction;

  document.getElementById("cfg-show-judge-redlight").onchange = (e) => {
    pmState.showJudgeRedLight = e.target.checked;
    logControlEvent(`大螢幕顯示裁判 -0.3 紅點：${pmState.showJudgeRedLight ? "開啟" : "關閉"}`);
    renderControlDOM();
    broadcastPoomsaeState();
  };

  // Main workflow actions
  document.getElementById("btn-unlock-next").onclick = unlockJudgesForNewRoutine;
  document.getElementById("btn-reveal-score").onclick = revealCurrentScore;
  document.getElementById("btn-record-score").onclick = recordCurrentScore;
  document.getElementById("btn-next-poomsae2").onclick = () => switchActivePoomsae(2, true);
  document.getElementById("btn-toggle-overlay").onclick = toggleResultOverlay;

  // Helpers
  document.getElementById("btn-simulate-judges").onclick = simulateJudgeScores;
  document.getElementById("btn-next-athlete").onclick = prepareNextAthlete;
  document.getElementById("btn-clear-ranking").onclick = () => {
    if (confirm("確定要清空所有排名榜成績紀錄嗎？")) {
      pmState.rankings = [];
      pmState.showOverlay = "none";
      logControlEvent("已清空排名榜紀錄");
      renderControlDOM();
      broadcastPoomsaeState();
    }
  };
  document.getElementById("btn-clear-pk").onclick = () => {
    if (confirm("確定要清空目前青紅 PK 對決成績嗎？")) {
      pmState.pk = {
        blue: { name: "", team: "", p1: null, p2: null },
        red: { name: "", team: "", p1: null, p2: null }
      };
      pmState.showOverlay = "none";
      logControlEvent("已清空青紅 PK 對決紀錄");
      renderControlDOM();
      broadcastPoomsaeState();
    }
  };

  // Keyboard shortcuts
  window.addEventListener("keydown", (e) => {
    if (document.activeElement && ["INPUT", "SELECT", "TEXTAREA"].includes(document.activeElement.tagName)) return;
    if (e.key === " ") {
      e.preventDefault();
      togglePmTimer();
    } else if (e.key.toLowerCase() === "r") {
      e.preventDefault();
      resetPmTimer();
    } else if (e.key === "Enter") {
      e.preventDefault();
      revealCurrentScore();
    }
  });
}

function applyAthleteSettings(showLog = true) {
  pmState.matchId = document.getElementById("cfg-match-id").value.trim();
  pmState.division = document.getElementById("cfg-division").value.trim();
  pmState.athleteName = document.getElementById("cfg-athlete-name").value.trim();
  pmState.athleteTeam = document.getElementById("cfg-athlete-team").value.trim();
  pmState.poomsae1Name = readPoomsaeDropdown("cfg-poomsae1-select", "cfg-poomsae1-custom", false);
  pmState.poomsae2Name = readPoomsaeDropdown("cfg-poomsae2-select", "cfg-poomsae2-custom", true);
  syncActivePoomsaeName();

  if (showLog) {
    const p2Text = pmState.poomsae2Name ? ` / 第2品勢: ${pmState.poomsae2Name}` : "（單品勢）";
    logControlEvent(`已更新設定：${pmState.athleteName || "(未命名)"} · 第1品勢: ${pmState.poomsae1Name}${p2Text}`);
  }
  renderControlDOM();
  broadcastPoomsaeState();
}

function switchActivePoomsae(index, alsoUnlockJudges = false) {
  applyAthleteSettings(false);
  if (index === 2 && !pmState.poomsae2Name) {
    alert("目前「第 2 品勢」設定為「無（僅演練一套）」！\n請先在左側下拉選單預先選擇第 2 品勢名稱。");
    return;
  }
  pmState.poomsaeIndex = index;
  syncActivePoomsaeName();
  if (alsoUnlockJudges) {
    unlockJudgesForNewRoutine();
    logControlEvent(`⏭ 已自動切換至【第 ${index} 品勢：${pmState.poomsaeName}】並重置開放所有裁判評分！`, "highlight");
  } else {
    logControlEvent(`切換目前演練品勢：第 ${index} 品勢 · ${pmState.poomsaeName}`);
    renderControlDOM();
    broadcastPoomsaeState();
  }
}

function togglePmTimer() {
  initPmAudio();
  if (pmState.timerRunning) {
    pmState.timerElapsed = getLiveElapsedSeconds(pmState);
    pmState.timerRunning = false;
    pmState.timerStartTimestamp = null;
    logControlEvent(`演練計時暫停 (${formatTimer(pmState.timerElapsed)})`);
  } else {
    pmState.timerRunning = true;
    pmState.timerStartTimestamp = Date.now();
    pmState.showOverlay = "none";
    logControlEvent("演練計時開始");
  }
  renderControlDOM();
  broadcastPoomsaeState();
}

function resetPmTimer() {
  pmState.timerRunning = false;
  pmState.timerElapsed = 0;
  pmState.timerStartTimestamp = null;
  pmState.overtimeRedLight = false;
  overtimeAlerted = false;
  renderControlDOM();
  broadcastPoomsaeState();
}

function recalcDeductionFromRedLights() {
  const sum = (pmState.redLights || []).reduce((acc, item) => acc + (Number(item.deduction) || 0), 0);
  pmState.deduction = Math.round(sum * 10) / 10;
}

function renderRedDotsHtml(count, cls = "sb-reddot") {
  const n = Math.max(0, Math.min(20, Number(count) || 0));
  if (n === 0) return "";
  return Array.from({ length: n }, () => `<span class="${cls}"></span>`).join("");
}

function addRedLightViolation(type, label, deduction = 0.3, dots = 1) {
  initPmAudio();
  if (!Array.isArray(pmState.redLights)) pmState.redLights = [];
  pmState.redLights.push({
    id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    type,
    label,
    deduction,
    dots: dots || Math.max(1, Math.round(deduction / 0.3)),
    timestamp: Date.now()
  });
  recalcDeductionFromRedLights();
  pmState.lastRedAlertTimestamp = Date.now();
  playToneNote(260, "sawtooth", 0.14, 0, 0.18);
  logControlEvent(`🔴 主審總分扣分：【${label}】(-${deduction.toFixed(1)}，${dots} 顆紅燈)，累計扣分 -${pmState.deduction.toFixed(2)}`, "highlight");
  renderControlDOM();
  broadcastPoomsaeState();
}

function handleRestartViolation() {
  const existingRestarts = (pmState.redLights || []).filter(item => item.type === "restart").length;
  if (existingRestarts >= 1) {
    if (confirm("⚠️ 該選手已「打錯重新開始」過 1 次（已扣 0.6 分）！\n依 WT 規則，重新開始後再次忘記動作將直接判「失格 (DSQ)」。\n\n確定判定該選手本套品勢失格 (DSQ) 嗎？")) {
      initPmAudio();
      pmState.disqualified = true;
      pmState.dsqReason = "兩次重新開始 (DSQ 失格)";
      pmState.lastRedAlertTimestamp = Date.now();
      playOvertimeAlert();
      logControlEvent("⛔ 選手重新開始後再次忘記動作，依規判定失格 (DSQ)！", "highlight");
      renderControlDOM();
      broadcastPoomsaeState();
    }
    return;
  }
  addRedLightViolation("restart", "打錯品勢重新開始", 0.6, 2);
}

function toggleDisqualified() {
  initPmAudio();
  pmState.disqualified = !pmState.disqualified;
  pmState.dsqReason = pmState.disqualified ? "主審判定失格 (DSQ)" : "";
  if (pmState.disqualified) {
    pmState.lastRedAlertTimestamp = Date.now();
    playOvertimeAlert();
    logControlEvent("⛔ 主審判定失格 (DSQ)！本套品勢成績以 0.00 (DSQ) 計。", "highlight");
  } else {
    logControlEvent("已解除失格 (DSQ) 狀態");
  }
  renderControlDOM();
  broadcastPoomsaeState();
}

function removeRedLightViolation(id) {
  pmState.redLights = (pmState.redLights || []).filter(item => item.id !== id);
  recalcDeductionFromRedLights();
  logControlEvent(`已撤銷一項主審紅燈扣分，目前累計扣分 -${pmState.deduction.toFixed(2)}`);
  renderControlDOM();
  broadcastPoomsaeState();
}

function clearRedLightsAndDeduction() {
  pmState.redLights = [];
  pmState.disqualified = false;
  pmState.dsqReason = "";
  pmState.overtimeRedLight = false;
  pmState.deduction = 0;
  logControlEvent("↺ 已清除主審所有紅燈扣分與失格狀態");
  renderControlDOM();
  broadcastPoomsaeState();
}

function triggerManualJudgeRedLight(judgeNum) {
  initPmAudio();
  const key = String(judgeNum);
  const existing = pmState.judges[key] || {
    judge: judgeNum,
    sessionId: pmState.sessionId,
    accuracy: 4.0,
    presentation: 4.5,
    minorCount: 0,
    majorCount: 0,
    submitted: false,
    status: "scoring"
  };
  existing.accuracy = Math.round(Math.max(0, (Number(existing.accuracy) || 0) - 0.3) * 10) / 10;
  existing.majorCount = (existing.majorCount || 0) + 1;
  existing.lastMajorTimestamp = Date.now();
  existing.total = Math.round((existing.accuracy + existing.presentation) * 10) / 10;
  if (!existing.submitted) existing.status = "scoring";
  pmState.judges[key] = existing;
  pmState.lastRedAlertTimestamp = Date.now();
  logControlEvent(`🔴 裁判 J${judgeNum} 重大錯誤亮紅點 (-0.3，目前 ${existing.majorCount} 顆紅點)`, "highlight");
  renderControlDOM();
  broadcastPoomsaeState();
}

function unlockJudgesForNewRoutine() {
  pmState.sessionId = Date.now().toString();
  pmState.judges = {};
  pmState.deduction = 0;
  pmState.redLights = [];
  pmState.disqualified = false;
  pmState.dsqReason = "";
  pmState.overtimeRedLight = false;
  pmState.scoreRevealed = false;
  pmState.showOverlay = "none";
  resetPmTimer();
  lastSubmittedCounts = {};

  fetch("/api/poomsae/reset-judges", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sessionId: pmState.sessionId })
  }).catch(() => {});

  logControlEvent("🔄 已開放評分並重置所有手機裁判端與紅燈，準備開始演練！", "highlight");
  renderControlDOM();
  broadcastPoomsaeState();
}

function prepareNextAthlete() {
  applyAthleteSettings(false);
  pmState.currentPoomsaeScores = { 1: null, 2: null };
  pmState.poomsaeIndex = 1;
  syncActivePoomsaeName();
  if (pmState.mode === "pk") {
    pmState.corner = pmState.corner === "blue" ? "red" : "blue";
  }
  pmState.athleteName = "";
  pmState.athleteTeam = "";
  syncFormFromState();
  unlockJudgesForNewRoutine();
  document.getElementById("cfg-athlete-name").focus();
  logControlEvent(`已切換至下一位選手（自動帶入預選第 1 品勢：${pmState.poomsae1Name}）`);
}

function revealCurrentScore() {
  initPmAudio();
  const calc = calculatePoomsaeResult(pmState.judges, pmState.judgeCount, pmState.deduction);
  if (calc.submittedCount === 0 && !pmState.disqualified) {
    alert("目前尚無任何裁判送出分數！\n您可以等手機裁判送出，或點擊「🎲 模擬裁判給分」測試。");
    return;
  }
  if (pmState.timerRunning) {
    pmState.timerElapsed = getLiveElapsedSeconds(pmState);
    pmState.timerRunning = false;
    pmState.timerStartTimestamp = null;
  }
  pmState.scoreRevealed = true;
  pmState.showOverlay = "none";

  const effectiveFinal = pmState.disqualified ? 0 : calc.finalScore;

  // Also cache into current athlete's running poomsae slot
  pmState.currentPoomsaeScores[pmState.poomsaeIndex] = {
    final: effectiveFinal,
    acc: pmState.disqualified ? 0 : calc.avgAccuracy,
    pres: pmState.disqualified ? 0 : calc.avgPresentation,
    allTotal: pmState.disqualified ? 0 : calc.allJudgesTotal,
    dsq: Boolean(pmState.disqualified),
    poomsaeName: pmState.poomsaeName
  };

  playRevealChime();
  broadcastPoomsaeSound("reveal");
  if (pmState.disqualified) {
    logControlEvent(`⛔ 公布結果：DSQ 失格（0.00 分）`, "highlight");
  } else {
    logControlEvent(`✨ 公布成績！總分 ${calc.finalScore.toFixed(2)}（準確 ${calc.avgAccuracy.toFixed(2)} + 表現 ${calc.avgPresentation.toFixed(2)}${pmState.deduction > 0 ? ` - 扣分 ${pmState.deduction.toFixed(2)}` : ""}）`, "success");
  }

  renderControlDOM();
  broadcastPoomsaeState();
}

function recordCurrentScore() {
  applyAthleteSettings(false);
  const calc = calculatePoomsaeResult(pmState.judges, pmState.judgeCount, pmState.deduction);
  if (calc.submittedCount === 0 && !pmState.disqualified) {
    alert("目前尚無任何裁判送出分數，無法登錄成績！");
    return;
  }

  const slotData = {
    final: pmState.disqualified ? 0 : calc.finalScore,
    acc: pmState.disqualified ? 0 : calc.avgAccuracy,
    pres: pmState.disqualified ? 0 : calc.avgPresentation,
    allTotal: pmState.disqualified ? 0 : calc.allJudgesTotal,
    dsq: Boolean(pmState.disqualified),
    poomsaeName: pmState.poomsaeName
  };
  pmState.currentPoomsaeScores[pmState.poomsaeIndex] = slotData;

  const athleteName = pmState.athleteName || (pmState.corner === "red" ? "紅方選手" : "青方選手");
  const athleteTeam = pmState.athleteTeam || "";

  if (pmState.mode === "pk") {
    const side = pmState.corner === "red" ? "red" : "blue";
    pmState.pk[side].name = athleteName;
    pmState.pk[side].team = athleteTeam;
    if (pmState.poomsaeIndex === 1) pmState.pk[side].p1 = slotData;
    else pmState.pk[side].p2 = slotData;
    logControlEvent(`💾 已登錄 ${side === "blue" ? "青方" : "紅方"} [${athleteName}] 第 ${pmState.poomsaeIndex} 品勢：${slotData.final.toFixed(2)}`, "success");
  } else {
    // Cut-off mode: merge into existing athlete row if same name + team, otherwise add new
    let entry = pmState.rankings.find(r => r.name === athleteName && r.team === athleteTeam);
    if (!entry) {
      entry = {
        id: Date.now().toString(),
        name: athleteName,
        team: athleteTeam,
        corner: pmState.corner,
        p1: null,
        p2: null,
        finalScore: 0,
        avgPres: 0,
        avgAllTotal: 0
      };
      pmState.rankings.push(entry);
    }
    if (pmState.poomsaeIndex === 1) entry.p1 = slotData;
    else entry.p2 = slotData;

    const summary = computeTwoPoomsaeSummary(entry.p1, entry.p2);
    entry.finalScore = summary.finalScore;
    entry.avgPres = summary.avgPres;
    entry.avgAllTotal = summary.avgAllTotal;

    pmState.rankings.sort(compareWtRecords);
    logControlEvent(`💾 已登錄 [${athleteName}] 第 ${pmState.poomsaeIndex} 品勢 (${slotData.final.toFixed(2)})，最新總分：${entry.finalScore.toFixed(2)}`, "success");
  }

  renderControlDOM();
  broadcastPoomsaeState();
}

function toggleResultOverlay() {
  const target = pmState.mode === "pk" ? "pk" : "ranking";
  pmState.showOverlay = pmState.showOverlay === target ? "none" : target;
  logControlEvent(pmState.showOverlay === "none" ? "大螢幕切回主評分畫面" : `大螢幕切換顯示：${target === "pk" ? "青紅 PK 對決結果" : "即時成績排名榜"}`);
  renderControlDOM();
  broadcastPoomsaeState();
}

function simulateJudgeScores() {
  initPmAudio();
  const baseAcc = 3.5 + Math.random() * 0.4; // 3.5 - 3.9
  const basePres = 4.4 + Math.random() * 1.1; // 4.4 - 5.5

  for (let i = 1; i <= pmState.judgeCount; i++) {
    const acc = Math.max(0, Math.min(4.0, Math.round((baseAcc + (Math.random() - 0.5) * 0.4) * 10) / 10));
    const pres = Math.max(0, Math.min(6.0, Math.round((basePres + (Math.random() - 0.5) * 0.6) * 10) / 10));
    const majorCount = acc <= 3.6 ? 1 : 0;
    pmState.judges[String(i)] = {
      judge: i,
      sessionId: pmState.sessionId,
      accuracy: acc,
      presentation: pres,
      total: Math.round((acc + pres) * 10) / 10,
      minorCount: Math.max(0, Math.round((4.0 - acc - majorCount * 0.3) * 10)),
      majorCount,
      lastMajorTimestamp: majorCount > 0 ? Date.now() : 0,
      submitted: true,
      status: "submitted",
      manual: true
    };
  }
  playJudgeSubmitTick();
  logControlEvent(`🎲 已自動模擬 ${pmState.judgeCount} 位裁判給分（含大失誤紅燈標記），請按「公布成績並亮分」查看效果！`, "highlight");
  renderControlDOM();
  broadcastPoomsaeState();
}

function updateManualJudge(judgeNum, field, rawVal) {
  const key = String(judgeNum);
  const existing = pmState.judges[key] || {
    judge: judgeNum,
    sessionId: pmState.sessionId,
    accuracy: 3.8,
    presentation: 4.5,
    submitted: false,
    status: "scoring"
  };
  let v = Math.round(parseFloat(rawVal) * 10) / 10;
  if (isNaN(v)) v = 0;
  if (field === "accuracy") existing.accuracy = Math.max(0, Math.min(4.0, v));
  if (field === "presentation") existing.presentation = Math.max(0, Math.min(6.0, v));
  existing.total = Math.round((existing.accuracy + existing.presentation) * 10) / 10;
  existing.submitted = true;
  existing.status = "submitted";
  existing.manual = true;
  pmState.judges[key] = existing;
  renderControlDOM();
  broadcastPoomsaeState();
}

function deleteRankingRow(id) {
  pmState.rankings = pmState.rankings.filter(r => r.id !== id);
  renderControlDOM();
  broadcastPoomsaeState();
}

// Poll server for live mobile judge submissions
function pollJudgeSubmissions() {
  fetch("/api/poomsae/judges")
    .then(res => res.ok ? res.json() : null)
    .then(data => {
      if (!data || !data.judges) return;
      if (data.sessionId && data.sessionId !== pmState.sessionId) return;

      let changed = false;
      Object.keys(data.judges).forEach(jKey => {
        const incoming = data.judges[jKey];
        const prev = pmState.judges[jKey];
        // Don't overwrite a manual entry unless a real mobile device updated more recently
        if (!prev || prev.lastSeen !== incoming.lastSeen || prev.submitted !== incoming.submitted || prev.accuracy !== incoming.accuracy || prev.presentation !== incoming.presentation || prev.majorCount !== incoming.majorCount) {
          if ((incoming.majorCount || 0) > ((prev && prev.majorCount) || 0)) {
            pmState.lastRedAlertTimestamp = Date.now();
            logControlEvent(`🔴 裁判 J${incoming.judge} 亮起大失誤紅燈 (-0.3，目前大誤 ×${incoming.majorCount})`, "highlight");
          }
          if (incoming.submitted && (!prev || !prev.submitted)) {
            playJudgeSubmitTick();
            logControlEvent(`📱 裁判 J${incoming.judge} 已送出分數（準確 ${incoming.accuracy.toFixed(1)} / 表現 ${incoming.presentation.toFixed(1)}）`);
          }
          pmState.judges[jKey] = incoming;
          changed = true;
        }
      });

      if (changed) {
        renderControlDOM();
        broadcastPoomsaeState();
      }
    })
    .catch(() => {});
}

function renderControlDOM() {
  const calc = calculatePoomsaeResult(pmState.judges, pmState.judgeCount, pmState.deduction);

  // Header status badge
  const sessionBadge = document.getElementById("ctrl-session-badge");
  if (pmState.showOverlay !== "none") {
    sessionBadge.textContent = pmState.showOverlay === "pk" ? "顯示：PK 對決結果" : "顯示：即時排名榜";
  } else if (pmState.scoreRevealed) {
    sessionBadge.textContent = "✅ 已公布亮分";
  } else {
    sessionBadge.textContent = "⏳ 演練 / 評分中 (保密)";
  }

  // Timer
  const elapsed = getLiveElapsedSeconds(pmState);
  const tEl = document.getElementById("ctrl-timer-val");
  tEl.textContent = formatTimer(elapsed);
  tEl.style.color = elapsed > 90 ? "#ef4444" : (elapsed >= 30 ? "#34d399" : "#fbbf24");
  const toggleBtn = document.getElementById("btn-timer-toggle");
  toggleBtn.textContent = pmState.timerRunning ? "⏸ 暫停計時 (Space)" : "▶ 開始計時 (Space)";

  // Poomsae 1 / 2 active switch buttons
  const sw1 = document.getElementById("btn-switch-p1");
  const sw2 = document.getElementById("btn-switch-p2");
  const shortName = (n) => (n ? n.split(" ")[0] : "無");
  if (sw1) {
    sw1.classList.toggle("active", pmState.poomsaeIndex === 1);
    sw1.textContent = `第 1：${shortName(pmState.poomsae1Name)}`;
  }
  if (sw2) {
    sw2.classList.toggle("active", pmState.poomsaeIndex === 2);
    sw2.disabled = !pmState.poomsae2Name;
    sw2.textContent = pmState.poomsae2Name ? `第 2：${shortName(pmState.poomsae2Name)}` : "第 2：無";
  }

  const nextP2Btn = document.getElementById("btn-next-poomsae2");
  if (nextP2Btn) {
    nextP2Btn.disabled = !pmState.poomsae2Name;
    nextP2Btn.textContent = pmState.poomsae2Name
      ? `⏭ 切換第 2 品勢 (${shortName(pmState.poomsae2Name)})`
      : "⏭ 未設定第 2 品勢";
  }

  // Deduction & Red Light controls
  document.getElementById("ctrl-deduction-val").textContent = pmState.disqualified ? "DSQ" : `-${pmState.deduction.toFixed(2)}`;
  const dsqBtn = document.getElementById("btn-rl-dsq");
  if (dsqBtn) {
    dsqBtn.classList.toggle("active", Boolean(pmState.disqualified));
    dsqBtn.textContent = pmState.disqualified ? "⛔ 解除失格 (DSQ中)" : "⛔ 判定失格 (DSQ)";
  }

  const rlList = document.getElementById("ctrl-redlights-list");
  if (rlList) {
    const items = pmState.redLights || [];
    let rlHtml = "";
    if (pmState.disqualified) {
      rlHtml += `<span class="ctrl-rl-chip" style="background:#dc2626;color:#fff;border-color:#fff;">⛔ ${escapeHtml(pmState.dsqReason || "DSQ 失格")}</span>`;
    }
    if (pmState.overtimeRedLight) {
      rlHtml += `<span class="ctrl-rl-chip"><span class="led-red-dot"></span> 已超過 90 秒（可點「演練超時 -0.3」）</span>`;
    }
    rlHtml += items.map(item => `
      <span class="ctrl-rl-chip">
        ${renderRedDotsHtml(item.dots || Math.max(1, Math.round(item.deduction / 0.3)), "led-red-dot")}
        ${escapeHtml(item.label)} -${Number(item.deduction).toFixed(1)}
        <button type="button" title="撤銷此項紅燈扣分" onclick="removeRedLightViolation('${item.id}')">✕</button>
      </span>
    `).join("");
    rlList.innerHTML = rlHtml;
  }

  // Submitted count
  document.getElementById("ctrl-submitted-count").textContent = `${calc.submittedCount}/${pmState.judgeCount}`;

  // Judges grid
  const grid = document.getElementById("ctrl-judges-grid");
  let gridHtml = "";
  for (let i = 1; i <= pmState.judgeCount; i++) {
    const j = pmState.judges[String(i)];
    const isSub = Boolean(j && j.submitted);
    const isScoring = Boolean(j && !j.submitted && j.status === "scoring");
    const accVal = j ? Number(j.accuracy) : 4.0;
    const presVal = j ? Number(j.presentation) : 4.5;
    const totVal = Math.round((accVal + presVal) * 10) / 10;
    const majorCnt = (j && j.majorCount) || 0;

    const accDrop = calc.dropApplied && (calc.accHighJudge === i ? "HIGH" : (calc.accLowJudge === i ? "LOW" : ""));
    const presDrop = calc.dropApplied && (calc.presHighJudge === i ? "HIGH" : (calc.presLowJudge === i ? "LOW" : ""));

    const statusText = isSub ? "已送出" : (isScoring ? "扣分中" : (j ? "已連線" : "待機"));
    const cardCls = `${isSub ? "submitted" : (isScoring ? "scoring" : "")} ${majorCnt > 0 ? "has-redlight" : ""}`;

    gridHtml += `
      <div class="judge-card ${cardCls}">
        <div class="judge-card-head">
          <span class="judge-card-name">裁判 J${i}</span>
          ${majorCnt > 0 ? `<span class="ctrl-judge-reddots" title="重大錯誤 -0.3 × ${majorCnt}">${renderRedDotsHtml(majorCnt, "led-red-dot")}</span>` : `<span class="judge-status-pill">${statusText}</span>`}
        </div>
        <div class="judge-score-rows">
          <div class="judge-score-line">
            <span style="color:#94a3b8;">準確度</span>
            <span class="val ${accDrop ? "val-dropped" : ""}" style="color:#38bdf8;">
              ${isSub || j ? accVal.toFixed(1) : "--"}${accDrop ? `<span class="drop-tag">${accDrop}</span>` : ""}
            </span>
          </div>
          <div class="judge-score-line">
            <span style="color:#94a3b8;">表現力</span>
            <span class="val ${presDrop ? "val-dropped" : ""}" style="color:#fbbf24;">
              ${isSub || j ? presVal.toFixed(1) : "--"}${presDrop ? `<span class="drop-tag">${presDrop}</span>` : ""}
            </span>
          </div>
          <div class="judge-score-line" style="border-top:1px solid #1e293b;padding-top:3px;">
            <span style="color:#cbd5e1;font-weight:700;">小計</span>
            <span class="val" style="color:#fff;">${isSub ? totVal.toFixed(1) : "--"}</span>
          </div>
        </div>
        <div class="judge-manual-inputs">
          <input type="number" step="0.1" min="0" max="4" value="${accVal.toFixed(1)}" title="手動輸入準確度 (0~4.0)" onchange="updateManualJudge(${i}, 'accuracy', this.value)">
          <input type="number" step="0.1" min="0" max="6" value="${presVal.toFixed(1)}" title="手動輸入表現力 (0~6.0)" onchange="updateManualJudge(${i}, 'presentation', this.value)">
        </div>
        <button type="button" class="btn-judge-rl-test" onclick="triggerManualJudgeRedLight(${i})">🔴 重大錯誤 (-0.3)</button>
      </div>
    `;
  }
  grid.innerHTML = gridHtml;

  // Score preview
  const prevTotalEl = document.getElementById("preview-total");
  if (pmState.disqualified) {
    prevTotalEl.textContent = "DSQ";
    prevTotalEl.style.color = "#ef4444";
  } else {
    prevTotalEl.textContent = calc.submittedCount > 0 ? calc.finalScore.toFixed(2) : "0.00";
    prevTotalEl.style.color = "#fbbf24";
  }
  document.getElementById("preview-acc").textContent = calc.submittedCount > 0 ? calc.avgAccuracy.toFixed(2) : "0.00";
  document.getElementById("preview-pres").textContent = calc.submittedCount > 0 ? calc.avgPresentation.toFixed(2) : "0.00";

  // 2-Poomsae running slots
  const p1 = pmState.currentPoomsaeScores[1];
  const p2 = pmState.currentPoomsaeScores[2];
  const twoAvg = computeTwoPoomsaeSummary(p1, p2);
  document.getElementById("slot-p1").classList.toggle("active-slot", pmState.poomsaeIndex === 1);
  document.getElementById("slot-p2").classList.toggle("active-slot", pmState.poomsaeIndex === 2);
  document.getElementById("val-slot-p1").textContent = p1 ? p1.final.toFixed(2) : "--";
  document.getElementById("val-slot-p2").textContent = p2 ? p2.final.toFixed(2) : "--";
  document.getElementById("val-slot-avg").textContent = twoAvg ? twoAvg.finalScore.toFixed(2) : "--";

  // Show either Ranking or PK panel
  const isPK = pmState.mode === "pk";
  document.getElementById("ctrl-pk-panel").style.display = isPK ? "block" : "none";
  document.getElementById("ctrl-ranking-panel").style.display = isPK ? "none" : "flex";

  if (isPK) {
    const bSum = computeTwoPoomsaeSummary(pmState.pk.blue.p1, pmState.pk.blue.p2);
    const rSum = computeTwoPoomsaeSummary(pmState.pk.red.p1, pmState.pk.red.p2);
    document.getElementById("ctrl-pk-blue-name").textContent = pmState.pk.blue.name || "青方 (待登錄)";
    document.getElementById("ctrl-pk-blue-score").textContent = bSum ? bSum.finalScore.toFixed(2) : "--";
    document.getElementById("ctrl-pk-blue-sub").textContent = `P1: ${pmState.pk.blue.p1 ? pmState.pk.blue.p1.final.toFixed(2) : "--"} | P2: ${pmState.pk.blue.p2 ? pmState.pk.blue.p2.final.toFixed(2) : "--"}`;

    document.getElementById("ctrl-pk-red-name").textContent = pmState.pk.red.name || "紅方 (待登錄)";
    document.getElementById("ctrl-pk-red-score").textContent = rSum ? rSum.finalScore.toFixed(2) : "--";
    document.getElementById("ctrl-pk-red-sub").textContent = `P1: ${pmState.pk.red.p1 ? pmState.pk.red.p1.final.toFixed(2) : "--"} | P2: ${pmState.pk.red.p2 ? pmState.pk.red.p2.final.toFixed(2) : "--"}`;
  } else {
    document.getElementById("ctrl-rank-count").textContent = pmState.rankings.length;
    const listEl = document.getElementById("ctrl-ranking-list");
    if (pmState.rankings.length === 0) {
      listEl.innerHTML = `<div style="text-align:center;color:#64748b;font-size:0.78rem;padding:18px 0;">尚無登錄成績</div>`;
    } else {
      listEl.innerHTML = pmState.rankings.map((r, idx) => `
        <div class="rank-item rank-${idx + 1}">
          <div class="rank-left">
            <span class="rank-num">${idx + 1}</span>
            <div style="min-width:0;">
              <div class="rank-name">${escapeHtml(r.name)}</div>
              <div class="rank-meta">${escapeHtml(r.team || "個人")} · P1:${r.p1 ? r.p1.final.toFixed(2) : "-"} P2:${r.p2 ? r.p2.final.toFixed(2) : "-"}</div>
            </div>
          </div>
          <div class="rank-right">
            <span class="rank-score">${r.finalScore.toFixed(2)}</span>
            <button class="btn-del-rank" title="刪除此筆紀錄" onclick="deleteRankingRow('${r.id}')">✕</button>
          </div>
        </div>
      `).join("");
    }
  }

  // Update overlay toggle button state
  const ovBtn = document.getElementById("btn-toggle-overlay");
  ovBtn.textContent = pmState.showOverlay !== "none" ? "🔙 關閉排行榜 / 回到評分" : (isPK ? "⚔️ 顯示青紅 PK 獲勝畫面" : "🏆 顯示大螢幕排名榜");
}

function logControlEvent(msg, cls = "") {
  const box = document.getElementById("ctrl-log");
  if (!box) return;
  const t = new Date().toTimeString().split(" ")[0];
  const div = document.createElement("div");
  div.className = `log-row ${cls}`;
  div.textContent = `[${t}] ${msg}`;
  box.appendChild(div);
  box.scrollTop = box.scrollHeight;
}

function initPoomsaeQR() {
  const qrBox = document.getElementById("pm-qrcode-container");
  const statusEl = document.getElementById("pm-qr-status");
  const urlEl = document.getElementById("pm-qr-url");
  if (!qrBox) return;

  fetch("/api/ip")
    .then(res => {
      if (!res.ok) throw new Error();
      return res.text();
    })
    .then(ip => {
      const cleanIp = ip.trim();
      let judgeUrl;
      if (cleanIp.includes("localhost") || /^[0-9.]+$/.test(cleanIp.split(":")[0])) {
        judgeUrl = cleanIp.includes(":") ? `http://${cleanIp}/poomsae-judge.html` : `http://${cleanIp}:8080/poomsae-judge.html`;
      } else {
        judgeUrl = `${window.location.protocol}//${cleanIp}/poomsae-judge.html`;
      }

      statusEl.innerHTML = "✅ <strong>伺服器已連線！</strong>裁判手機掃碼即可評分：";
      qrBox.style.display = "inline-block";
      qrBox.innerHTML = "";
      new QRCode(qrBox, {
        text: judgeUrl,
        width: 132,
        height: 132
      });
      urlEl.textContent = judgeUrl;
    })
    .catch(() => {
      statusEl.textContent = "💡 離線模式：請啟動伺服器後即可使用手機掃碼評分。";
      qrBox.style.display = "none";
      urlEl.textContent = "";
    });
}

function broadcastPoomsaeState() {
  pmState.timestamp = Date.now();
  try {
    localStorage.setItem("tkd_poomsae_state", JSON.stringify(pmState));
  } catch (e) {}
  pmChannel.postMessage({ type: "PM_STATE", state: pmState });

  fetch("/api/poomsae/state", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(pmState)
  }).catch(() => {});
}

function broadcastPoomsaeSound(sound) {
  pmChannel.postMessage({ type: "PM_SOUND", sound });
}

// ==========================================================================
// PUBLIC SCOREBOARD VIEW LOGIC (#scoreboard)
// ==========================================================================
let sbInitialized = false;
let sbLastTimestamp = 0;

function initScoreboard() {
  if (sbInitialized) {
    renderScoreboardDOM();
    return;
  }
  sbInitialized = true;

  try {
    const saved = localStorage.getItem("tkd_poomsae_state");
    if (saved) {
      pmState = Object.assign({}, pmState, JSON.parse(saved));
    }
  } catch (e) {}

  renderScoreboardDOM();

  pmChannel.onmessage = (e) => {
    const msg = e.data;
    if (!msg) return;
    if (msg.type === "PM_STATE" && msg.state) {
      applyScoreboardState(msg.state);
    } else if (msg.type === "PM_SOUND") {
      if (msg.sound === "reveal") playRevealChime();
      if (msg.sound === "overtime") playOvertimeAlert();
    }
  };

  // Fallback server polling for cross-device / external monitor sync
  setInterval(() => {
    fetch("/api/poomsae/state")
      .then(res => res.ok ? res.json() : null)
      .then(st => {
        if (st) applyScoreboardState(st);
      })
      .catch(() => {});
  }, 800);

  // Smooth local timer loop
  setInterval(() => {
    if (!pmState.timerRunning) return;
    const el = document.getElementById("sb-big-timer");
    if (!el) return;
    const elapsed = getLiveElapsedSeconds(pmState);
    el.textContent = formatTimer(elapsed);
    el.classList.toggle("overtime", elapsed > 90);
  }, 150);
}

let sbLastRedAlertTs = 0;

function applyScoreboardState(incoming) {
  if (incoming.timestamp && incoming.timestamp < sbLastTimestamp) return;
  const wasRevealed = pmState.scoreRevealed;
  if (incoming.timestamp) sbLastTimestamp = incoming.timestamp;
  pmState = incoming;
  renderScoreboardDOM();
  if (!wasRevealed && pmState.scoreRevealed) {
    playRevealChime();
  }
  if (pmState.lastRedAlertTimestamp && pmState.lastRedAlertTimestamp > sbLastRedAlertTs) {
    sbLastRedAlertTs = pmState.lastRedAlertTimestamp;
    const sbWrap = document.getElementById("view-scoreboard");
    if (sbWrap) {
      sbWrap.classList.remove("red-alert-flash");
      void sbWrap.offsetWidth;
      sbWrap.classList.add("red-alert-flash");
    }
  }
}

function renderScoreboardDOM() {
  // Header
  document.getElementById("sb-division").textContent = pmState.division || "公認品勢組";
  document.getElementById("sb-poomsae-pill").textContent = `第 ${pmState.poomsaeIndex || 1} 品勢 · ${pmState.poomsaeName || "高麗 (Koryo)"}`;
  document.getElementById("sb-match-num").textContent = pmState.matchId ? `MATCH ${pmState.matchId}` : "";

  // Competitor Banner
  const bar = document.getElementById("sb-athlete-bar");
  const isRed = pmState.corner === "red";
  bar.classList.toggle("corner-red", isRed);
  document.getElementById("sb-corner-tag").textContent = isRed ? "HONG · 紅方" : "CHONG · 青方";
  document.getElementById("sb-athlete-name").textContent = pmState.athleteName || "等待選手上場";
  document.getElementById("sb-athlete-team").textContent = pmState.athleteTeam || "";

  // 2-Poomsae Chips (Display pre-selected Poomsae names)
  const p1 = pmState.currentPoomsaeScores && pmState.currentPoomsaeScores[1];
  const p2 = pmState.currentPoomsaeScores && pmState.currentPoomsaeScores[2];
  const avg = computeTwoPoomsaeSummary(p1, p2);
  const shortPm = (n) => (n ? n.split(" ")[0] : "");
  const hasP2 = Boolean(pmState.poomsae2Name);

  const lblP1 = document.getElementById("sb-chip-label-p1");
  const lblP2 = document.getElementById("sb-chip-label-p2");
  if (lblP1) lblP1.textContent = pmState.poomsae1Name ? `P1 · ${shortPm(pmState.poomsae1Name)}` : "POOMSAE 1";
  if (lblP2) lblP2.textContent = pmState.poomsae2Name ? `P2 · ${shortPm(pmState.poomsae2Name)}` : "POOMSAE 2";
  const boxP2 = document.getElementById("sb-chip-box-p2");
  const boxAvg = document.getElementById("sb-chip-box-avg");
  if (boxP2) boxP2.style.display = hasP2 ? "block" : "none";
  if (boxAvg) boxAvg.style.display = hasP2 ? "block" : "none";

  document.getElementById("sb-chip-p1").textContent = p1 ? p1.final.toFixed(2) : "--";
  document.getElementById("sb-chip-p2").textContent = p2 ? p2.final.toFixed(2) : "--";
  document.getElementById("sb-chip-avg").textContent = avg ? avg.finalScore.toFixed(2) : "--";

  // Red Light Warning Strip (Official WT Major/Total Deductions & DSQ)
  const rlBar = document.getElementById("sb-redlight-bar");
  const rlItemsEl = document.getElementById("sb-redlight-items");
  const sbWrap = document.getElementById("view-scoreboard");
  const violations = pmState.redLights || [];
  const hasRedAlert = violations.length > 0 || Boolean(pmState.disqualified) || Boolean(pmState.overtimeRedLight);
  if (sbWrap) sbWrap.classList.toggle("red-alert-active", hasRedAlert);

  if (rlBar && rlItemsEl) {
    if (hasRedAlert) {
      rlBar.style.display = "flex";
      let pillsHtml = "";
      if (pmState.disqualified) {
        pillsHtml += `<span class="sb-rl-pill" style="background:#dc2626;border-color:#ffffff;">⛔ ${escapeHtml(pmState.dsqReason || "DSQ 失格")}</span>`;
      }
      if (pmState.overtimeRedLight && !violations.some(v => v.type === "overtime")) {
        pillsHtml += `<span class="sb-rl-pill">${renderRedDotsHtml(1)} 演練超時 (超過 90 秒)</span>`;
      }
      pillsHtml += violations.map(v => {
        const dotCount = v.dots || Math.max(1, Math.round(Number(v.deduction) / 0.3));
        return `<span class="sb-rl-pill">${renderRedDotsHtml(dotCount)} ${escapeHtml(v.label)} (-${Number(v.deduction).toFixed(1)})</span>`;
      }).join("");
      rlItemsEl.innerHTML = pillsHtml;
    } else {
      rlBar.style.display = "none";
      rlItemsEl.innerHTML = "";
    }
  }

  const calc = calculatePoomsaeResult(pmState.judges, pmState.judgeCount, pmState.deduction);

  // Switch Live vs Reveal Stage
  const liveStage = document.getElementById("sb-live-stage");
  const revealStage = document.getElementById("sb-reveal-stage");

  if (pmState.scoreRevealed) {
    liveStage.style.display = "none";
    revealStage.style.display = "flex";

    document.getElementById("sb-rev-acc").textContent = calc.avgAccuracy.toFixed(2);
    document.getElementById("sb-rev-pres").textContent = calc.avgPresentation.toFixed(2);

    const totalHero = document.querySelector(".sb-total-hero");
    const totalNumEl = document.getElementById("sb-rev-total");
    const dedEl = document.getElementById("sb-rev-deduct");
    if (pmState.disqualified) {
      if (totalHero) totalHero.classList.add("is-dsq");
      totalNumEl.textContent = "DSQ";
      dedEl.style.display = "inline-block";
      dedEl.textContent = `⛔ ${pmState.dsqReason || "失格 (0.00)"}`;
    } else {
      if (totalHero) totalHero.classList.remove("is-dsq");
      totalNumEl.textContent = calc.finalScore.toFixed(2);
      if (pmState.deduction > 0) {
        dedEl.style.display = "inline-block";
        dedEl.textContent = `🔴 DEDUCTION 總分扣分 -${pmState.deduction.toFixed(2)}`;
      } else {
        dedEl.style.display = "none";
      }
    }

    // Render Official Judge Matrix (with individual red dots for each -0.3 major error)
    const matrix = document.getElementById("sb-matrix");
    matrix.style.gridTemplateColumns = `repeat(${pmState.judgeCount}, 1fr)`;
    let mHtml = "";
    for (let i = 1; i <= pmState.judgeCount; i++) {
      const j = pmState.judges && pmState.judges[String(i)];
      const isSub = Boolean(j && j.submitted);
      const majorCnt = (j && j.majorCount) || 0;
      const showRl = Boolean(pmState.showJudgeRedLight !== false && majorCnt > 0);
      const accDrop = calc.dropApplied && (calc.accHighJudge === i ? "HIGH" : (calc.accLowJudge === i ? "LOW" : ""));
      const presDrop = calc.dropApplied && (calc.presHighJudge === i ? "HIGH" : (calc.presLowJudge === i ? "LOW" : ""));

      mHtml += `
        <div class="sb-matrix-card ${showRl ? "has-redlight" : ""}">
          <div class="sb-matrix-judge">JUDGE ${i}</div>
          <div class="sb-matrix-row ${accDrop ? "dropped" : ""}">
            <span class="lbl">ACC</span>
            <span class="num" style="color:#38bdf8;">${isSub ? Number(j.accuracy).toFixed(1) : "--"}${accDrop ? `<span class="sb-drop-badge">${accDrop}</span>` : ""}</span>
          </div>
          <div class="sb-matrix-row ${presDrop ? "dropped" : ""}">
            <span class="lbl">PRES</span>
            <span class="num" style="color:#fbbf24;">${isSub ? Number(j.presentation).toFixed(1) : "--"}${presDrop ? `<span class="sb-drop-badge">${presDrop}</span>` : ""}</span>
          </div>
          ${showRl ? `<div class="sb-matrix-reddots" title="重大錯誤 -0.3 × ${majorCnt}">${renderRedDotsHtml(majorCnt)}</div>` : ""}
        </div>
      `;
    }
    matrix.innerHTML = mHtml;
  } else {
    liveStage.style.display = "flex";
    revealStage.style.display = "none";

    const elapsed = getLiveElapsedSeconds(pmState);
    const bigTimer = document.getElementById("sb-big-timer");
    bigTimer.textContent = formatTimer(elapsed);
    bigTimer.classList.toggle("overtime", elapsed > 90);

    const statusEl = document.getElementById("sb-live-status");
    if (pmState.disqualified) {
      statusEl.textContent = "⛔ DISQUALIFIED · 失格 (DSQ)";
    } else if (pmState.timerRunning) {
      statusEl.textContent = "PERFORMANCE IN PROGRESS · 演練進行中";
    } else if (calc.submittedCount >= pmState.judgeCount) {
      statusEl.textContent = "ALL JUDGES SUBMITTED · 全體裁判已送出分數";
    } else {
      statusEl.textContent = `JUDGES SCORING · 裁判評分進度 (${calc.submittedCount} / ${pmState.judgeCount})`;
    }

    const lamps = document.getElementById("sb-judge-lamps");
    let lHtml = "";
    const nowMs = Date.now();
    for (let i = 1; i <= pmState.judgeCount; i++) {
      const j = pmState.judges && pmState.judges[String(i)];
      const isSub = Boolean(j && j.submitted);
      const majorCnt = (j && j.majorCount) || 0;
      const showJudgeRl = Boolean(pmState.showJudgeRedLight !== false && majorCnt > 0);
      const recentFlash = showJudgeRl && j && j.lastMajorTimestamp && (nowMs - j.lastMajorTimestamp < 1200);
      lHtml += `
        <div class="sb-lamp ${isSub ? "submitted" : ""} ${showJudgeRl ? "redlight-on" : ""} ${recentFlash ? "redlight-flash" : ""}">
          <div class="sb-lamp-led"></div>
          <div class="sb-lamp-title">J${i}</div>
          <div class="sb-lamp-state">${isSub ? "✓ SUBMITTED" : "SCORING..."}</div>
          <div class="sb-lamp-reddots">${showJudgeRl ? renderRedDotsHtml(majorCnt) : ""}</div>
        </div>
      `;
    }
    lamps.innerHTML = lHtml;
  }

  // Overlays (Ranking / PK)
  const rankOv = document.getElementById("sb-overlay-ranking");
  const pkOv = document.getElementById("sb-overlay-pk");
  rankOv.classList.toggle("show", pmState.showOverlay === "ranking");
  pkOv.classList.toggle("show", pmState.showOverlay === "pk");

  if (pmState.showOverlay === "ranking") {
    document.getElementById("sb-overlay-division").textContent = pmState.division || "";
    const tbody = document.getElementById("sb-ranking-tbody");
    if (!pmState.rankings || pmState.rankings.length === 0) {
      tbody.innerHTML = `<tr><td colspan="7" style="text-align:center;color:#64748b;padding:4vh;">尚無成績紀錄</td></tr>`;
    } else {
      tbody.innerHTML = pmState.rankings.slice(0, 10).map((r, idx) => `
        <tr class="top-${idx + 1}">
          <td>#${idx + 1}</td>
          <td>${escapeHtml(r.name)}</td>
          <td style="color:#cbd5e1;">${escapeHtml(r.team || "-")}</td>
          <td class="col-num">${r.p1 ? r.p1.final.toFixed(2) : "--"}</td>
          <td class="col-num">${r.p2 ? r.p2.final.toFixed(2) : "--"}</td>
          <td class="col-num" style="color:#fde68a;">${r.avgPres.toFixed(2)}</td>
          <td class="col-num col-final">${r.finalScore.toFixed(2)}</td>
        </tr>
      `).join("");
    }
  }

  if (pmState.showOverlay === "pk") {
    document.getElementById("sb-overlay-pk-div").textContent = pmState.division || "";
    const b = pmState.pk.blue;
    const r = pmState.pk.red;
    const bSum = computeTwoPoomsaeSummary(b.p1, b.p2);
    const rSum = computeTwoPoomsaeSummary(r.p1, r.p2);

    document.getElementById("sb-pk-blue-name").textContent = b.name || "青方選手";
    document.getElementById("sb-pk-blue-team").textContent = b.team || "";
    document.getElementById("sb-pk-blue-score").textContent = bSum ? bSum.finalScore.toFixed(2) : "--";
    document.getElementById("sb-pk-blue-details").innerHTML = `
      <span>P1: ${b.p1 ? b.p1.final.toFixed(2) : "--"}</span>
      <span>P2: ${b.p2 ? b.p2.final.toFixed(2) : "--"}</span>
      <span>表現力: ${bSum ? bSum.avgPres.toFixed(2) : "--"}</span>
    `;

    document.getElementById("sb-pk-red-name").textContent = r.name || "紅方選手";
    document.getElementById("sb-pk-red-team").textContent = r.team || "";
    document.getElementById("sb-pk-red-score").textContent = rSum ? rSum.finalScore.toFixed(2) : "--";
    document.getElementById("sb-pk-red-details").innerHTML = `
      <span>P1: ${r.p1 ? r.p1.final.toFixed(2) : "--"}</span>
      <span>P2: ${r.p2 ? r.p2.final.toFixed(2) : "--"}</span>
      <span>表現力: ${rSum ? rSum.avgPres.toFixed(2) : "--"}</span>
    `;

    const bCard = document.getElementById("sb-pk-blue-card");
    const rCard = document.getElementById("sb-pk-red-card");
    const reasonEl = document.getElementById("sb-pk-reason");
    bCard.classList.remove("winner");
    rCard.classList.remove("winner");
    reasonEl.textContent = "";

    if (bSum && rSum) {
      const cmp = compareWtRecords(bSum, rSum); // <0 means bSum > rSum
      if (cmp < 0) {
        bCard.classList.add("winner");
        reasonEl.textContent = Math.abs(bSum.finalScore - rSum.finalScore) <= 0.0005
          ? "⚖️ 同分依 WT 規則判定：青方表現力 / 總分較高獲勝！"
          : `🏆 青方 (${b.name || "CHONG"}) 獲勝！`;
      } else if (cmp > 0) {
        rCard.classList.add("winner");
        reasonEl.textContent = Math.abs(bSum.finalScore - rSum.finalScore) <= 0.0005
          ? "⚖️ 同分依 WT 規則判定：紅方表現力 / 總分較高獲勝！"
          : `🏆 紅方 (${r.name || "HONG"}) 獲勝！`;
      } else {
        reasonEl.textContent = "⚖️ 雙方完全平手（需加賽決定勝負）";
      }
    }
  }
}

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

// ==========================================================================
// Bootstrap & Audio Unlock
// ==========================================================================
window.addEventListener("DOMContentLoaded", route);
window.addEventListener("hashchange", route);
window.addEventListener("click", initPmAudio);
window.addEventListener("keydown", initPmAudio);
window.addEventListener("touchstart", initPmAudio, { passive: true });
