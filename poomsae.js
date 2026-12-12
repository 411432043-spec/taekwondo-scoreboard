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
  division: "",
  corner: "blue", // "blue" | "red"
  athleteName: "",
  athleteTeam: "",
  poomsaeIndex: 1, // 1 | 2
  poomsae1Name: "高麗 (Koryo)",
  poomsae2Name: "金剛 (Keumgang)", // "" means NONE (single poomsae)
  poomsaeName: "高麗 (Koryo)",

  // Countdown Timer (WT Recognized Poomsae default 90s = 1:30 down to 0:00)
  timerDuration: 90,
  timerRemaining: 90,
  timerRunning: false,
  timerEndTime: null,

  // 60s Rest Timer between Poomsae 1 & Poomsae 2 (Persistent Top-Most Bottom-Left HUD)
  restDuration: 60,
  restActive: false,
  restRunning: false,
  restRemaining: 60,
  restEndTime: null,

  // Pre-entered Athlete Roster / Queue: [{ id, name, team }]
  roster: [],
  currentRosterIndex: -1,

  // Operator special deduction (e.g. -0.3 overtime / boundary, -0.6 restart)
  deduction: 0,

  // Judge submissions map: { "1": { judge, accuracy, presentation, presSpeed, presRhythm, presEnergy, total, minorCount, majorCount, submitted, status }, ... }
  judges: {},

  // Reveal & overlay states (Default to ranking board before any athlete takes stage)
  scoreRevealed: false,
  showOverlay: "ranking", // "none" | "ranking" | "pk"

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

// Distinct Arena Buzzer / Horn when 60s Rest Timer ends (completely different from Score Reveal Chime)
function playRestEndSound() {
  initPmAudio();
  if (!pmAudioCtx) return;
  try {
    const now = pmAudioCtx.currentTime;
    const duration = 1.25;

    const filter = pmAudioCtx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.setValueAtTime(780, now);

    const masterGain = pmAudioCtx.createGain();
    masterGain.gain.setValueAtTime(0.001, now);
    masterGain.gain.linearRampToValueAtTime(0.24, now + 0.03);
    masterGain.gain.setValueAtTime(0.24, now + duration - 0.22);
    masterGain.gain.linearRampToValueAtTime(0.001, now + duration);

    const osc1 = pmAudioCtx.createOscillator();
    osc1.type = "sawtooth";
    osc1.frequency.setValueAtTime(165, now);

    const osc2 = pmAudioCtx.createOscillator();
    osc2.type = "triangle";
    osc2.frequency.setValueAtTime(247.5, now);

    osc1.connect(filter);
    osc2.connect(filter);
    filter.connect(masterGain);
    masterGain.connect(pmAudioCtx.destination);

    osc1.start(now);
    osc2.start(now);
    osc1.stop(now + duration + 0.02);
    osc2.stop(now + duration + 0.02);
  } catch (e) {}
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
  const s = Math.max(0, Math.ceil(seconds));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${rem < 10 ? "0" : ""}${rem}`;
}

function getLiveRemainingSeconds(st) {
  if (st.timerRunning && st.timerEndTime) {
    return Math.max(0, (st.timerEndTime - Date.now()) / 1000);
  }
  if (typeof st.timerRemaining === "number") return Math.max(0, st.timerRemaining);
  return st.timerDuration || 90;
}

function getLiveRestRemainingSeconds(st) {
  if (st.restRunning && st.restEndTime) {
    return Math.max(0, (st.restEndTime - Date.now()) / 1000);
  }
  if (typeof st.restRemaining === "number") return Math.max(0, st.restRemaining);
  return st.restDuration || 60;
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
        "poomsae.html?v=20261212d#scoreboard",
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
      pmState.timerEndTime = null;
      pmState.restRunning = false;
      pmState.restEndTime = null;
      if (typeof pmState.timerDuration !== "number" || pmState.timerDuration <= 0) pmState.timerDuration = 90;
      if (typeof pmState.timerRemaining !== "number") pmState.timerRemaining = pmState.timerDuration;
      if (typeof pmState.restDuration !== "number" || pmState.restDuration <= 0) pmState.restDuration = 60;
      if (typeof pmState.restRemaining !== "number") pmState.restRemaining = pmState.restDuration;
      if (!Array.isArray(pmState.roster)) pmState.roster = [];
      if (typeof pmState.currentRosterIndex !== "number") pmState.currentRosterIndex = -1;
      if (pmState.division === "個人公認品勢組") pmState.division = "";
      if (!pmState.poomsae1Name) pmState.poomsae1Name = pmState.poomsaeName || "高麗 (Koryo)";
      if (typeof pmState.poomsae2Name !== "string") pmState.poomsae2Name = "金剛 (Keumgang)";
      // If no athlete is on stage yet, default to the Ranking/PK standby screen
      if (!pmState.athleteName && !pmState.scoreRevealed && !pmState.timerRunning && pmState.showOverlay === "none") {
        pmState.showOverlay = pmState.mode === "pk" ? "pk" : "ranking";
      }
      syncActivePoomsaeName();
    }
  } catch (e) {}

  syncFormFromState();
  bindControlEvents();
  initPoomsaeQR();
  renderControlDOM();
  broadcastPoomsaeState();
  logControlEvent("品勢計分主控台已啟動，支援預先批次名單、第1/2品勢與 60 秒休息倒數。", "highlight");

  // Push initial session to server so mobile judges stay aligned
  fetch("/api/poomsae/state", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(pmState)
  }).catch(() => {});

  // Poll mobile judge submissions every 400ms
  ctrlPollInterval = setInterval(pollJudgeSubmissions, 400);

  // Local countdown timer & 60s rest timer tick + 1s sync heartbeat while running
  let lastTimerSyncMs = 0;
  let lastRestSyncMs = 0;
  ctrlTimerInterval = setInterval(() => {
    // 1. Main performance countdown
    if (pmState.timerRunning) {
      const rem = getLiveRemainingSeconds(pmState);
      const el = document.getElementById("ctrl-timer-val");
      if (el) {
        el.textContent = formatTimer(rem);
        el.style.color = rem <= 10 ? "#ef4444" : "#fbbf24";
      }
      if (rem <= 0) {
        pmState.timerRunning = false;
        pmState.timerRemaining = 0;
        pmState.timerEndTime = null;
        if (!overtimeAlerted) {
          overtimeAlerted = true;
          playOvertimeAlert();
          broadcastPoomsaeSound("overtime");
          logControlEvent("⏰ 演練倒數時間結束 (0:00)！", "highlight");
        }
        renderControlDOM();
        broadcastPoomsaeState();
      } else if (Date.now() - lastTimerSyncMs >= 1000) {
        lastTimerSyncMs = Date.now();
        pmState.timerRemaining = rem;
        broadcastPoomsaeState();
      }
    }

    // 2. 60s Rest countdown between Poomsae 1 & Poomsae 2
    if (pmState.restRunning) {
      const rRem = getLiveRestRemainingSeconds(pmState);
      const rEl = document.getElementById("ctrl-rest-val");
      if (rEl) {
        rEl.textContent = formatTimer(rRem);
      }
      if (rRem <= 0) {
        pmState.restRunning = false;
        pmState.restRemaining = 0;
        pmState.restEndTime = null;
        playRestEndSound();
        broadcastPoomsaeSound("restEnd");
        logControlEvent("📢 兩品勢間休息時間結束 (0:00)，蜂鳴器已響起！", "highlight");
        renderControlDOM();
        broadcastPoomsaeState();
      } else if (Date.now() - lastRestSyncMs >= 1000) {
        lastRestSyncMs = Date.now();
        pmState.restRemaining = rRem;
        broadcastPoomsaeState();
      }
    }
  }, 150);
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
  const durInput = document.getElementById("cfg-timer-duration");
  if (durInput) durInput.value = String(pmState.timerDuration || 90);
  const restDurInput = document.getElementById("cfg-rest-duration");
  if (restDurInput) restDurInput.value = String(pmState.restDuration || 60);
  document.getElementById("cfg-athlete-name").value = pmState.athleteName || "";
  document.getElementById("cfg-athlete-team").value = pmState.athleteTeam || "";

  syncPoomsaeDropdown("cfg-poomsae1-select", "custom-poomsae1-group", "cfg-poomsae1-custom", pmState.poomsae1Name, false);
  syncPoomsaeDropdown("cfg-poomsae2-select", "custom-poomsae2-group", "cfg-poomsae2-custom", pmState.poomsae2Name, true);

  document.getElementById("btn-corner-blue").classList.toggle("active", pmState.corner !== "red");
  document.getElementById("btn-corner-red").classList.toggle("active", pmState.corner === "red");
}

function bindControlEvents() {
  // Corner switches (auto-clear or load corner's own P1/P2 scores)
  const switchCorner = (targetCorner) => {
    if (pmState.corner === targetCorner) return;
    pmState.corner = targetCorner;
    if (pmState.mode === "pk") {
      const sideData = pmState.pk[targetCorner] || { p1: null, p2: null };
      pmState.currentPoomsaeScores = { 1: sideData.p1 || null, 2: sideData.p2 || null };
    } else {
      pmState.currentPoomsaeScores = { 1: null, 2: null };
    }
    pmState.poomsaeIndex = 1;
    pmState.scoreRevealed = false;
    syncActivePoomsaeName();
    syncFormFromState();
    applyAthleteSettings(false);
  };
  document.getElementById("btn-corner-blue").onclick = () => switchCorner("blue");
  document.getElementById("btn-corner-red").onclick = () => switchCorner("red");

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
  document.getElementById("btn-timer-plus10").onclick = () => adjustPmTimer(10);
  document.getElementById("btn-timer-minus10").onclick = () => adjustPmTimer(-10);
  document.getElementById("cfg-timer-duration").onchange = () => {
    const v = parseInt(document.getElementById("cfg-timer-duration").value, 10);
    pmState.timerDuration = isNaN(v) ? 90 : Math.max(10, Math.min(300, v));
    if (!pmState.timerRunning) {
      pmState.timerRemaining = pmState.timerDuration;
    }
    renderControlDOM();
    broadcastPoomsaeState();
  };
  document.getElementById("cfg-rest-duration").onchange = () => {
    const v = parseInt(document.getElementById("cfg-rest-duration").value, 10);
    pmState.restDuration = isNaN(v) ? 60 : Math.max(5, Math.min(300, v));
    if (!pmState.restRunning) {
      pmState.restRemaining = pmState.restDuration;
    }
    renderControlDOM();
    broadcastPoomsaeState();
  };
  document.getElementById("btn-rest-toggle").onclick = toggleRestTimer;
  document.getElementById("btn-rest-stop").onclick = stopRestTimer;

  // Roster / Batch athlete import controls
  document.getElementById("btn-toggle-roster-import").onclick = () => {
    const box = document.getElementById("roster-import-box");
    const isHidden = box.style.display === "none";
    box.style.display = isHidden ? "block" : "none";
    if (isHidden) document.getElementById("roster-batch-input").focus();
  };
  document.getElementById("btn-roster-append").onclick = () => importRoster(false);
  document.getElementById("btn-roster-replace").onclick = () => importRoster(true);
  document.getElementById("btn-clear-roster").onclick = () => {
    if ((pmState.roster || []).length === 0) return;
    if (confirm("確定要清空所有預先輸入的出賽選手名單嗎？")) {
      pmState.roster = [];
      pmState.currentRosterIndex = -1;
      logControlEvent("已清空出賽選手名單");
      renderControlDOM();
      broadcastPoomsaeState();
    }
  };
  document.getElementById("btn-roster-prev").onclick = () => stepRoster(-1);
  document.getElementById("btn-roster-next").onclick = () => stepRoster(1);
  document.getElementById("btn-sound-chime").onclick = () => {
    initPmAudio();
    playRevealChime();
    broadcastPoomsaeSound("reveal");
  };

  // Deductions
  document.getElementById("btn-deduct-03").onclick = () => adjustDeduction(0.3);
  document.getElementById("btn-deduct-06").onclick = () => adjustDeduction(0.6);
  document.getElementById("btn-deduct-minus03").onclick = () => adjustDeduction(-0.3);
  document.getElementById("btn-deduct-clear").onclick = () => {
    pmState.deduction = 0;
    logControlEvent("已清除主審特殊扣分");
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
  const resetAllBtn = document.getElementById("btn-reset-all");
  if (resetAllBtn) resetAllBtn.onclick = resetPoomsaeAll;
  document.getElementById("btn-clear-ranking").onclick = () => {
    if (confirm("確定要清空所有排名榜成績紀錄嗎？")) {
      pmState.rankings = [];
      if (!pmState.athleteName) {
        pmState.showOverlay = "ranking";
      }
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
  const durEl = document.getElementById("cfg-timer-duration");
  if (durEl) {
    const v = parseInt(durEl.value, 10);
    if (!isNaN(v) && v >= 10 && v <= 300) {
      pmState.timerDuration = v;
      if (!pmState.timerRunning && pmState.timerRemaining === 0) {
        pmState.timerRemaining = v;
      }
    }
  }
  const prevName = pmState.athleteName || "";
  const prevTeam = pmState.athleteTeam || "";
  const nextName = document.getElementById("cfg-athlete-name").value.trim();
  const nextTeam = document.getElementById("cfg-athlete-team").value.trim();
  const athleteChanged = (nextName !== prevName || nextTeam !== prevTeam);

  pmState.athleteName = nextName;
  pmState.athleteTeam = nextTeam;
  pmState.poomsae1Name = readPoomsaeDropdown("cfg-poomsae1-select", "cfg-poomsae1-custom", false);
  pmState.poomsae2Name = readPoomsaeDropdown("cfg-poomsae2-select", "cfg-poomsae2-custom", true);

  if (athleteChanged) {
    // Auto-clear top-right P1/P2/AVG when switching to a different athlete (or load their existing scores if returning)
    let matched = null;
    if (pmState.mode === "pk") {
      const side = pmState.pk[pmState.corner === "red" ? "red" : "blue"];
      if (side && side.name === nextName && side.team === nextTeam) matched = side;
    } else if (nextName) {
      matched = (pmState.rankings || []).find(r => r.name === nextName && r.team === nextTeam) || null;
    }
    pmState.currentPoomsaeScores = matched
      ? { 1: matched.p1 || null, 2: matched.p2 || null }
      : { 1: null, 2: null };
    pmState.poomsaeIndex = 1;
    pmState.scoreRevealed = false;
    pmState.timerRunning = false;
    pmState.timerRemaining = pmState.timerDuration || 90;
    pmState.timerEndTime = null;
    overtimeAlerted = false;
    if (nextName) {
      // Athlete is now taking the stage -> leave standby Ranking screen
      pmState.showOverlay = "none";
    }
  } else if (showLog && nextName && pmState.showOverlay !== "none") {
    pmState.showOverlay = "none";
  }

  syncActivePoomsaeName();

  if (showLog) {
    const p2Text = pmState.poomsae2Name ? ` / 第2品勢: ${pmState.poomsae2Name}` : "（單品勢）";
    logControlEvent(`已更新設定：${pmState.athleteName || "(未命名)"} · 第1品勢: ${pmState.poomsae1Name}${p2Text}${athleteChanged ? "（已自動清零成績與計時）" : ""}`);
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
    pmState.timerRemaining = getLiveRemainingSeconds(pmState);
    pmState.timerRunning = false;
    pmState.timerEndTime = null;
    logControlEvent(`演練倒數暫停 (${formatTimer(pmState.timerRemaining)})`);
  } else {
    if ((pmState.timerRemaining || 0) <= 0) {
      pmState.timerRemaining = pmState.timerDuration || 90;
    }
    overtimeAlerted = false;
    pmState.timerRunning = true;
    pmState.timerEndTime = Date.now() + pmState.timerRemaining * 1000;
    pmState.restRunning = false;
    pmState.restActive = false;
    pmState.restEndTime = null;
    pmState.restRemaining = pmState.restDuration || 60;
    pmState.scoreRevealed = false;
    pmState.showOverlay = "none";
    logControlEvent(`演練倒數開始 (${formatTimer(pmState.timerRemaining)})`);
  }
  renderControlDOM();
  broadcastPoomsaeState();
}

function adjustPmTimer(deltaSec) {
  const current = getLiveRemainingSeconds(pmState);
  const next = Math.max(0, Math.min(600, Math.round(current + deltaSec)));
  pmState.timerRemaining = next;
  if (pmState.timerRunning) {
    pmState.timerEndTime = Date.now() + next * 1000;
  }
  if (next > 0) overtimeAlerted = false;
  logControlEvent(`手動調整演練時間 ${deltaSec > 0 ? "+" : ""}${deltaSec} 秒 ➔ ${formatTimer(next)}`);
  renderControlDOM();
  broadcastPoomsaeState();
}

function resetPmTimer() {
  pmState.timerRunning = false;
  pmState.timerRemaining = pmState.timerDuration || 90;
  pmState.timerEndTime = null;
  overtimeAlerted = false;
  renderControlDOM();
  broadcastPoomsaeState();
}

function toggleRestTimer() {
  initPmAudio();
  if (pmState.restRunning) {
    pmState.restRemaining = getLiveRestRemainingSeconds(pmState);
    pmState.restRunning = false;
    pmState.restEndTime = null;
    logControlEvent(`☕ 休息倒數暫停 (${formatTimer(pmState.restRemaining)})`);
  } else {
    if (!pmState.restActive || (pmState.restRemaining || 0) <= 0) {
      pmState.restRemaining = pmState.restDuration || 60;
    }
    pmState.restActive = true;
    pmState.restRunning = true;
    pmState.restEndTime = Date.now() + pmState.restRemaining * 1000;
    pmState.timerRunning = false;
    pmState.timerEndTime = null;
    pmState.scoreRevealed = false;
    pmState.showOverlay = pmState.mode === "pk" ? "pk" : "ranking";
    logControlEvent(`☕ 開始品勢間休息倒數 (${formatTimer(pmState.restRemaining)})，大螢幕已自動切換至排行榜`, "highlight");
  }
  renderControlDOM();
  broadcastPoomsaeState();
}

function stopRestTimer() {
  pmState.restActive = false;
  pmState.restRunning = false;
  pmState.restRemaining = pmState.restDuration || 60;
  pmState.restEndTime = null;
  logControlEvent("已結束並隱藏左下角休息倒數");
  renderControlDOM();
  broadcastPoomsaeState();
}

// ==========================================================================
// Batch Athlete Roster / Queue Management
// ==========================================================================
function parseRosterLines(rawText) {
  const lines = String(rawText || "").split(/\r?\n/);
  const result = [];
  lines.forEach(line => {
    const clean = line.trim();
    if (!clean) return;
    let name = clean;
    let team = "";
    if (/[,，\/\t|]/.test(clean)) {
      const parts = clean.split(/[,，\/\t|]/).map(s => s.trim()).filter(Boolean);
      name = parts[0] || "";
      team = parts.slice(1).join(" ");
    } else if (/\s{2,}/.test(clean)) {
      const parts = clean.split(/\s{2,}/).map(s => s.trim()).filter(Boolean);
      name = parts[0] || "";
      team = parts.slice(1).join(" ");
    } else if (/^[\u4e00-\u9fff]+\s+.+/.test(clean)) {
      const idx = clean.indexOf(" ");
      name = clean.slice(0, idx).trim();
      team = clean.slice(idx + 1).trim();
    }
    if (name) {
      result.push({
        id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        name,
        team
      });
    }
  });
  return result;
}

function importRoster(replaceMode) {
  const ta = document.getElementById("roster-batch-input");
  const parsed = parseRosterLines(ta ? ta.value : "");
  if (parsed.length === 0) {
    alert("請至少輸入一位選手（每行一位）！");
    return;
  }
  if (!Array.isArray(pmState.roster)) pmState.roster = [];
  if (replaceMode) {
    pmState.roster = parsed;
    pmState.currentRosterIndex = -1;
  } else {
    pmState.roster = pmState.roster.concat(parsed);
  }
  if (ta) ta.value = "";
  const box = document.getElementById("roster-import-box");
  if (box) box.style.display = "none";

  logControlEvent(`📋 已${replaceMode ? "載入" : "新增"} ${parsed.length} 位出賽選手（目前名單共 ${pmState.roster.length} 位，已同步顯示於 RANKING 榜單）`, "success");

  renderControlDOM();
  broadcastPoomsaeState();
}

function buildCombinedRankingRows() {
  const scored = (pmState.rankings || []).map((r, idx) => ({
    scored: true,
    rankLabel: `#${idx + 1}`,
    rowClass: `top-${idx + 1}`,
    id: r.id,
    name: r.name,
    team: r.team || "",
    p1: r.p1,
    p2: r.p2,
    finalScore: r.finalScore
  }));

  const seenKeys = new Set(scored.map(r => `${r.name}\u0000${r.team}`));
  const unscored = [];
  (pmState.roster || []).forEach((item, idx) => {
    const team = item.team || "";
    const key = `${item.name}\u0000${team}`;
    if (!seenKeys.has(key)) {
      seenKeys.add(key);
      unscored.push({
        scored: false,
        rankLabel: "--",
        rowClass: "unscored-row",
        rosterIndex: idx,
        name: item.name,
        team,
        p1: null,
        p2: null,
        finalScore: null
      });
    }
  });

  return { scored, unscored, all: scored.concat(unscored) };
}

function selectRosterAthlete(idx) {
  const list = pmState.roster || [];
  if (idx < 0 || idx >= list.length) return;
  const item = list[idx];
  pmState.currentRosterIndex = idx;
  pmState.athleteName = item.name;
  pmState.athleteTeam = item.team || "";
  if (pmState.mode === "pk") {
    pmState.corner = idx % 2 === 0 ? "blue" : "red";
  }

  let matched = null;
  if (pmState.mode === "pk") {
    const side = pmState.pk[pmState.corner === "red" ? "red" : "blue"];
    if (side && side.name === item.name && side.team === (item.team || "")) matched = side;
  } else {
    matched = (pmState.rankings || []).find(r => r.name === item.name && r.team === (item.team || "")) || null;
  }

  pmState.currentPoomsaeScores = matched
    ? { 1: matched.p1 || null, 2: matched.p2 || null }
    : { 1: null, 2: null };
  pmState.poomsaeIndex = 1;
  pmState.restActive = false;
  pmState.restRunning = false;
  pmState.restEndTime = null;
  pmState.restRemaining = pmState.restDuration || 60;
  syncActivePoomsaeName();
  syncFormFromState();
  unlockJudgesForNewRoutine();
  logControlEvent(`🥋 已切換上場選手 [#${idx + 1}]：${item.name}${item.team ? " (" + item.team + ")" : ""}`, "highlight");
}

function stepRoster(delta) {
  const list = pmState.roster || [];
  if (list.length === 0) {
    if (delta > 0) prepareNextAthlete();
    return;
  }
  const nextIdx = pmState.currentRosterIndex < 0
    ? (delta > 0 ? 0 : list.length - 1)
    : pmState.currentRosterIndex + delta;
  if (nextIdx < 0) {
    logControlEvent("已經是名單第一位選手");
    return;
  }
  if (nextIdx >= list.length) {
    alert("已經到達出賽名單最後一位選手！");
    return;
  }
  selectRosterAthlete(nextIdx);
}

function deleteRosterItem(idx, e) {
  if (e) e.stopPropagation();
  pmState.roster = (pmState.roster || []).filter((_, i) => i !== idx);
  if (pmState.currentRosterIndex === idx) pmState.currentRosterIndex = -1;
  else if (pmState.currentRosterIndex > idx) pmState.currentRosterIndex--;
  renderControlDOM();
  broadcastPoomsaeState();
}

function resetPoomsaeAll() {
  if (!confirm("確定要一鍵清除整場品勢比賽嗎？\n這將清空所有裁判分數、選手資料、排名榜、PK 紀錄並重置倒數計時與手機裁判端！")) {
    return;
  }
  pmState.sessionId = Date.now().toString();
  pmState.corner = "blue";
  pmState.athleteName = "";
  pmState.athleteTeam = "";
  pmState.poomsaeIndex = 1;
  syncActivePoomsaeName();
  pmState.timerRunning = false;
  pmState.timerRemaining = pmState.timerDuration || 90;
  pmState.timerEndTime = null;
  pmState.restActive = false;
  pmState.restRunning = false;
  pmState.restRemaining = pmState.restDuration || 60;
  pmState.restEndTime = null;
  pmState.currentRosterIndex = -1;
  overtimeAlerted = false;
  pmState.deduction = 0;
  pmState.judges = {};
  pmState.scoreRevealed = false;
  pmState.showOverlay = pmState.mode === "pk" ? "pk" : "ranking";
  pmState.currentPoomsaeScores = { 1: null, 2: null };
  pmState.rankings = [];
  pmState.pk = {
    blue: { name: "", team: "", p1: null, p2: null },
    red: { name: "", team: "", p1: null, p2: null }
  };
  lastSubmittedCounts = {};

  fetch("/api/poomsae/reset-judges", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sessionId: pmState.sessionId })
  }).catch(() => {});

  const logBox = document.getElementById("ctrl-log");
  if (logBox) logBox.innerHTML = "";
  syncFormFromState();
  logControlEvent("🗑️ 已一鍵清除整場比賽資料與裁判分數，系統已完全重置！", "highlight");
  renderControlDOM();
  broadcastPoomsaeState();
}

function adjustDeduction(delta) {
  const next = Math.round((pmState.deduction + delta) * 10) / 10;
  pmState.deduction = Math.max(0, next);
  if (pmState.scoreRevealed) {
    const calc = calculatePoomsaeResult(pmState.judges, pmState.judgeCount, pmState.deduction);
    if (calc.submittedCount > 0) {
      saveScoreToBoard({
        final: calc.finalScore,
        acc: calc.avgAccuracy,
        pres: calc.avgPresentation,
        allTotal: calc.allJudgesTotal,
        poomsaeName: pmState.poomsaeName
      });
    }
  }
  logControlEvent(`主審特殊扣分調整為 -${pmState.deduction.toFixed(2)}`);
  renderControlDOM();
  broadcastPoomsaeState();
}

function unlockJudgesForNewRoutine() {
  pmState.sessionId = Date.now().toString();
  pmState.judges = {};
  pmState.deduction = 0;
  pmState.scoreRevealed = false;
  pmState.showOverlay = "none";
  pmState.restActive = false;
  pmState.restRunning = false;
  pmState.restEndTime = null;
  pmState.restRemaining = pmState.restDuration || 60;
  resetPmTimer();
  lastSubmittedCounts = {};

  fetch("/api/poomsae/reset-judges", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sessionId: pmState.sessionId })
  }).catch(() => {});

  logControlEvent("🔄 已開放評分並重置所有手機裁判端，準備開始下一套品勢！", "highlight");
  renderControlDOM();
  broadcastPoomsaeState();
}

function prepareNextAthlete() {
  const list = pmState.roster || [];
  if (list.length > 0 && pmState.currentRosterIndex + 1 < list.length) {
    selectRosterAthlete(pmState.currentRosterIndex + 1);
    return;
  }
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

function saveScoreToBoard(slotData) {
  // Sync athlete name/team from input in case operator typed without clicking Apply
  const nameInp = document.getElementById("cfg-athlete-name");
  const teamInp = document.getElementById("cfg-athlete-team");
  if (nameInp && nameInp.value.trim()) pmState.athleteName = nameInp.value.trim();
  if (teamInp) pmState.athleteTeam = teamInp.value.trim();

  pmState.currentPoomsaeScores[pmState.poomsaeIndex] = slotData;

  const athleteName = pmState.athleteName || (pmState.mode === "pk" ? (pmState.corner === "red" ? "HONG" : "CHONG") : "ATHLETE");
  const athleteTeam = pmState.athleteTeam || "";

  if (pmState.mode === "pk") {
    const side = pmState.corner === "red" ? "red" : "blue";
    pmState.pk[side].name = athleteName;
    pmState.pk[side].team = athleteTeam;
    if (pmState.poomsaeIndex === 1) pmState.pk[side].p1 = slotData;
    else pmState.pk[side].p2 = slotData;
    return `${side === "blue" ? "青方" : "紅方"} [${athleteName}] 第 ${pmState.poomsaeIndex} 品勢：${slotData.final.toFixed(2)}`;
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
    return `[${athleteName}] 第 ${pmState.poomsaeIndex} 品勢 (${slotData.final.toFixed(2)})，最新總分：${entry.finalScore.toFixed(2)}`;
  }
}

function revealCurrentScore() {
  initPmAudio();
  const calc = calculatePoomsaeResult(pmState.judges, pmState.judgeCount, pmState.deduction);
  if (calc.submittedCount === 0) {
    alert("目前尚無任何裁判送出分數！\n您可以等手機裁判送出，或點擊「🎲 模擬裁判給分」測試。");
    return;
  }
  if (pmState.timerRunning) {
    pmState.timerRemaining = getLiveRemainingSeconds(pmState);
    pmState.timerRunning = false;
    pmState.timerEndTime = null;
  }
  pmState.scoreRevealed = true;
  pmState.showOverlay = "none";

  const slotData = {
    final: calc.finalScore,
    acc: calc.avgAccuracy,
    pres: calc.avgPresentation,
    allTotal: calc.allJudgesTotal,
    poomsaeName: pmState.poomsaeName
  };

  // Automatically record to Ranking Board / PK Match upon Reveal
  const recordInfo = saveScoreToBoard(slotData);

  playRevealChime();
  broadcastPoomsaeSound("reveal");
  logControlEvent(`✨ 公布成績並已自動登錄榜單！${recordInfo}`, "success");

  renderControlDOM();
  broadcastPoomsaeState();
}

function recordCurrentScore() {
  const calc = calculatePoomsaeResult(pmState.judges, pmState.judgeCount, pmState.deduction);
  if (calc.submittedCount === 0) {
    alert("目前尚無任何裁判送出分數，無法登錄成績！");
    return;
  }

  const slotData = {
    final: calc.finalScore,
    acc: calc.avgAccuracy,
    pres: calc.avgPresentation,
    allTotal: calc.allJudgesTotal,
    poomsaeName: pmState.poomsaeName
  };
  const recordInfo = saveScoreToBoard(slotData);
  logControlEvent(`💾 已更新榜單成績：${recordInfo}`, "success");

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
    pmState.judges[String(i)] = {
      judge: i,
      sessionId: pmState.sessionId,
      accuracy: acc,
      presentation: pres,
      total: Math.round((acc + pres) * 10) / 10,
      submitted: true,
      status: "submitted",
      manual: true
    };
  }
  playJudgeSubmitTick();
  logControlEvent(`🎲 已自動模擬 ${pmState.judgeCount} 位裁判給分，請按「公布成績並亮分」查看效果！`, "highlight");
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
        if (!prev || prev.lastSeen !== incoming.lastSeen || prev.submitted !== incoming.submitted || prev.accuracy !== incoming.accuracy || prev.presentation !== incoming.presentation) {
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

  // Countdown Timer
  const rem = getLiveRemainingSeconds(pmState);
  const tEl = document.getElementById("ctrl-timer-val");
  tEl.textContent = formatTimer(rem);
  tEl.style.color = rem <= 10 ? "#ef4444" : "#fbbf24";
  const toggleBtn = document.getElementById("btn-timer-toggle");
  toggleBtn.textContent = pmState.timerRunning ? "⏸ 暫停倒數 (Space)" : "▶ 開始倒數 (Space)";

  // 60s Rest Timer controls
  const rRem = getLiveRestRemainingSeconds(pmState);
  const rEl = document.getElementById("ctrl-rest-val");
  if (rEl) {
    rEl.textContent = formatTimer(rRem);
    rEl.classList.toggle("active", Boolean(pmState.restActive));
  }
  const restToggleBtn = document.getElementById("btn-rest-toggle");
  if (restToggleBtn) {
    restToggleBtn.textContent = pmState.restRunning
      ? "⏸ 暫停休息"
      : (pmState.restActive && rRem > 0 ? "▶ 繼續休息" : `▶ 開始休息 ${pmState.restDuration || 60} 秒`);
  }

  // Athlete Roster List
  const roster = pmState.roster || [];
  const rosterCountEl = document.getElementById("ctrl-roster-count");
  if (rosterCountEl) rosterCountEl.textContent = roster.length;
  const rosterListEl = document.getElementById("ctrl-roster-list");
  if (rosterListEl) {
    if (roster.length === 0) {
      rosterListEl.innerHTML = `<div style="text-align:center;color:#64748b;font-size:0.74rem;padding:10px 0;">點「➕ 批次輸入」可一次貼上全部選手</div>`;
    } else {
      rosterListEl.innerHTML = roster.map((item, idx) => {
        const isAct = idx === pmState.currentRosterIndex;
        const isDone = (pmState.rankings || []).some(r => r.name === item.name && r.team === (item.team || ""));
        return `
          <div class="roster-item ${isAct ? "active" : ""}" onclick="selectRosterAthlete(${idx})">
            <div class="roster-item-left">
              <span class="roster-idx">#${idx + 1}</span>
              <div style="min-width:0;">
                <div class="roster-name">${escapeHtml(item.name)}</div>
                ${item.team ? `<div class="roster-team">${escapeHtml(item.team)}</div>` : ""}
              </div>
            </div>
            <div style="display:flex;align-items:center;flex-shrink:0;">
              ${isDone ? `<span class="roster-done-tag">✓</span>` : ""}
              <button type="button" class="btn-del-roster" title="從名單移除" onclick="deleteRosterItem(${idx}, event)">✕</button>
            </div>
          </div>
        `;
      }).join("");
    }
  }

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

  // Deduction
  document.getElementById("ctrl-deduction-val").textContent = `-${pmState.deduction.toFixed(2)}`;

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

    const accDrop = calc.dropApplied && (calc.accHighJudge === i ? "HIGH" : (calc.accLowJudge === i ? "LOW" : ""));
    const presDrop = calc.dropApplied && (calc.presHighJudge === i ? "HIGH" : (calc.presLowJudge === i ? "LOW" : ""));

    const statusText = isSub ? "已送出" : (isScoring ? "扣分中" : (j ? "已連線" : "待機"));
    const cardCls = isSub ? "submitted" : (isScoring ? "scoring" : "");

    gridHtml += `
      <div class="judge-card ${cardCls}">
        <div class="judge-card-head">
          <span class="judge-card-name">裁判 J${i}</span>
          <span class="judge-status-pill">${statusText}</span>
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
      </div>
    `;
  }
  grid.innerHTML = gridHtml;

  // Score preview
  const prevTotalEl = document.getElementById("preview-total");
  prevTotalEl.textContent = calc.submittedCount > 0 ? calc.finalScore.toFixed(2) : "0.00";
  prevTotalEl.style.color = "#fbbf24";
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

  // Show either Ranking or PK panel (Corner selection only applies to PK mode)
  const isPK = pmState.mode === "pk";
  const cornerGroup = document.getElementById("ctrl-corner-group");
  if (cornerGroup) cornerGroup.style.display = isPK ? "block" : "none";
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
    const combined = buildCombinedRankingRows();
    document.getElementById("ctrl-rank-count").textContent = combined.unscored.length > 0
      ? `${combined.scored.length}/${combined.all.length}`
      : String(combined.scored.length);
    const listEl = document.getElementById("ctrl-ranking-list");
    if (combined.all.length === 0) {
      listEl.innerHTML = `<div style="text-align:center;color:#64748b;font-size:0.78rem;padding:18px 0;">尚無登錄成績</div>`;
    } else {
      listEl.innerHTML = combined.all.map((r, idx) => r.scored ? `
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
      ` : `
        <div class="rank-item" style="opacity:0.75;cursor:pointer;" title="點擊讓此選手上場" onclick="selectRosterAthlete(${r.rosterIndex})">
          <div class="rank-left">
            <span class="rank-num" style="color:#64748b;">--</span>
            <div style="min-width:0;">
              <div class="rank-name">${escapeHtml(r.name)}</div>
              <div class="rank-meta">${escapeHtml(r.team || "個人")} · 待出賽</div>
            </div>
          </div>
          <div class="rank-right">
            <span class="rank-score" style="color:#64748b;">--</span>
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
let localSbEndTime = null;
let localSbRestEndTime = null;

function getScoreboardRemainingSeconds() {
  if (pmState.timerRunning && localSbEndTime) {
    return Math.max(0, (localSbEndTime - Date.now()) / 1000);
  }
  return getLiveRemainingSeconds(pmState);
}

function getScoreboardRestRemainingSeconds() {
  if (pmState.restRunning && localSbRestEndTime) {
    return Math.max(0, (localSbRestEndTime - Date.now()) / 1000);
  }
  return getLiveRestRemainingSeconds(pmState);
}

function initScoreboard() {
  if (sbInitialized) {
    renderScoreboardDOM();
    return;
  }
  sbInitialized = true;

  try {
    const saved = localStorage.getItem("tkd_poomsae_state");
    if (saved) {
      const parsed = JSON.parse(saved);
      if (parsed.division === "個人公認品勢組") parsed.division = "";
      if (!parsed.athleteName && !parsed.scoreRevealed && !parsed.timerRunning && parsed.showOverlay === "none") {
        parsed.showOverlay = parsed.mode === "pk" ? "pk" : "ranking";
      }
      applyScoreboardState(parsed);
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
      if (msg.sound === "restEnd") playRestEndSound();
    }
  };

  // Instant same-origin localStorage sync fallback
  window.addEventListener("storage", (e) => {
    if (e.key === "tkd_poomsae_state" && e.newValue) {
      try {
        applyScoreboardState(JSON.parse(e.newValue));
      } catch (err) {}
    }
  });

  // Fallback server polling for cross-device / external monitor sync
  setInterval(() => {
    fetch("/api/poomsae/state")
      .then(res => res.ok ? res.json() : null)
      .then(st => {
        if (st) applyScoreboardState(st);
      })
      .catch(() => {});
  }, 800);

  // Smooth local countdown timer & 60s rest timer loop (100ms)
  setInterval(() => {
    if (pmState.timerRunning) {
      const el = document.getElementById("sb-big-timer");
      if (el) {
        const rem = getScoreboardRemainingSeconds();
        el.textContent = formatTimer(rem);
        el.classList.toggle("overtime", rem <= 10);
      }
    }
    if (pmState.restRunning && pmState.restActive) {
      const rEl = document.getElementById("sb-hud-rest-time");
      const rPill = document.getElementById("sb-hud-rest");
      if (rEl && rPill) {
        const rRem = getScoreboardRestRemainingSeconds();
        rEl.textContent = formatTimer(rRem);
        rPill.classList.toggle("ending", rRem <= 10);
      }
    }
  }, 100);
}

function applyScoreboardState(incoming) {
  if (!incoming) return;
  if (incoming.timestamp && incoming.timestamp <= sbLastTimestamp) return;
  const wasRevealed = pmState.scoreRevealed;
  const wasRunning = Boolean(pmState.timerRunning);
  const wasRestRunning = Boolean(pmState.restRunning);
  if (incoming.timestamp) sbLastTimestamp = incoming.timestamp;
  pmState = Object.assign({}, pmState, incoming);

  // Clock-skew-proof local countdown target calculation (main timer)
  if (pmState.timerRunning) {
    let senderRem;
    if (pmState.timerEndTime && pmState.timestamp) {
      senderRem = Math.max(0, (pmState.timerEndTime - pmState.timestamp) / 1000);
    } else {
      senderRem = typeof pmState.timerRemaining === "number" ? pmState.timerRemaining : (pmState.timerDuration || 90);
    }
    const computedEnd = Date.now() + senderRem * 1000;
    if (!localSbEndTime || !wasRunning || Math.abs(localSbEndTime - computedEnd) >= 1500) {
      localSbEndTime = computedEnd;
    }
  } else {
    localSbEndTime = null;
  }

  // Clock-skew-proof local countdown target calculation (60s rest timer)
  if (pmState.restRunning) {
    let senderRestRem;
    if (pmState.restEndTime && pmState.timestamp) {
      senderRestRem = Math.max(0, (pmState.restEndTime - pmState.timestamp) / 1000);
    } else {
      senderRestRem = typeof pmState.restRemaining === "number" ? pmState.restRemaining : (pmState.restDuration || 60);
    }
    const computedRestEnd = Date.now() + senderRestRem * 1000;
    if (!localSbRestEndTime || !wasRestRunning || Math.abs(localSbRestEndTime - computedRestEnd) >= 1500) {
      localSbRestEndTime = computedRestEnd;
    }
  } else {
    localSbRestEndTime = null;
  }

  renderScoreboardDOM();
  if (!wasRevealed && pmState.scoreRevealed) {
    playRevealChime();
  }
}

function toEnglishPoomsaeName(name) {
  if (!name) return "";
  const m = String(name).match(/\(([^)]+)\)/);
  if (m && m[1]) return m[1].trim().toUpperCase();
  return String(name).trim().toUpperCase();
}

function renderScoreboardDOM() {
  // Header (100% English on Public Scoreboard, matching Kyorugi style)
  document.getElementById("sb-division").textContent = pmState.division || "";
  const activePmEn = toEnglishPoomsaeName(pmState.poomsaeName || "Koryo");
  document.getElementById("sb-poomsae-pill").textContent = `POOMSAE ${pmState.poomsaeIndex || 1} · ${activePmEn}`;
  document.getElementById("sb-match-num").textContent = pmState.matchId ? `MATCH ${pmState.matchId}` : "";

  // Competitor Banner (No CHONG/HONG corner in Cut-off ranking mode)
  const bar = document.getElementById("sb-athlete-bar");
  const isPK = pmState.mode === "pk";
  const isRed = pmState.corner === "red";
  bar.classList.toggle("no-corner", !isPK);
  bar.classList.toggle("corner-red", isPK && isRed);
  const cornerTag = document.getElementById("sb-corner-tag");
  if (cornerTag) {
    cornerTag.style.display = isPK ? "block" : "none";
    cornerTag.textContent = isRed ? "HONG" : "CHONG";
  }
  document.getElementById("sb-athlete-name").textContent = pmState.athleteName || "READY";
  document.getElementById("sb-athlete-team").textContent = pmState.athleteTeam || "";

  // 2-Poomsae Chips (Pure English names)
  const p1 = pmState.currentPoomsaeScores && pmState.currentPoomsaeScores[1];
  const p2 = pmState.currentPoomsaeScores && pmState.currentPoomsaeScores[2];
  const avg = computeTwoPoomsaeSummary(p1, p2);
  const hasP2 = Boolean(pmState.poomsae2Name);

  const lblP1 = document.getElementById("sb-chip-label-p1");
  const lblP2 = document.getElementById("sb-chip-label-p2");
  if (lblP1) lblP1.textContent = pmState.poomsae1Name ? `P1 · ${toEnglishPoomsaeName(pmState.poomsae1Name)}` : "POOMSAE 1";
  if (lblP2) lblP2.textContent = pmState.poomsae2Name ? `P2 · ${toEnglishPoomsaeName(pmState.poomsae2Name)}` : "POOMSAE 2";
  const boxP2 = document.getElementById("sb-chip-box-p2");
  const boxAvg = document.getElementById("sb-chip-box-avg");
  if (boxP2) boxP2.style.display = hasP2 ? "block" : "none";
  if (boxAvg) boxAvg.style.display = hasP2 ? "block" : "none";

  document.getElementById("sb-chip-p1").textContent = p1 ? p1.final.toFixed(2) : "--";
  document.getElementById("sb-chip-p2").textContent = p2 ? p2.final.toFixed(2) : "--";
  document.getElementById("sb-chip-avg").textContent = avg ? avg.finalScore.toFixed(2) : "--";

  const calc = calculatePoomsaeResult(pmState.judges, pmState.judgeCount, pmState.deduction);

  // Switch Live vs Reveal Stage
  const liveStage = document.getElementById("sb-live-stage");
  const revealStage = document.getElementById("sb-reveal-stage");

  if (pmState.scoreRevealed) {
    liveStage.style.display = "none";
    revealStage.style.display = "flex";

    document.getElementById("sb-rev-acc").textContent = calc.avgAccuracy.toFixed(2);
    document.getElementById("sb-rev-pres").textContent = calc.avgPresentation.toFixed(2);
    document.getElementById("sb-rev-total").textContent = calc.finalScore.toFixed(2);

    const dedEl = document.getElementById("sb-rev-deduct");
    if (pmState.deduction > 0) {
      dedEl.style.display = "inline-block";
      dedEl.textContent = `DEDUCTION -${pmState.deduction.toFixed(2)}`;
    } else {
      dedEl.style.display = "none";
    }

    // Render Official Judge Matrix
    const matrix = document.getElementById("sb-matrix");
    matrix.style.gridTemplateColumns = `repeat(${pmState.judgeCount}, 1fr)`;
    let mHtml = "";
    for (let i = 1; i <= pmState.judgeCount; i++) {
      const j = pmState.judges && pmState.judges[String(i)];
      const isSub = Boolean(j && j.submitted);
      const accDrop = calc.dropApplied && (calc.accHighJudge === i ? "HIGH" : (calc.accLowJudge === i ? "LOW" : ""));
      const presDrop = calc.dropApplied && (calc.presHighJudge === i ? "HIGH" : (calc.presLowJudge === i ? "LOW" : ""));

      mHtml += `
        <div class="sb-matrix-card">
          <div class="sb-matrix-judge">JUDGE ${i}</div>
          <div class="sb-matrix-row ${accDrop ? "dropped" : ""}">
            <span class="lbl">ACC</span>
            <span class="num" style="color:#38bdf8;">${isSub ? Number(j.accuracy).toFixed(1) : "--"}${accDrop ? `<span class="sb-drop-badge">${accDrop}</span>` : ""}</span>
          </div>
          <div class="sb-matrix-row ${presDrop ? "dropped" : ""}">
            <span class="lbl">PRES</span>
            <span class="num" style="color:#fbbf24;">${isSub ? Number(j.presentation).toFixed(1) : "--"}${presDrop ? `<span class="sb-drop-badge">${presDrop}</span>` : ""}</span>
          </div>
        </div>
      `;
    }
    matrix.innerHTML = mHtml;
  } else {
    liveStage.style.display = "flex";
    revealStage.style.display = "none";

    const rem = getScoreboardRemainingSeconds();
    const bigTimer = document.getElementById("sb-big-timer");
    bigTimer.textContent = formatTimer(rem);
    bigTimer.classList.toggle("overtime", rem <= 10);

    const statusEl = document.getElementById("sb-live-status");
    if (pmState.timerRunning) {
      statusEl.textContent = "PERFORMANCE IN PROGRESS";
    } else if (calc.submittedCount >= pmState.judgeCount) {
      statusEl.textContent = "ALL JUDGES SUBMITTED";
    } else {
      statusEl.textContent = "READY";
    }
  }

  // Overlays (Ranking / PK)
  const rankOv = document.getElementById("sb-overlay-ranking");
  const pkOv = document.getElementById("sb-overlay-pk");
  rankOv.classList.toggle("show", pmState.showOverlay === "ranking");
  pkOv.classList.toggle("show", pmState.showOverlay === "pk");

  if (pmState.showOverlay === "ranking") {
    document.getElementById("sb-overlay-division").textContent = pmState.division || "";
    const tbody = document.getElementById("sb-ranking-tbody");
    const combined = buildCombinedRankingRows();
    if (combined.all.length === 0) {
      tbody.innerHTML = `<tr><td colspan="6" style="text-align:center;color:#64748b;padding:4vh;">NO SCORES RECORDED</td></tr>`;
    } else {
      tbody.innerHTML = combined.all.map(r => `
        <tr class="${r.rowClass}">
          <td class="col-rank">${r.rankLabel}</td>
          <td>${escapeHtml(r.name)}</td>
          <td style="color:#cbd5e1;">${escapeHtml(r.team || "-")}</td>
          <td class="col-num">${r.p1 ? r.p1.final.toFixed(2) : "--"}</td>
          <td class="col-num">${r.p2 ? r.p2.final.toFixed(2) : "--"}</td>
          <td class="col-num col-final">${r.scored ? r.finalScore.toFixed(2) : "--"}</td>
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

    document.getElementById("sb-pk-blue-name").textContent = b.name || "CHONG";
    document.getElementById("sb-pk-blue-team").textContent = b.team || "";
    document.getElementById("sb-pk-blue-score").textContent = bSum ? bSum.finalScore.toFixed(2) : "--";
    document.getElementById("sb-pk-blue-details").innerHTML = `
      <span>P1: ${b.p1 ? b.p1.final.toFixed(2) : "--"}</span>
      <span>P2: ${b.p2 ? b.p2.final.toFixed(2) : "--"}</span>
    `;

    document.getElementById("sb-pk-red-name").textContent = r.name || "HONG";
    document.getElementById("sb-pk-red-team").textContent = r.team || "";
    document.getElementById("sb-pk-red-score").textContent = rSum ? rSum.finalScore.toFixed(2) : "--";
    document.getElementById("sb-pk-red-details").innerHTML = `
      <span>P1: ${r.p1 ? r.p1.final.toFixed(2) : "--"}</span>
      <span>P2: ${r.p2 ? r.p2.final.toFixed(2) : "--"}</span>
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
          ? "WINNER: CHONG (TIE-BREAKER)"
          : `WINNER: ${b.name || "CHONG"}`;
      } else if (cmp > 0) {
        rCard.classList.add("winner");
        reasonEl.textContent = Math.abs(bSum.finalScore - rSum.finalScore) <= 0.0005
          ? "WINNER: HONG (TIE-BREAKER)"
          : `WINNER: ${r.name || "HONG"}`;
      } else {
        reasonEl.textContent = "DRAW";
      }
    }
  }

  // Permanent Top-Most HUD Layer (z-index: 9999)
  // Hidden during Score Reveal stage so Judge 1..N scores are never blocked
  const isRevealActive = Boolean(pmState.scoreRevealed && pmState.showOverlay === "none");

  const hudRest = document.getElementById("sb-hud-rest");
  const hudRestTime = document.getElementById("sb-hud-rest-time");
  if (hudRest && hudRestTime) {
    if (pmState.restActive && !isRevealActive) {
      const rRem = getScoreboardRestRemainingSeconds();
      hudRest.style.display = "inline-flex";
      hudRestTime.textContent = formatTimer(rRem);
      hudRest.classList.toggle("ending", rRem <= 10);
    } else {
      hudRest.style.display = "none";
    }
  }

  const hudNext = document.getElementById("sb-hud-next");
  const hudP1Name = document.getElementById("sb-hud-p1-name");
  const hudArrows = document.getElementById("sb-hud-arrows");
  const hudNextName = document.getElementById("sb-hud-next-name");
  if (hudNext && hudNextName) {
    // Hidden during active performance countdown and Score Reveal stage
    const showP1ToP2 = !isRevealActive && !pmState.timerRunning && Boolean(pmState.poomsae1Name) && Boolean(pmState.poomsae2Name);
    if (showP1ToP2) {
      const p1AlreadyScored = Boolean(pmState.currentPoomsaeScores && pmState.currentPoomsaeScores[1] && !pmState.currentPoomsaeScores[2]);
      const isNextP2 = Boolean(
        pmState.restActive ||
        pmState.poomsaeIndex === 2 ||
        (pmState.showOverlay === "none" && p1AlreadyScored)
      );

      hudNext.style.display = "inline-flex";
      if (hudP1Name) {
        hudP1Name.textContent = toEnglishPoomsaeName(pmState.poomsae1Name);
        if (isNextP2) {
          hudP1Name.style.display = "none";
          hudP1Name.classList.remove("sb-hud-blink-red", "sb-hud-active-red");
        } else {
          hudP1Name.style.display = "inline";
          hudP1Name.classList.add("sb-hud-blink-red");
          hudP1Name.classList.remove("sb-hud-active-red");
        }
      }
      if (hudArrows) {
        hudArrows.classList.toggle("sb-hud-blink-red", isNextP2);
        hudArrows.classList.remove("sb-hud-active-red");
      }
      hudNextName.textContent = toEnglishPoomsaeName(pmState.poomsae2Name);
    } else {
      hudNext.style.display = "none";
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
