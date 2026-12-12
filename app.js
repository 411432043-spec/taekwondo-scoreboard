// ==========================================================================
// Taekwondo Scoring App - Core Logic & Routing
// ==========================================================================

// Global Configuration & State
let state = {
  matchId: "",
  matchClass: "",
  
  blueName: "",
  blueTeam: "",
  blueScore: 0,
  blueGamjeom: 0,
  blueHits: 0,
  blueTurning: 0,
  blueHead: 0,
  blueSupLead: 0,
  blueWins: 0,
  
  redName: "",
  redTeam: "",
  redScore: 0,
  redGamjeom: 0,
  redHits: 0,
  redTurning: 0,
  redHead: 0,
  redSupLead: 0,
  redWins: 0,

  scoringMode: "bestOf3", // "bestOf3" or "totalScore"
  maxGamjeoms: 5, // Round ends when reaching this limit
  roundCount: 3,
  currentRound: 1,
  roundDuration: 60, // seconds
  restDuration: 30, // seconds
  currentTime: 60, // seconds
  isRest: false,
  matchOver: false,
  timerRunning: false,
  timerEndTime: null,
  tenSecWarned: false,
  restFiveSecWarned: false,
  blueJudgeHistory: [],
  redJudgeHistory: [],
  timestamp: 0,
  
  roundScores: [
    { blue: null, red: null, winner: null, code: null },
    { blue: null, red: null, winner: null, code: null },
    { blue: null, red: null, winner: null, code: null }
  ],
  
  // Early termination rules (WT: PTG, PUN, RSC, WDR, DSQ)
  ptgGap: 12, // 12-point difference in a round triggers Point Gap win
  autoPtg: true, // auto-detect 12-point lead
  autoPun: true, // auto-detect max gam-jeom punitive declaration
  earlyTerminationNotice: null, // active announcement card
  matchWinner: null,
  matchResultCode: null,
  
  consensusWindow: 1.0, // seconds
  minConsensusJudges: 1, // default to 1 for instant single-tester feedback (can be switched to 2 in control panel)
  pointsPerHit: 2, // points awarded for body kick consensus
  pointLockoutTime: 1.5, // seconds lockout after scoring
  
  // Wireless keypad key mappings
  keys: {
    j1Blue: "1",
    j1Red: "2",
    j2Blue: "3",
    j2Red: "4",
    j3Blue: "5",
    j3Red: "6"
  },

  // Equipment Pre-Match Device Test Mode
  autoDeviceTest: true,
  deviceTest: {
    active: false,
    round: 1,
    currentJudge: 1, // 1 (J1), 2 (J2), 3 (J3), 4 (All Ready)
    results: {
      1: { blue: { 1: false, 2: false, 3: false, 4: false, 6: false }, red: { 1: false, 2: false, 3: false, 4: false, 6: false }, completed: false },
      2: { blue: { 1: false, 2: false, 3: false, 4: false, 6: false }, red: { 1: false, 2: false, 3: false, 4: false, 6: false }, completed: false },
      3: { blue: { 1: false, 2: false, 3: false, 4: false, 6: false }, red: { 1: false, 2: false, 3: false, 4: false, 6: false }, completed: false }
    }
  },

  // Incident / Knockdown Timer
  incidentTimer: {
    active: false,
    running: false,
    currentTime: 0.0,
    duration: 10.0,
    startTime: null,
    endTime: null,
    title: "KNOCKDOWN",
    countUp: true,
    warned8s: false,
    warned10s: false
  }
};

// Referee Keypress Tracker (Operator Side)
const VALID_POINT_VALUES = [1, 2, 3, 4, 6];

let judgePresses = {
  blue: {
    1: { 1: 0, 2: 0, 3: 0 },
    2: { 1: 0, 2: 0, 3: 0 },
    3: { 1: 0, 2: 0, 3: 0 },
    4: { 1: 0, 2: 0, 3: 0 },
    6: { 1: 0, 2: 0, 3: 0 }
  },
  red: {
    1: { 1: 0, 2: 0, 3: 0 },
    2: { 1: 0, 2: 0, 3: 0 },
    3: { 1: 0, 2: 0, 3: 0 },
    4: { 1: 0, 2: 0, 3: 0 },
    6: { 1: 0, 2: 0, 3: 0 }
  }
};

let consumedPresses = {
  blue: {
    1: { 1: false, 2: false, 3: false },
    2: { 1: false, 2: false, 3: false },
    3: { 1: false, 2: false, 3: false },
    4: { 1: false, 2: false, 3: false },
    6: { 1: false, 2: false, 3: false }
  },
  red: {
    1: { 1: false, 2: false, 3: false },
    2: { 1: false, 2: false, 3: false },
    3: { 1: false, 2: false, 3: false },
    4: { 1: false, 2: false, 3: false },
    6: { 1: false, 2: false, 3: false }
  }
};

let lastScoreTime = {
  blue: 0,
  red: 0
};

let roundEndedByPenalty = null;

// Broadcast Channel for Inter-window Communication
const channel = new BroadcastChannel("tkd_scoreboard_channel");

// Initialize Web Audio API (Lazy loaded on first interaction)
let audioCtx = null;
function initAudio() {
  if (!audioCtx) {
    audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  }
  if (audioCtx.state === 'suspended') {
    audioCtx.resume();
  }
}

// Synthesized Sound Generator
function playTone(freq, type, duration, delay = 0) {
  initAudio();
  if (!audioCtx) return;
  
  setTimeout(() => {
    try {
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      
      osc.type = type;
      osc.frequency.setValueAtTime(freq, audioCtx.currentTime);
      
      gain.gain.setValueAtTime(0.15, audioCtx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + duration);
      
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      
      osc.start();
      osc.stop(audioCtx.currentTime + duration);
    } catch (e) {
      console.warn("Audio playback failed:", e);
    }
  }, delay);
}

// Point Hit Sound: Realistic, punchy Taekwondo scoring "PA!" (啪！) impact sound
// Completely distinct from referee whistle (2.9kHz trill) and round buzzer (140Hz sawtooth)
let lastPointSoundTime = 0;
let pointNoiseBuffer = null;

function getPointNoiseBuffer(ctx) {
  if (!pointNoiseBuffer || pointNoiseBuffer.sampleRate !== ctx.sampleRate) {
    const bufferSize = Math.floor(ctx.sampleRate * 0.08); // 80ms buffer
    pointNoiseBuffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const data = pointNoiseBuffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      // Exponentially decayed white noise burst for snappy leather slap attack
      data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (ctx.sampleRate * 0.015));
    }
  }
  return pointNoiseBuffer;
}

function playSinglePaSound(ctx, startTime, intensity = 1.0) {
  const master = ctx.createGain();
  master.gain.setValueAtTime(0.85 * intensity, startTime);
  master.gain.linearRampToValueAtTime(0.001, startTime + 0.12);
  master.connect(ctx.destination);

  // Layer 1: Slap / Leather Strike Noise (啪的破空拍擊)
  try {
    const noiseSource = ctx.createBufferSource();
    noiseSource.buffer = getPointNoiseBuffer(ctx);

    const noiseFilter = ctx.createBiquadFilter();
    noiseFilter.type = 'bandpass';
    noiseFilter.frequency.setValueAtTime(2400, startTime);
    noiseFilter.Q.setValueAtTime(2.2, startTime);

    const noiseGain = ctx.createGain();
    noiseGain.gain.setValueAtTime(0.85 * intensity, startTime);
    noiseGain.gain.exponentialRampToValueAtTime(0.001, startTime + 0.055);

    noiseSource.connect(noiseFilter);
    noiseFilter.connect(noiseGain);
    noiseGain.connect(master);
    noiseSource.start(startTime);
  } catch (e) {}

  // Layer 2: Percussive Body Punch (460Hz -> 80Hz 衝擊力量下潛)
  try {
    const bodyOsc = ctx.createOscillator();
    const bodyGain = ctx.createGain();
    bodyOsc.type = 'triangle';
    bodyOsc.frequency.setValueAtTime(460, startTime);
    bodyOsc.frequency.exponentialRampToValueAtTime(80, startTime + 0.07);

    bodyGain.gain.setValueAtTime(0.8 * intensity, startTime);
    bodyGain.gain.exponentialRampToValueAtTime(0.001, startTime + 0.085);

    bodyOsc.connect(bodyGain);
    bodyGain.connect(master);
    bodyOsc.start(startTime);
    bodyOsc.stop(startTime + 0.09);
  } catch (e) {}

  // Layer 3: Crisp Electronic Score Transient (清脆亮分泛音 1250Hz -> 380Hz)
  try {
    const snapOsc = ctx.createOscillator();
    const snapGain = ctx.createGain();
    snapOsc.type = 'sine';
    snapOsc.frequency.setValueAtTime(1250, startTime);
    snapOsc.frequency.exponentialRampToValueAtTime(380, startTime + 0.035);

    snapGain.gain.setValueAtTime(0.45 * intensity, startTime);
    snapGain.gain.exponentialRampToValueAtTime(0.001, startTime + 0.04);

    snapOsc.connect(snapGain);
    snapGain.connect(master);
    snapOsc.start(startTime);
    snapOsc.stop(startTime + 0.045);
  } catch (e) {}
}

function playPointSound(points = 2) {
  initAudio();
  if (!audioCtx) return;

  const nowMs = Date.now();
  if (nowMs - lastPointSoundTime < 200) return; // Debounce rapid multi-triggers
  lastPointSoundTime = nowMs;

  try {
    const now = audioCtx.currentTime;
    if (points >= 3) {
      // 3~6 points (上端頭部 / 轉身技術): 雙重「啪-啪」乾脆爆發連擊
      playSinglePaSound(audioCtx, now, 0.9);
      playSinglePaSound(audioCtx, now + 0.065, 1.05);
    } else {
      // 1~2 points (拳擊 / 軀幹中端): 清脆響亮的俐落「啪！」
      playSinglePaSound(audioCtx, now, 1.0);
    }
  } catch (e) {
    console.warn("Point sound playback failed:", e);
  }
}

// Gam-jeom warning: two short square waves
function playGamjeomSound() {
  playTone(380, 'square', 0.1, 0);
  playTone(380, 'square', 0.1, 150);
}

// Equipment test completion fanfare
function playCompletionChime() {
  playTone(523.25, 'sine', 0.12, 0);   // C5
  playTone(659.25, 'sine', 0.12, 100); // E5
  playTone(783.99, 'sine', 0.14, 200); // G5
  playTone(1046.50, 'sine', 0.25, 300);// C6
}

// End of round: loud electronic buzzer
function playBuzzerSound() {
  initAudio();
  if (!audioCtx) return;
  
  try {
    const duration = 1.6;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    const filter = audioCtx.createBiquadFilter();
    
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(140, audioCtx.currentTime);
    
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(700, audioCtx.currentTime);
    
    gain.gain.setValueAtTime(0.25, audioCtx.currentTime);
    gain.gain.setValueAtTime(0.25, audioCtx.currentTime + duration - 0.3);
    gain.gain.linearRampToValueAtTime(0.001, audioCtx.currentTime + duration);
    
    osc.connect(filter);
    filter.connect(gain);
    gain.connect(audioCtx.destination);
    
    osc.start();
    osc.stop(audioCtx.currentTime + duration);
  } catch (e) {
    console.warn("Buzzer playback failed:", e);
  }
}

// 10-second warning whistle: realistic dual-tone sports whistle with pea flutter
function playWhistleSound() {
  initAudio();
  if (!audioCtx) return;
  
  try {
    const now = audioCtx.currentTime;
    const duration = 0.55; // 550ms crisp referee whistle blast
    
    // Master gain with quick envelope
    const masterGain = audioCtx.createGain();
    masterGain.gain.setValueAtTime(0.001, now);
    masterGain.gain.linearRampToValueAtTime(0.35, now + 0.04);
    masterGain.gain.setValueAtTime(0.35, now + duration - 0.08);
    masterGain.gain.exponentialRampToValueAtTime(0.001, now + duration);
    
    // Bandpass filter centered around 2900Hz to shape resonant chamber acoustics
    const filter = audioCtx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(2900, now);
    filter.Q.setValueAtTime(3.0, now);
    
    // Dual high-frequency oscillators (generates ~300Hz acoustic beat frequency)
    const osc1 = audioCtx.createOscillator();
    const osc2 = audioCtx.createOscillator();
    osc1.type = 'sine';
    osc2.type = 'sine';
    
    // Attack pitch rise
    osc1.frequency.setValueAtTime(2650, now);
    osc1.frequency.exponentialRampToValueAtTime(2850, now + 0.06);
    
    osc2.frequency.setValueAtTime(2950, now);
    osc2.frequency.exponentialRampToValueAtTime(3180, now + 0.06);
    
    // LFO to simulate pea vibration flutter inside whistle chamber (26Hz)
    const lfo = audioCtx.createOscillator();
    const lfoGain = audioCtx.createGain();
    lfo.frequency.setValueAtTime(26, now);
    lfoGain.gain.setValueAtTime(45, now);
    
    lfo.connect(lfoGain);
    lfoGain.connect(osc1.frequency);
    lfoGain.connect(osc2.frequency);
    
    osc1.connect(filter);
    osc2.connect(filter);
    filter.connect(masterGain);
    masterGain.connect(audioCtx.destination);
    
    lfo.start(now);
    osc1.start(now);
    osc2.start(now);
    
    lfo.stop(now + duration);
    osc1.stop(now + duration);
    osc2.stop(now + duration);
  } catch (e) {
    console.warn("Whistle playback failed:", e);
  }
}

// ==========================================================================
// Offline SVG Flags Database (Clean, scalable vectors)
// ==========================================================================
const flagsDB = {
  CHN: `<svg viewBox="0 0 30 20" width="100%" height="100%"><rect width="30" height="20" fill="#de2910"/><path d="M5 5l-.5 1.5H3l1.2.9-.5 1.5 1.3-.9 1.3.9-.5-1.5L8 6.5H6.5z" fill="#ffde00"/><path d="M10 2l-.1.5H9.4l.4.3-.2.5.4-.3.4.3-.2-.5.4-.3h-.5zM12 4.5l-.1.5h-.5l.4.3-.2.5.4-.3.4.3-.2-.5.4-.3H12zM12 7.5l-.1.5h-.5l.4.3-.2.5.4-.3.4.3-.2-.5.4-.3H12zM10 10l-.1.5H9.4l.4.3-.2.5.4-.3.4.3-.2-.5.4-.3h-.5z" fill="#ffde00" transform="rotate(-15,10,2) rotate(15,12,4.5) rotate(45,12,7.5) rotate(60,10,10)"/></svg>`,
  AND: `<svg viewBox="0 0 12 8" width="100%" height="100%"><rect width="4" height="8" fill="#0018a8"/><rect x="4" width="4" height="8" fill="#fedf00"/><rect x="8" width="4" height="8" fill="#d50032"/><circle cx="6" cy="4" r="1" fill="#c60c30"/></svg>`,
  KOR: `<svg viewBox="0 0 36 24" width="100%" height="100%"><rect width="36" height="24" fill="#ffffff"/><circle cx="18" cy="12" r="6" fill="#cd2e3a"/><path d="M18 18a3 3 0 0 1 0-6 3 3 0 0 0 0-6 6 6 0 0 0 0 12z" fill="#0047a0"/><g stroke="#000" stroke-width="1.5"><path d="M8.3 7.2l3.4 5.1M9.3 6.5l3.4 5.1M10.3 5.8l3.4 5.1" transform="rotate(-33.7,18,12)"/><path d="M22.3 11.7l3.4-5.1M23.3 11l3.4-5.1M24.3 12.4l3.4-5.1" transform="rotate(33.7,18,12)"/><path d="M8.3 11.7l3.4-5.1M10.3 12.4l3.4-5.1M9.3 11l3.4-5.1" transform="rotate(-33.7,18,12)"/><path d="M22.3 7.2l3.4 5.1M24.3 5.8l3.4 5.1M23.3 6.5l3.4 5.1" transform="rotate(33.7,18,12)"/></g></svg>`,
  TPE: `<svg viewBox="0 0 30 20" width="100%" height="100%"><rect width="30" height="20" fill="#fe0000"/><rect width="15" height="10" fill="#000095"/><circle cx="7.5" cy="5" r="2" fill="#ffffff"/><path d="M7.5 1.5L7.5 8.5M4 5L11 5M5 2.5L10 7.5M5 7.5L10 2.5" stroke="#ffffff" stroke-width="0.8"/></svg>`,
  USA: `<svg viewBox="0 0 74 39" width="100%" height="100%"><rect width="74" height="39" fill="#bb133e"/><path d="M0 3h74M0 9h74M0 15h74M0 21h74M0 27h74M0 33h74" stroke="#ffffff" stroke-width="3"/><rect width="29.6" height="21" fill="#002147"/><circle cx="14.8" cy="10.5" r="7" fill="white" opacity="0.3"/></svg>`,
  JPN: `<svg viewBox="0 0 30 20" width="100%" height="100%"><rect width="30" height="20" fill="#ffffff"/><circle cx="15" cy="10" r="6" fill="#bc002d"/></svg>`,
  GBR: `<svg viewBox="0 0 60 30" width="100%" height="100%"><rect width="60" height="30" fill="#012169"/><path d="M0 0l60 30M60 0L0 30" stroke="#ffffff" stroke-width="6"/><path d="M0 0l60 30M60 0L0 30" stroke="#c8102e" stroke-width="4"/><path d="M30 0v30M0 15h60" stroke="#ffffff" stroke-width="10"/><path d="M30 0v30M0 15h60" stroke="#c8102e" stroke-width="6"/></svg>`,
  FRA: `<svg viewBox="0 0 9 6" width="100%" height="100%"><rect width="3" height="6" fill="#00209f"/><rect x="3" width="3" height="6" fill="#ffffff"/><rect x="6" width="3" height="6" fill="#e4002b"/></svg>`,
  GER: `<svg viewBox="0 0 5 3" width="100%" height="100%"><rect width="5" height="1" fill="#000000"/><rect y="1" width="5" height="1" fill="#dd0000"/><rect y="2" width="5" height="1" fill="#ffce00"/></svg>`,
  AUS: `<svg viewBox="0 0 60 30" width="100%" height="100%"><rect width="60" height="30" fill="#012169"/><circle cx="45" cy="22" r="3" fill="white"/><circle cx="45" cy="7" r="4" fill="white"/></svg>`
};

function getFlagMarkup(countryCode) {
  const code = (countryCode || "").toUpperCase().trim();
  if (flagsDB[code]) {
    return flagsDB[code];
  }
  // Generic fall back - styling text badge
  return `<div class="sb-flag-placeholder">${code || "🏳️"}</div>`;
}

// ==========================================================================
// Routing Engine
// ==========================================================================
function route() {
  const hash = window.location.hash || "#launcher";
  
  // Hide all screens
  document.getElementById("view-launcher").style.display = "none";
  document.getElementById("view-control").style.display = "none";
  document.getElementById("view-scoreboard").style.display = "none";
  document.getElementById("view-split").style.display = "none";
  
  if (hash === "#launcher") {
    document.getElementById("view-launcher").style.display = "flex";
    initLauncher();
  } else if (hash === "#control") {
    document.getElementById("view-control").style.display = "grid";
    initControl();
  } else if (hash === "#scoreboard") {
    document.getElementById("view-scoreboard").style.display = "flex";
    initScoreboard();
  } else if (hash === "#split") {
    document.getElementById("view-split").style.display = "grid";
    initSplit();
  }
}

// ==========================================================================
// Launcher Screen Logic
// ==========================================================================
function initLauncher() {
  // Simple listener setup
  document.getElementById("btn-launch-dual").onclick = (e) => {
    e.preventDefault();
    initAudio();
    // Open scoreboard in popup window
    const popup = window.open(window.location.pathname + "?v=20261212a#scoreboard", "ScoreboardDisplay", "width=1200,height=800");
    if (!popup) {
      alert("Popup blocked! Please allow popups to open the dual window scoreboard, or use Split Screen Mode.");
    }
    // Redirect current page to control panel
    window.location.hash = "#control";
  };
}

// ==========================================================================
// Split Screen Logic
// ==========================================================================
function initSplit() {
  const pane1 = document.getElementById("split-control-pane");
  const pane2 = document.getElementById("split-scoreboard-pane");
  
  pane1.src = window.location.pathname + "?v=20261212a#control";
  pane2.src = window.location.pathname + "?v=20261212a#scoreboard";
}

// ==========================================================================
// Scoreboard Display Screen Logic
// ==========================================================================
let lastAppliedTimestamp = 0;
let scoreboardTimerLoop = null;
let localTimerEndTime = null;

function initScoreboard() {
  console.log("Scoreboard view initialized");
  
  // Sync initial state from localStorage if available
  const stored = localStorage.getItem("tkd_state");
  if (stored) {
    try {
      const parsed = JSON.parse(stored);
      if (parsed.blueName === "Jim") parsed.blueName = "";
      if (parsed.redName === "Jack") parsed.redName = "";
      if (parsed.blueTeam === "Washington") parsed.blueTeam = "";
      if (parsed.redTeam === "New York") parsed.redTeam = "";
      if (parsed.matchId === "A1005") parsed.matchId = "";
      if (parsed.matchClass === "1/2+ChildMale-25KG") parsed.matchClass = "";
      updateScoreboardState(parsed);
    } catch(e) {}
  }

  // Handle incoming broadcasts
  channel.onmessage = (event) => {
    const msg = event.data;
    if (msg.type === "STATE_UPDATE") {
      updateScoreboardState(msg.state);
      renderDeviceTestDOM();
      renderIncidentTimerDOM();
    } else if (msg.type === "JUDGE_HIT_INDICATOR") {
      flashJudgeIndicator(msg.judgeIndex, msg.color);
      if (msg.blueHistory) state.blueJudgeHistory = msg.blueHistory;
      if (msg.redHistory) state.redJudgeHistory = msg.redHistory;
      renderJudgeHistoryDOM("blue");
      renderJudgeHistoryDOM("red");
    } else if (msg.type === "DEVICE_TEST_HIT") {
      if (msg.deviceTest) state.deviceTest = msg.deviceTest;
      flashDeviceTestButton(msg.judgeIndex, msg.color, msg.points);
      initAudio();
      const freq = msg.color === 'blue' ? 659.25 : 784;
      playTone(freq, 'sine', 0.12, 0);
      renderDeviceTestDOM();
    } else if (msg.type === "PLAY_SOUND") {
      if (msg.sound === "point") playPointSound(msg.extra || 2);
      if (msg.sound === "gamjeom") playGamjeomSound();
      if (msg.sound === "buzzer") playBuzzerSound();
      if (msg.sound === "whistle") playWhistleSound();
      if (msg.sound === "completion") playCompletionChime();
    }
  };

  // Start polling server state for cross-device/cross-window robustness (heartbeat)
  setInterval(() => {
    fetch("/api/state")
      .then(res => {
        if (!res.ok) throw new Error();
        return res.json();
      })
      .then(serverState => {
        if (serverState) {
          updateScoreboardState(serverState);
          renderDeviceTestDOM();
          renderIncidentTimerDOM();
        }
      })
      .catch(e => {});
  }, 1000);

  // Scoreboard key listener (allows forwarding keyboard hits if focused)
  if (!window._scoreboardKeydownAttached) {
    window._scoreboardKeydownAttached = true;
    window.addEventListener("keydown", handleScoreboardKeyboardInput);
  }

  // Initial render for judge history placeholders, device test, and incident timer
  renderJudgeHistoryDOM("blue");
  renderJudgeHistoryDOM("red");
  renderDeviceTestDOM();
  renderIncidentTimerDOM();
}

function startScoreboardTimerLoop() {
  if (scoreboardTimerLoop) return;
  scoreboardTimerLoop = setInterval(() => {
    const matchActive = Boolean(state.timerRunning && localTimerEndTime);
    const incidentActive = Boolean(state.incidentTimer && state.incidentTimer.running && (state.incidentTimer.startTime || state.incidentTimer.endTime));
    
    if (!matchActive && !incidentActive) {
      clearInterval(scoreboardTimerLoop);
      scoreboardTimerLoop = null;
      return;
    }
    
    if (matchActive) {
      const remaining = Math.max(0, (localTimerEndTime - Date.now()) / 1000);
      updateTimerDisplay(remaining);
    }
    
    if (incidentActive) {
      const isPure = Boolean(state.incidentTimer.pureDisplay || (state.incidentTimer.title && (state.incidentTimer.title.includes("VIDEO REVIEW") || state.incidentTimer.title.includes("REFEREE CONSULT"))));
      if (isPure) {
        // Pure display mode (Video Review, Referee Consult): No timing updates
        const timeEl = document.getElementById("sb-incident-time");
        if (timeEl) {
          timeEl.style.display = "none";
          timeEl.textContent = "";
        }
      } else if (state.incidentTimer.countUp && state.incidentTimer.startTime) {
        const elapsed = Math.min(10.0, (Date.now() - state.incidentTimer.startTime) / 1000);
        const timeEl = document.getElementById("sb-incident-time");
        if (timeEl) {
          timeEl.textContent = formatIncidentTime(elapsed, true);
          timeEl.classList.toggle("at-8s", elapsed >= 8.0 && elapsed < 10.0);
          timeEl.classList.toggle("at-10s", elapsed >= 10.0);
          timeEl.classList.remove("warning-10s");
        }
        const cd = document.getElementById("ctrl-incident-countdown-display");
        if (cd) cd.textContent = formatIncidentTime(elapsed, true);
      } else if (state.incidentTimer.endTime) {
        const rem = Math.max(0, (state.incidentTimer.endTime - Date.now()) / 1000);
        const timeEl = document.getElementById("sb-incident-time");
        if (timeEl) {
          timeEl.textContent = formatIncidentTime(rem, false);
          timeEl.classList.toggle("warning-10s", rem <= 10 && rem > 0);
          timeEl.classList.remove("at-8s", "at-10s");
        }
        const cd = document.getElementById("ctrl-incident-countdown-display");
        if (cd) cd.textContent = formatIncidentTime(rem, false);
      }
    }
  }, 30); // ~33fps for continuous, smooth tenth-of-a-second countdown
}

function updateScoreboardState(newState) {
  if (!newState) return;
  
  // Prevent older out-of-order state (from delayed network/fetch responses) from overwriting newer state
  if (newState.timestamp && newState.timestamp < lastAppliedTimestamp) {
    return;
  }
  if (newState.timestamp) {
    lastAppliedTimestamp = newState.timestamp;
  }

  const oldScore = { blue: state.blueScore || 0, red: state.redScore || 0 };
  const oldGamjeom = { blue: state.blueGamjeom || 0, red: state.redGamjeom || 0 };
  const wasTimerRunning = Boolean(state.timerRunning);
  state = newState;

  const incidentRunning = Boolean(state.incidentTimer && state.incidentTimer.running && (state.incidentTimer.startTime || state.incidentTimer.endTime));

  // Synchronize local countdown end time stably without latency jitter
  if (state.timerRunning && state.timerEndTime) {
    if (!localTimerEndTime || !wasTimerRunning || Math.abs(localTimerEndTime - state.timerEndTime) >= 3000) {
      localTimerEndTime = state.timerEndTime;
    }
  } else {
    localTimerEndTime = null;
  }

  if ((state.timerRunning && state.timerEndTime) || incidentRunning) {
    startScoreboardTimerLoop();
  } else {
    if (scoreboardTimerLoop) {
      clearInterval(scoreboardTimerLoop);
      scoreboardTimerLoop = null;
    }
  }

  renderScoreboardDOM();
  renderDeviceTestDOM();
  renderIncidentTimerDOM();
  
  // Pulse animation on score increment and play crisp "PA!" impact sound
  const isBlueGamjeom = (state.redGamjeom || 0) > oldGamjeom.red;
  const isRedGamjeom = (state.blueGamjeom || 0) > oldGamjeom.blue;

  if (state.blueScore > oldScore.blue) {
    pulseScore("blue");
    if (!isBlueGamjeom) {
      playPointSound(state.blueScore - oldScore.blue);
    }
  }
  if (state.redScore > oldScore.red) {
    pulseScore("red");
    if (!isRedGamjeom) {
      playPointSound(state.redScore - oldScore.red);
    }
  }
}

function handleScoreboardKeyboardInput(e) {
  if (e.repeat) return;
  // Simply forward the key to the control channel
  // If scoreboard is full screen on second display, keypresses will still score!
  channel.postMessage({ type: "KEY_PRESS", key: e.key });
}

function renderScoreboardDOM() {
  // Toggle rest-mode and match-over class on public scoreboard wrapper
  const sbWrapper = document.getElementById("view-scoreboard");
  const isMatchOver = Boolean(
    state.matchOver || 
    (state.scoringMode === "bestOf3" && (state.blueWins >= 2 || state.redWins >= 2)) ||
    (state.scoringMode === "totalScore" && state.currentRound >= 3 && state.isRest)
  );

  if (sbWrapper) {
    sbWrapper.classList.toggle("rest-mode", Boolean(state.isRest || isMatchOver));
    sbWrapper.classList.toggle("match-over", isMatchOver);
  }

  // Update Match Details
  const matchIdElem = document.getElementById("sb-match-id");
  if (matchIdElem) matchIdElem.textContent = state.matchId || "";
  const matchLabelElem = document.querySelector(".sb-match-label");
  if (matchLabelElem) matchLabelElem.style.display = state.matchId ? "block" : "none";
  const matchClassElem = document.getElementById("sb-match-class");
  if (matchClassElem) matchClassElem.textContent = state.matchClass || "";
  const roundNumElem = document.getElementById("sb-round-num");
  if (roundNumElem) roundNumElem.textContent = state.currentRound;
  const roundLabelElem = document.getElementById("sb-round-label");
  if (roundLabelElem) {
    roundLabelElem.textContent = "ROUND"; // Always display ROUND (not REST)
  }

  // Blue Side Info
  const blueNameElem = document.getElementById("sb-blue-name");
  if (blueNameElem) blueNameElem.textContent = state.blueName || "";
  const blueTeamElem = document.getElementById("sb-blue-team");
  if (blueTeamElem) blueTeamElem.textContent = state.blueTeam || "";
  
  // During rest / match-over: giant score switches to 大分 (state.blueWins)
  const blueScoreElem = document.getElementById("sb-blue-score");
  if (blueScoreElem) {
    blueScoreElem.textContent = (state.isRest || isMatchOver) ? state.blueWins : state.blueScore;
  }

  const blueGamjeomElem = document.getElementById("sb-blue-gamjeom");
  if (blueGamjeomElem) blueGamjeomElem.textContent = state.blueGamjeom;
  const blueHitsElem = document.getElementById("sb-blue-hits");
  if (blueHitsElem) blueHitsElem.textContent = state.blueHits;
  const blueSupLeadElem = document.getElementById("sb-blue-suplead");
  if (blueSupLeadElem) blueSupLeadElem.textContent = state.blueSupLead !== undefined ? state.blueSupLead : 0;
  
  // Red Side Info
  const redNameElem = document.getElementById("sb-red-name");
  if (redNameElem) redNameElem.textContent = state.redName || "";
  const redTeamElem = document.getElementById("sb-red-team");
  if (redTeamElem) redTeamElem.textContent = state.redTeam || "";
  
  // During rest / match-over: giant score switches to 大分 (state.redWins)
  const redScoreElem = document.getElementById("sb-red-score");
  if (redScoreElem) {
    redScoreElem.textContent = (state.isRest || isMatchOver) ? state.redWins : state.redScore;
  }

  const redGamjeomElem = document.getElementById("sb-red-gamjeom");
  if (redGamjeomElem) redGamjeomElem.textContent = state.redGamjeom;
  const redHitsElem = document.getElementById("sb-red-hits");
  if (redHitsElem) redHitsElem.textContent = state.redHits;
  const redSupLeadElem = document.getElementById("sb-red-suplead");
  if (redSupLeadElem) redSupLeadElem.textContent = state.redSupLead !== undefined ? state.redSupLead : 0;

  // Round Win Dots
  updateWinDots("sb-blue-win-dots", state.blueWins);
  updateWinDots("sb-red-win-dots", state.redWins);

  // Render Sub-round scores (R1, R2, R3)
  renderRoundHistoryDOM();

  // Render Judge Scoring History Panels (beside scores)
  renderJudgeHistoryDOM("blue");
  renderJudgeHistoryDOM("red");

  // Central Timer:
  // When timer is running, scoreboardTimerLoop has exclusive control over the smooth 33fps display.
  // We strictly avoid overwriting sb-timer-display on score updates to prevent countdown jitter!
  if (!state.timerRunning || (state.earlyTerminationNotice && state.earlyTerminationNotice.code)) {
    updateTimerDisplay(state.currentTime);
  }
  renderIncidentTimerDOM();
}

function formatRoundStatHTML(scoreVal, code) {
  if (scoreVal === null || scoreVal === undefined) {
    return `<span class="round-score-num">--</span>`;
  }
  if (code) {
    return `<span class="round-score-num">${scoreVal}</span><span class="round-score-code">(${code})</span>`;
  }
  return `<span class="round-score-num">${scoreVal}</span>`;
}

function renderRoundHistoryDOM() {
  const roundScores = state.roundScores || [];
  
  for (let r = 1; r <= 3; r++) {
    const entry = roundScores[r - 1];
    const hasPlayed = Boolean(entry && entry.blue !== null && entry.red !== null);
    const codeTag = (hasPlayed && entry.code) ? ` [${entry.code}]` : "";
    
    // Blue Side (Standard stat-box: score or --, centered number and code)
    const blueScore = document.getElementById(`sb-blue-r${r}-score`);
    if (blueScore) {
      if (hasPlayed) {
        const code = (entry.code && entry.winner === "blue") ? entry.code : "";
        blueScore.innerHTML = formatRoundStatHTML(entry.blue, code);
      } else {
        blueScore.innerHTML = formatRoundStatHTML(null);
      }
    }

    // Red Side (Standard stat-box: score or --, centered number and code)
    const redScore = document.getElementById(`sb-red-r${r}-score`);
    if (redScore) {
      if (hasPlayed) {
        const code = (entry.code && entry.winner === "red") ? entry.code : "";
        redScore.innerHTML = formatRoundStatHTML(entry.red, code);
      } else {
        redScore.innerHTML = formatRoundStatHTML(null);
      }
    }

    // Control Panel Summary (if exists)
    const ctrlHistory = document.getElementById(`ctrl-history-r${r}`);
    if (ctrlHistory) {
      ctrlHistory.textContent = hasPlayed ? `${entry.blue} : ${entry.red}${codeTag}` : "-- : --";
      if (hasPlayed && entry.winner === "blue") {
        ctrlHistory.style.color = "#60a5fa";
      } else if (hasPlayed && entry.winner === "red") {
        ctrlHistory.style.color = "#f87171";
      } else {
        ctrlHistory.style.color = hasPlayed ? "#fbbf24" : "#94a3b8";
      }
    }
  }

  // Update control panel status tag
  const ctrlStatusTag = document.getElementById("ctrl-round-status-tag");
  if (ctrlStatusTag) {
    if (state.isRest) {
      ctrlStatusTag.textContent = `第 ${state.currentRound} 局休息中 (REST)`;
      ctrlStatusTag.style.backgroundColor = "#10b981";
    } else {
      ctrlStatusTag.textContent = `第 ${state.currentRound} 局進行中 (MATCH)`;
      ctrlStatusTag.style.backgroundColor = "#3b82f6";
    }
  }
}

function updateWinDots(elementId, winsCount) {
  const container = document.getElementById(elementId);
  if (!container) return;
  if (container.dataset.renderedWins === String(winsCount)) return;
  container.dataset.renderedWins = String(winsCount);

  container.innerHTML = "";
  // In reference image: best of 3, shows up to 2 active purple circles
  for (let i = 1; i <= 2; i++) {
    const dot = document.createElement("div");
    dot.className = `win-dot ${i <= winsCount ? 'active' : ''}`;
    dot.textContent = i;
    container.appendChild(dot);
  }
}

function updateTimerDisplay(currentTime) {
  const timerBox = document.getElementById("sb-timer-box");
  const display = document.getElementById("sb-timer-display");
  const label = document.getElementById("sb-timer-label");
  if (!timerBox || !display) return;

  const hasEarly = Boolean(state.earlyTerminationNotice && state.earlyTerminationNotice.code);

  if (hasEarly) {
    const code = state.earlyTerminationNotice.code;
    const winnerColor = state.earlyTerminationNotice.winner || "";
    timerBox.className = `sb-timer-box has-early-code${winnerColor ? ` winner-${winnerColor}` : ""}`;
    if (label) label.textContent = "";
    display.textContent = code;
    return;
  }

  // Stable class toggling (prevents removing & re-adding classes which causes CSS transition flashing)
  timerBox.classList.remove("has-early-code", "winner-blue", "winner-red");
  timerBox.classList.toggle("active", Boolean(state.timerRunning));
  timerBox.classList.toggle("rest-time", Boolean(state.isRest));
  if (label) label.textContent = state.isRest ? "REST" : "MATCH";

  // Time format
  const timeVal = (currentTime !== undefined) ? currentTime : state.currentTime;
  display.textContent = formatTime(timeVal);
}

function formatTime(totalSeconds) {
  if (totalSeconds <= 0) {
    return (!state.isRest) ? "0.0" : "0:00";
  }
  
  // Show tenths of a second in the last 10 seconds of round (not rest)
  if (totalSeconds <= 10 && !state.isRest) {
    return totalSeconds.toFixed(1);
  }
  
  const m = Math.floor(totalSeconds / 60);
  const s = Math.floor(totalSeconds % 60);
  return `${m}:${s < 10 ? '0' : ''}${s}`;
}

function pulseScore(color) {
  const elem = document.getElementById(`sb-${color}-score`);
  if (!elem) return;
  elem.classList.remove("score-pulse");
  void elem.offsetWidth; // Trigger reflow
  elem.classList.add("score-pulse");
}

function flashJudgeIndicator(judgeIndex, color) {
  const dot = document.getElementById(`sb-indicator-j${judgeIndex}`);
  if (!dot) return;
  
  dot.classList.remove("blue-active", "red-active");
  void dot.offsetWidth; // Reflow
  dot.classList.add(`${color}-active`);
  
  setTimeout(() => {
    dot.classList.remove(`${color}-active`);
  }, 400);
}

function recordJudgeHit(judgeIndex, color, points = 2) {
  if (!state.blueJudgeHistory) state.blueJudgeHistory = [];
  if (!state.redJudgeHistory) state.redJudgeHistory = [];

  const now = Date.now();
  const history = state[`${color}JudgeHistory`];
  const windowMs = (state.consensusWindow || 1.0) * 1000;

  // Active kick is the latest kick in chronological order (at bottom of history)
  let activeKick = history.length > 0 ? history[history.length - 1] : null;
  // If no kick or last kick was longer ago than the consensus window, start a new kick (該腳)
  if (!activeKick || (now - activeKick.timestamp > windowMs)) {
    activeKick = {
      id: now,
      timestamp: now,
      points: points,
      judges: { 1: false, 2: false, 3: false },
      judgePoints: { 1: 0, 2: 0, 3: 0 },
      consensus: false
    };
    history.push(activeKick); // Appends downwards along the column (沿路記下去)
    if (history.length > 40) {
      history.shift(); // Keep reasonable ceiling if match has hundreds of kicks
    }
  }

  activeKick.judges[judgeIndex] = true;
  if (!activeKick.judgePoints) activeKick.judgePoints = { 1: 0, 2: 0, 3: 0 };
  activeKick.judgePoints[judgeIndex] = points;
  activeKick.points = Math.max(activeKick.points || 0, points);
  activeKick.updatedAt = now;
}

function renderJudgeHistoryDOM(color) {
  const container = document.getElementById(`sb-${color}-history-rows`);
  if (!container) return;

  const history = state[`${color}JudgeHistory`] || [];
  let html = "";

  for (let r = 0; r < history.length; r++) {
    const kick = history[r];
    const rowClass = kick && kick.consensus ? "sb-judge-history-row has-consensus" : "sb-judge-history-row";

    const j1Active = kick && kick.judges && kick.judges[1];
    const j2Active = kick && kick.judges && kick.judges[2];
    const j3Active = kick && kick.judges && kick.judges[3];

    const getDotClass = (isActive, jIdx) => {
      if (!isActive) return "inactive";
      const pts = (kick.judgePoints && kick.judgePoints[jIdx]) || kick.points || 1;
      
      // User rule: 2分以上 (2+ points) confirmed consensus or 2+ points technical kick: PURPLE
      // Single unconfirmed press or 1pt punch: BLUE for Blue side, RED for Red side
      if ((kick.consensus && pts >= 2) || pts >= 3) {
        return "purple-active";
      }
      return `${color}-active`;
    };

    html += `
      <div class="${rowClass}">
        <div class="sb-judge-dot ${getDotClass(j1Active, 1)}"></div>
        <div class="sb-judge-dot ${getDotClass(j2Active, 2)}"></div>
        <div class="sb-judge-dot ${getDotClass(j3Active, 3)}"></div>
      </div>
    `;
  }

  // If no kicks yet in this round, render 1 subtle placeholder row at the top
  if (history.length === 0) {
    html = `
      <div class="sb-judge-history-row">
        <div class="sb-judge-dot empty"></div>
        <div class="sb-judge-dot empty"></div>
        <div class="sb-judge-dot empty"></div>
      </div>
    `;
  }

  container.innerHTML = html;

  // Auto-scroll along the column to keep latest kicks visible
  const sideCol = document.getElementById(`sb-${color}-side-column`);
  if (sideCol && history.length > 0) {
    sideCol.scrollTop = sideCol.scrollHeight;
  }
}


// ==========================================================================
// Operator Control Panel Screen Logic
// ==========================================================================
let timerInterval = null;

function initControl() {
  console.log("Operator Console view initialized");
  
  // Load state
  const stored = localStorage.getItem("tkd_state");
  if (stored) {
    try {
      state = JSON.parse(stored);
      state.timerRunning = false;
      state.timerEndTime = null;
      if (state.incidentTimer) {
        state.incidentTimer.running = false;
        state.incidentTimer.startTime = null;
        state.incidentTimer.endTime = null;
        if (!state.incidentTimer.title || state.incidentTimer.title === "KYESHI" || state.incidentTimer.title === "YEOL") {
          state.incidentTimer.title = "KNOCKDOWN";
          state.incidentTimer.countUp = true;
          state.incidentTimer.currentTime = 0.0;
          state.incidentTimer.duration = 10.0;
        }
      }
      if (state.blueName === "Jim") state.blueName = "";
      if (state.redName === "Jack") state.redName = "";
      if (state.blueTeam === "Washington") state.blueTeam = "";
      if (state.redTeam === "New York") state.redTeam = "";
      if (state.matchId === "A1005") state.matchId = "";
      if (state.matchClass === "1/2+ChildMale-25KG") state.matchClass = "";
    } catch(e) {}
  }
  
  // Set up forms & buttons matching state
  syncControlForm();
  renderControlDOM();
  logEvent("System initialized. Ready for match.");

  // Broadcast current state to ensure syncing on launch
  broadcastState();

  // Watch for BroadcastChannel messages (key presses from scoreboard window)
  channel.onmessage = (event) => {
    const msg = event.data;
    if (msg.type === "KEY_PRESS") {
      processKeyboardScoring(msg.key);
    }
  };

  // Keyboard listener for local keypresses
  if (!window._controlKeydownAttached) {
    window._controlKeydownAttached = true;
    window.addEventListener("keydown", (e) => {
      if (e.repeat) return;
      // If operator is typing in an input field, do not capture scoring shortcuts!
      if (document.activeElement.tagName === "INPUT" || document.activeElement.tagName === "SELECT") {
        return;
      }
      
      // Prevent default scroll behaviors for spacebar
      if (e.key === " ") {
        e.preventDefault();
        if (state.deviceTest && state.deviceTest.active) {
          finishDeviceTestAndStartMatch();
        } else {
          toggleTimer();
        }
      } else if (e.key.toLowerCase() === "p" && !Object.values(state.keys).map(k => k.toLowerCase()).includes("p")) {
        e.preventDefault();
        triggerManualPointSound();
      } else if (e.key.toLowerCase() === "b" && !Object.values(state.keys).map(k => k.toLowerCase()).includes("b")) {
        e.preventDefault();
        triggerManualBuzzer();
      } else if (e.key.toLowerCase() === "w" && !Object.values(state.keys).map(k => k.toLowerCase()).includes("w")) {
        e.preventDefault();
        triggerManualWhistle();
      } else if (e.key.toLowerCase() === "t" && !Object.values(state.keys).map(k => k.toLowerCase()).includes("t")) {
        e.preventDefault();
        toggleDeviceTest();
      } else if (e.key.toLowerCase() === "k" && !Object.values(state.keys).map(k => k.toLowerCase()).includes("k")) {
        e.preventDefault();
        toggleIncidentTimerActive();
      } else {
        processKeyboardScoring(e.key);
      }
    });
  }

  // Settings form change listeners
  document.getElementById("btn-apply-settings").onclick = applySettings;
  document.getElementById("btn-reset-match").onclick = resetMatchFully;
  document.getElementById("btn-next-round").onclick = forceEndPeriod;
  
  // Timer buttons
  document.getElementById("btn-timer-toggle").onclick = toggleTimer;
  document.getElementById("btn-timer-plus10").onclick = () => adjustTimer(10);
  document.getElementById("btn-timer-minus10").onclick = () => adjustTimer(-10);

  const pointBtn = document.getElementById("btn-play-point");
  if (pointBtn) pointBtn.onclick = triggerManualPointSound;

  const buzzerBtn = document.getElementById("btn-play-buzzer");
  if (buzzerBtn) buzzerBtn.onclick = triggerManualBuzzer;

  const whistleBtn = document.getElementById("btn-play-whistle");
  if (whistleBtn) whistleBtn.onclick = triggerManualWhistle;

  const devTestBtn = document.getElementById("btn-toggle-device-test");
  if (devTestBtn) devTestBtn.onclick = toggleDeviceTest;

  const incidentBtn = document.getElementById("btn-toggle-incident-timer");
  if (incidentBtn) incidentBtn.onclick = toggleIncidentTimerActive;

  // Manual Adjustments
  setupAdjustmentButtons();

  // Mobile scoring setup
  initMobileScoring();

  // If auto device test is enabled and match is at round 1 start, begin device test
  if (state.autoDeviceTest && !state.timerRunning && state.currentRound === 1 && state.currentTime === state.roundDuration) {
    startDeviceTest(1);
  }
  renderDeviceTestDOM();
}

function broadcastState() {
  state.timestamp = Date.now();
  try {
    localStorage.setItem("tkd_state", JSON.stringify(state));
  } catch (e) {}
  channel.postMessage({ type: "STATE_UPDATE", state: state });
  
  // Post state to server for cross-device/cross-window synchronization
  fetch("/api/state", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(state)
  }).catch(e => {});
}

function broadcastSound(soundName, extra = null) {
  channel.postMessage({ type: "PLAY_SOUND", sound: soundName, extra: extra });
  // Play locally too
  if (soundName === "point") playPointSound(extra || 2);
  if (soundName === "gamjeom") playGamjeomSound();
  if (soundName === "buzzer") playBuzzerSound();
  if (soundName === "whistle") playWhistleSound();
}

function triggerManualPointSound() {
  initAudio();
  broadcastSound("point", 2);
  logEvent("手動播放得分音效「啪」(Manual Point Sound)");
}

function triggerManualBuzzer() {
  initAudio();
  broadcastSound("buzzer");
  logEvent("手動播放計時結束蜂鳴聲 (Manual Buzzer)");
}

function triggerManualWhistle() {
  initAudio();
  broadcastSound("whistle");
  logEvent("手動播放裁判哨音 (Manual Whistle)");
}

function logEvent(text) {
  const logContainer = document.getElementById("ctrl-log");
  if (!logContainer) return;
  
  const now = new Date();
  const timeStr = now.toTimeString().split(' ')[0] + "." + Math.floor(now.getMilliseconds()/100);
  const entry = document.createElement("div");
  entry.className = "log-entry";
  
  // Color code some keywords
  if (text.includes("Consensus")) entry.classList.add("point");
  else if (text.includes("Gam-jeom") || text.includes("penalty")) entry.classList.add("gamjeom");
  else if (text.includes("Timer") || text.includes("Round") || text.includes("蜂鳴聲") || text.includes("Buzzer") || text.includes("哨音") || text.includes("Whistle")) entry.classList.add("timer");
  
  entry.textContent = `[${timeStr}] ${text}`;
  logContainer.appendChild(entry);
  logContainer.scrollTop = logContainer.scrollHeight;
}

// Map keyboard shortcuts to Judge Actions
function processKeyboardScoring(key) {
  const k = key.toLowerCase();
  
  // Handle manual point sound shortcut if not mapped to a judge
  if (k === "p" && !Object.values(state.keys).map(v => v.toLowerCase()).includes("p")) {
    triggerManualPointSound();
    return;
  }
  // Handle manual buzzer shortcut if not mapped to a judge
  if (k === "b" && !Object.values(state.keys).map(v => v.toLowerCase()).includes("b")) {
    triggerManualBuzzer();
    return;
  }
  // Handle manual whistle shortcut if not mapped to a judge
  if (k === "w" && !Object.values(state.keys).map(v => v.toLowerCase()).includes("w")) {
    triggerManualWhistle();
    return;
  }
  // Handle manual device test toggle shortcut if not mapped to a judge
  if (k === "t" && !Object.values(state.keys).map(v => v.toLowerCase()).includes("t")) {
    toggleDeviceTest();
    return;
  }
  
  // Find matching configuration mapping
  let matched = false;
  let color = "";
  let judgeIndex = 0;
  
  if (k === state.keys.j1Blue.toLowerCase()) { color = "blue"; judgeIndex = 1; matched = true; }
  else if (k === state.keys.j1Red.toLowerCase()) { color = "red"; judgeIndex = 1; matched = true; }
  else if (k === state.keys.j2Blue.toLowerCase()) { color = "blue"; judgeIndex = 2; matched = true; }
  else if (k === state.keys.j2Red.toLowerCase()) { color = "red"; judgeIndex = 2; matched = true; }
  else if (k === state.keys.j3Blue.toLowerCase()) { color = "blue"; judgeIndex = 3; matched = true; }
  else if (k === state.keys.j3Red.toLowerCase()) { color = "red"; judgeIndex = 3; matched = true; }
  
  if (!matched) return;

  processJudgeScoring(judgeIndex, color, state.pointsPerHit, "Keyboard");
}

function processJudgeScoring(judgeIndex, color, points, deviceType = "Mobile") {
  // If in equipment device test mode, intercept hit for device test check
  if (state.deviceTest && state.deviceTest.active) {
    handleDeviceTestInput(judgeIndex, color, points, deviceType);
    return;
  }

  // Block judge scoring whenever match timer is paused, in rest, or match is over
  if (!state.timerRunning || state.isRest || state.matchOver) {
    logEvent(`⛔ 計時暫停中，已擋下裁判 J${judgeIndex} (${color.toUpperCase()} +${points}pt, ${deviceType})`);
    return;
  }

  // Record judge hit into kick history
  recordJudgeHit(judgeIndex, color, points);

  // Visual flash for judge hit indicator (local and broadcast to scoreboard)
  flashControlJudgeIndicator(judgeIndex, color);
  channel.postMessage({ 
    type: "JUDGE_HIT_INDICATOR", 
    judgeIndex: judgeIndex, 
    color: color,
    blueHistory: state.blueJudgeHistory,
    redHistory: state.redJudgeHistory
  });

  logEvent(`Judge ${judgeIndex} pressed ${color.toUpperCase()} +${points}pt (${deviceType})`);
  
  // Check consensus (awards score, confirmed hit, and recalculates WT superiority)
  checkConsensus(judgeIndex, color, points);
  
  // Update UI and broadcast
  renderControlDOM();
  broadcastState();
}

let mobilePollInterval = null;

function initMobileScoring() {
  const qrContainer = document.getElementById("qrcode-container");
  const qrStatus = document.getElementById("qr-status-msg");
  const qrUrlText = document.getElementById("qr-url-text");
  
  if (!qrContainer) return;
  
  fetch("/api/ip")
    .then(res => {
      if (!res.ok) throw new Error("Not running server");
      return res.text();
    })
    .then(ip => {
      const cleanIp = ip.trim();
      let mobileUrl;
      // If it looks like localhost or raw IP, append port 8080
      if (cleanIp.includes("localhost") || /^[0-9.]+$/.test(cleanIp.split(":")[0])) {
        // If it already has a port in cleanIp, don't double append
        mobileUrl = cleanIp.includes(":") ? `http://${cleanIp}/mobile.html` : `http://${cleanIp}:8080/mobile.html`;
      } else {
        // Cloud hosting (HTTPS/HTTP depending on environment)
        mobileUrl = `${window.location.protocol}//${cleanIp}/mobile.html`;
      }
      
      qrStatus.innerHTML = `✅ <strong>伺服器已啟動！</strong><br>請掃描下方 QR Code 連線評分：`;
      qrContainer.style.display = "block";
      
      // Clear container and render QR
      qrContainer.innerHTML = "";
      new QRCode(qrContainer, {
        text: mobileUrl,
        width: 130,
        height: 130
      });
      
      qrUrlText.textContent = mobileUrl;
      
      // Start polling for referee inputs
      if (mobilePollInterval) clearInterval(mobilePollInterval);
      mobilePollInterval = setInterval(pollMobileInputs, 100);
    })
    .catch(err => {
      console.log("Not running local server, QR disabled:", err);
      qrStatus.innerHTML = `💡 <strong>離線提示：</strong><br>如需手機評分，請在主機執行 <code style="background:#1e293b;padding:2px 4px;border-radius:4px;">.\\start_server.ps1</code> 後重新載入此頁面。`;
      qrContainer.style.display = "none";
      qrUrlText.textContent = "";
    });
}

function pollMobileInputs() {
  fetch("/api/poll")
    .then(res => res.json())
    .then(presses => {
      if (Array.isArray(presses) && presses.length > 0) {
        presses.forEach(press => {
          // Format is "judgeNum:color:points"
          const parts = press.split(":");
          if (parts.length >= 2) {
            const judgeNum = parseInt(parts[0]);
            const color = parts[1];
            const points = parts.length >= 3 ? parseInt(parts[2]) : state.pointsPerHit;
            processJudgeScoring(judgeNum, color, points, "Mobile");
          }
        });
      }
    })
    .catch(err => {
      // Do not kill polling interval on transient network error
      console.warn("Mobile polling notice:", err);
    });
}

function flashControlJudgeIndicator(judgeIndex, color) {
  const el = document.getElementById(`ctrl-indicator-j${judgeIndex}-${color}`);
  if (!el) return;
  
  el.classList.add(`${color}-active`);
  setTimeout(() => {
    el.classList.remove(`${color}-active`);
  }, 350);
}

// ==========================================================================
// Referee Equipment Device Test Mode (Simultaneous Testing - Pure English)
// ==========================================================================
function handleDeviceTestInput(judgeIndex, color, points, deviceType = "Mobile") {
  if (!state.deviceTest) {
    state.deviceTest = {
      active: true,
      round: state.currentRound || 1,
      results: {}
    };
  }
  
  if (!state.deviceTest.results[judgeIndex]) {
    state.deviceTest.results[judgeIndex] = {
      blue: { 1: false, 2: false, 3: false, 4: false, 6: false },
      red: { 1: false, 2: false, 3: false, 4: false, 6: false },
      completed: false
    };
  }

  // Record verified button hit
  state.deviceTest.results[judgeIndex][color][points] = true;

  // Sound feedback for responsive button hit
  initAudio();
  const freq = color === 'blue' ? 659.25 : 784; // E5 for blue, G5 for red
  playTone(freq, 'sine', 0.12, 0);

  // Visual flash feedback on scoreboard and control panel
  flashDeviceTestButton(judgeIndex, color, points);
  flashControlJudgeIndicator(judgeIndex, color);

  logEvent(`[DEVICE TEST] Judge ${judgeIndex} (J${judgeIndex}): ${color.toUpperCase()} +${points} (${deviceType})`);

  // Check if judge has tested their buttons
  const jResults = state.deviceTest.results[judgeIndex];
  const blueTested = VALID_POINT_VALUES.filter(p => Boolean(jResults.blue && jResults.blue[p])).length;
  const redTested = VALID_POINT_VALUES.filter(p => Boolean(jResults.red && jResults.red[p])).length;
  const totalTested = blueTested + redTested;

  // Passed when: all 10 buttons tested, or keyboard tested both blue and red
  if (totalTested >= 10 || (deviceType === "Keyboard" && blueTested >= 1 && redTested >= 1)) {
    if (!jResults.completed) {
      jResults.completed = true;
      playCompletionChime();
      logEvent(`[DEVICE TEST] Judge ${judgeIndex} (J${judgeIndex}) PASSED`);
    }
  }

  // Check if all 3 judges have completed the test
  const allCompleted = Boolean(
    state.deviceTest.results[1]?.completed &&
    state.deviceTest.results[2]?.completed &&
    state.deviceTest.results[3]?.completed
  );

  if (allCompleted && !state.deviceTest.allPassedTriggered) {
    state.deviceTest.allPassedTriggered = true;
    playCompletionChime();
    logEvent(`[DEVICE TEST] All judges passed! Returning to Match Ready...`);
    // Brief 1.2-second pause so green passed state is visible, then directly return to match ready screen without extra dialogs
    setTimeout(() => {
      if (state.deviceTest && state.deviceTest.active) {
        returnToMatchReady();
      }
    }, 1200);
  }

  // Broadcast device test hit to all open windows/iframes
  channel.postMessage({
    type: "DEVICE_TEST_HIT",
    judgeIndex: judgeIndex,
    color: color,
    points: points,
    deviceTest: state.deviceTest
  });

  renderDeviceTestDOM();
  renderControlDOM();
  broadcastState();
}

function startDeviceTest(roundNum = null) {
  if (!state.deviceTest) {
    state.deviceTest = {};
  }
  state.deviceTest.active = true;
  state.deviceTest.allPassedTriggered = false;
  state.deviceTest.round = roundNum || state.currentRound || 1;
  state.deviceTest.results = {
    1: { blue: { 1: false, 2: false, 3: false, 4: false, 6: false }, red: { 1: false, 2: false, 3: false, 4: false, 6: false }, completed: false },
    2: { blue: { 1: false, 2: false, 3: false, 4: false, 6: false }, red: { 1: false, 2: false, 3: false, 4: false, 6: false }, completed: false },
    3: { blue: { 1: false, 2: false, 3: false, 4: false, 6: false }, red: { 1: false, 2: false, 3: false, 4: false, 6: false }, completed: false }
  };
  
  logEvent(`[DEVICE TEST] Round ${state.deviceTest.round} Equipment Test Started (All Judges)`);
  renderDeviceTestDOM();
  renderControlDOM();
  broadcastState();
}

function closeDeviceTest() {
  if (state.deviceTest) {
    state.deviceTest.active = false;
    state.deviceTest.allPassedTriggered = false;
  }
  renderDeviceTestDOM();
  renderControlDOM();
  broadcastState();
}

function returnToMatchReady() {
  if (state.deviceTest) {
    state.deviceTest.active = false;
    state.deviceTest.allPassedTriggered = false;
  }
  logEvent(`[DEVICE TEST] Test Completed - Match Ready Screen`);
  renderDeviceTestDOM();
  renderControlDOM();
  broadcastState();
}

function finishDeviceTestAndStartMatch() {
  returnToMatchReady();
}

function toggleDeviceTest() {
  if (state.deviceTest && state.deviceTest.active) {
    closeDeviceTest();
  } else {
    startDeviceTest(state.currentRound);
  }
}

function setDeviceTestJudge(judgeNum) {
  // Maintained for backward compatibility; all judges test simultaneously
  if (!state.deviceTest) return;
  state.deviceTest.currentJudge = judgeNum;
  renderDeviceTestDOM();
  renderControlDOM();
  broadcastState();
}

function stepDeviceTestJudge(delta) {
  // Maintained for backward compatibility
  setDeviceTestJudge(1);
}

function resetDeviceTestState() {
  if (!state.deviceTest) return;
  state.deviceTest.allPassedTriggered = false;
  state.deviceTest.results = {
    1: { blue: { 1: false, 2: false, 3: false, 4: false, 6: false }, red: { 1: false, 2: false, 3: false, 4: false, 6: false }, completed: false },
    2: { blue: { 1: false, 2: false, 3: false, 4: false, 6: false }, red: { 1: false, 2: false, 3: false, 4: false, 6: false }, completed: false },
    3: { blue: { 1: false, 2: false, 3: false, 4: false, 6: false }, red: { 1: false, 2: false, 3: false, 4: false, 6: false }, completed: false }
  };
  logEvent("[DEVICE TEST] Reset All Keys");
  renderDeviceTestDOM();
  renderControlDOM();
  broadcastState();
}

function simulateTestHit(judgeIndex, color, points) {
  handleDeviceTestInput(judgeIndex, color, points, "Touch/Click");
}

function flashDeviceTestButton(judgeIndex, color, points) {
  const btn = document.getElementById(`devtest-btn-${judgeIndex}-${color}-${points}`);
  if (!btn) return;
  btn.classList.remove("hit-flash");
  void btn.offsetWidth; // trigger reflow
  btn.classList.add("hit-flash");
  setTimeout(() => {
    btn.classList.remove("hit-flash");
  }, 400);
}

function renderDeviceTestDOM() {
  const overlay = document.getElementById("sb-device-test-overlay");
  const ctrlBar = document.getElementById("ctrl-device-test-bar");
  const toggleBtn = document.getElementById("btn-toggle-device-test");
  
  const isTesting = Boolean(state.deviceTest && state.deviceTest.active);

  if (overlay) {
    overlay.style.display = isTesting ? "flex" : "none";
  }
  if (ctrlBar) {
    ctrlBar.style.display = isTesting ? "flex" : "none";
  }
  if (toggleBtn) {
    toggleBtn.classList.toggle("active", isTesting);
  }

  if (!isTesting) return;

  const roundNum = state.deviceTest.round || state.currentRound || 1;
  const results = state.deviceTest.results || {};

  // Check if all 3 judges have completed
  const allCompleted = Boolean(
    results[1]?.completed &&
    results[2]?.completed &&
    results[3]?.completed
  );

  // Update round badge
  const roundBadge = document.getElementById("devtest-round-badge");
  if (roundBadge) {
    roundBadge.textContent = `ROUND ${roundNum}`;
  }

  // Update overall header status pill
  const overallStatus = document.getElementById("devtest-overall-status");
  if (overallStatus) {
    if (allCompleted) {
      overallStatus.textContent = "ALL PASSED - READY FOR MATCH";
      overallStatus.className = "devtest-status-pill all-passed";
    } else {
      overallStatus.textContent = "ALL JUDGES TESTING";
      overallStatus.className = "devtest-status-pill";
    }
  }

  // Update operator control bar
  const ctrlFinishBtn = document.getElementById("btn-ctrl-test-finish");
  if (ctrlFinishBtn) {
    ctrlFinishBtn.textContent = "READY FOR MATCH (Space)";
  }
  const ctrlStatusText = document.getElementById("ctrl-devtest-status-text");
  if (ctrlStatusText) {
    ctrlStatusText.textContent = allCompleted 
      ? "ALL PASSED - READY FOR MATCH"
      : "ALL JUDGES SIMULTANEOUS TESTING";
  }

  // Render 3 stations concurrently
  for (let j = 1; j <= 3; j++) {
    const stationCard = document.getElementById(`devtest-station-${j}`);
    const stationBadge = document.getElementById(`station-badge-${j}`);
    const stationCount = document.getElementById(`station-count-${j}`);
    const jRes = results[j] || { blue: {}, red: {}, completed: false };

    let testedCount = 0;

    // Render blue buttons (1, 2, 3, 4, 6)
    for (const pts of VALID_POINT_VALUES) {
      const isTested = Boolean(jRes.blue && jRes.blue[pts]);
      if (isTested) testedCount++;
      const btn = document.getElementById(`devtest-btn-${j}-blue-${pts}`);
      if (btn) {
        btn.classList.toggle("is-tested", isTested);
        const st = btn.querySelector(".btn-status");
        if (st) st.textContent = isTested ? "✓" : "○";
      }
    }

    // Render red buttons (1, 2, 3, 4, 6)
    for (const pts of VALID_POINT_VALUES) {
      const isTested = Boolean(jRes.red && jRes.red[pts]);
      if (isTested) testedCount++;
      const btn = document.getElementById(`devtest-btn-${j}-red-${pts}`);
      if (btn) {
        btn.classList.toggle("is-tested", isTested);
        const st = btn.querySelector(".btn-status");
        if (st) st.textContent = isTested ? "✓" : "○";
      }
    }

    if (stationCard) {
      stationCard.classList.add("active-target");
      stationCard.classList.toggle("passed", Boolean(jRes.completed));
    }

    if (stationBadge) {
      if (jRes.completed) {
        stationBadge.textContent = "PASSED";
        stationBadge.className = "station-badge passed";
      } else {
        stationBadge.textContent = "TESTING";
        stationBadge.className = "station-badge in-progress";
      }
    }

    if (stationCount) {
      stationCount.textContent = jRes.completed ? "10 / 10 PASSED" : `${testedCount} / 10 TESTED`;
    }
  }
}

// Expose functions globally for HTML onclick handlers
window.setDeviceTestJudge = setDeviceTestJudge;
window.stepDeviceTestJudge = stepDeviceTestJudge;
window.resetDeviceTestState = resetDeviceTestState;
window.finishDeviceTestAndStartMatch = finishDeviceTestAndStartMatch;
window.returnToMatchReady = returnToMatchReady;
window.simulateTestHit = simulateTestHit;

// ==========================================================================
// Incident / Timeout Countdown Timer (突發事件 / 傷停計時)
// ==========================================================================
let incidentInterval = null;

function formatIncidentTime(totalSeconds, isCountUp = (state.incidentTimer && state.incidentTimer.countUp)) {
  if (isCountUp) {
    if (totalSeconds <= 0) return "0.0";
    return Math.max(0, totalSeconds).toFixed(1);
  }
  if (totalSeconds <= 0) return "0.0";
  if (totalSeconds <= 10) return totalSeconds.toFixed(1);
  const m = Math.floor(totalSeconds / 60);
  const s = Math.floor(totalSeconds % 60);
  return `${m}:${s < 10 ? '0' : ''}${s}`;
}

function toggleIncidentTimerActive() {
  if (state.incidentTimer && state.incidentTimer.active) {
    closeIncidentTimer();
  } else {
    openIncidentTimer();
  }
}

function openIncidentTimer(duration = 10, title = "KNOCKDOWN") {
  if (!state.incidentTimer) {
    state.incidentTimer = {};
  }
  // Pause main match timer automatically if running
  if (state.timerRunning) {
    toggleTimer();
  }
  const isPureDisplay = (title === "VIDEO REVIEW" || title === "REFEREE CONSULT");
  const isCountUp = (title === "KNOCKDOWN");
  state.incidentTimer.active = true;
  state.incidentTimer.running = false;
  state.incidentTimer.pureDisplay = isPureDisplay;
  state.incidentTimer.countUp = isCountUp;
  state.incidentTimer.duration = isPureDisplay ? 0 : duration;
  state.incidentTimer.currentTime = isCountUp ? 0.0 : duration;
  state.incidentTimer.startTime = null;
  state.incidentTimer.endTime = null;
  state.incidentTimer.title = title;
  state.incidentTimer.warned8s = false;
  state.incidentTimer.warned10s = false;
  state.timestamp = Date.now();
  
  logEvent(`開啟突發事件看板: ${state.incidentTimer.title}${isPureDisplay ? ' (純顯示)' : ''}`);
  renderIncidentTimerDOM();
  renderControlDOM();
  broadcastState();
}

function closeIncidentTimer() {
  if (state.incidentTimer) {
    state.incidentTimer.active = false;
    state.incidentTimer.running = false;
    state.incidentTimer.pureDisplay = false;
    state.incidentTimer.startTime = null;
    state.incidentTimer.endTime = null;
  }
  if (incidentInterval) {
    clearInterval(incidentInterval);
    incidentInterval = null;
  }
  state.timestamp = Date.now();
  logEvent("關閉突發事件看板");
  renderIncidentTimerDOM();
  renderControlDOM();
  broadcastState();
}

function toggleIncidentTimer() {
  if (!state.incidentTimer) return;
  if (!state.incidentTimer.active) {
    openIncidentTimer();
    return;
  }
  if (state.incidentTimer.pureDisplay) {
    // Pure display mode does not use timer toggle
    return;
  }
  const isCountUp = Boolean(state.incidentTimer.countUp);
  if (state.incidentTimer.running) {
    // Pause
    state.incidentTimer.running = false;
    if (incidentInterval) {
      clearInterval(incidentInterval);
      incidentInterval = null;
    }
    if (isCountUp) {
      if (state.incidentTimer.startTime) {
        state.incidentTimer.currentTime = Math.min(10.0, Math.round((Date.now() - state.incidentTimer.startTime) / 100) / 10);
        state.incidentTimer.startTime = null;
      }
    } else {
      if (state.incidentTimer.endTime) {
        state.incidentTimer.currentTime = Math.max(0, Math.round((state.incidentTimer.endTime - Date.now()) / 100) / 10);
        state.incidentTimer.endTime = null;
      }
    }
    state.timestamp = Date.now();
    logEvent(`突發事件計時暫停 (${formatIncidentTime(state.incidentTimer.currentTime, isCountUp)})`);
    renderIncidentTimerDOM();
    renderControlDOM();
    broadcastState();
  } else {
    // Start
    initAudio();
    if (state.timerRunning) {
      toggleTimer();
    }
    state.incidentTimer.running = true;
    if (isCountUp) {
      state.incidentTimer.startTime = Date.now() - Math.round(state.incidentTimer.currentTime * 1000);
      state.incidentTimer.endTime = null;
      if (state.incidentTimer.currentTime < 8.0) {
        state.incidentTimer.warned8s = false;
      }
    } else {
      state.incidentTimer.endTime = Date.now() + Math.round(state.incidentTimer.currentTime * 1000);
      state.incidentTimer.startTime = null;
      if (state.incidentTimer.currentTime > 10) {
        state.incidentTimer.warned10s = false;
      }
    }
    state.timestamp = Date.now();
    startControlIncidentTimer();
    logEvent(`突發事件計時開始 (${state.incidentTimer.title})`);
    renderIncidentTimerDOM();
    renderControlDOM();
    broadcastState();
  }
}

function startControlIncidentTimer() {
  if (incidentInterval) clearInterval(incidentInterval);
  incidentInterval = setInterval(() => {
    if (!state.incidentTimer || !state.incidentTimer.running) {
      clearInterval(incidentInterval);
      incidentInterval = null;
      return;
    }

    if (state.incidentTimer.countUp) {
      // KNOCKDOWN count-up from 0.0 to 10.0
      if (!state.incidentTimer.startTime) {
        clearInterval(incidentInterval);
        incidentInterval = null;
        return;
      }
      const elapsedMs = Date.now() - state.incidentTimer.startTime;
      const elapsedSec = Math.min(10.0, elapsedMs / 1000);
      state.incidentTimer.currentTime = Math.round(elapsedSec * 10) / 10;

      // 8秒時響哨音提醒主審 (WT Knockdown 8s Whistle Alert)
      if (elapsedMs >= 8000 && !state.incidentTimer.warned8s) {
        state.incidentTimer.warned8s = true;
        broadcastSound("whistle");
        logEvent("[KNOCKDOWN] 8秒讀秒提示哨音 (Remind Center Referee: Yeodeol)");
      }

      // 10秒汽笛 (Knockdown 10s Buzzer / Horn, stop count)
      if (elapsedMs >= 10000) {
        state.incidentTimer.currentTime = 10.0;
        state.incidentTimer.running = false;
        state.incidentTimer.startTime = null;
        state.incidentTimer.endTime = null;
        state.timestamp = Date.now();
        clearInterval(incidentInterval);
        incidentInterval = null;

        broadcastSound("buzzer");
        logEvent("[KNOCKDOWN] 10秒讀秒結束汽笛響起 (Knockdown 10s Horn Reached)");
        renderIncidentTimerDOM();
        renderControlDOM();
        broadcastState();
        return;
      }

      const cd = document.getElementById("ctrl-incident-countdown-display");
      if (cd) cd.textContent = formatIncidentTime(state.incidentTimer.currentTime, true);
    } else {
      // Countdown mode (Other timeouts)
      if (!state.incidentTimer.endTime) {
        clearInterval(incidentInterval);
        incidentInterval = null;
        return;
      }
      const remainingMs = state.incidentTimer.endTime - Date.now();
      if (remainingMs <= 30) {
        state.incidentTimer.currentTime = 0;
        state.incidentTimer.running = false;
        state.incidentTimer.startTime = null;
        state.incidentTimer.endTime = null;
        state.timestamp = Date.now();
        clearInterval(incidentInterval);
        incidentInterval = null;
        
        broadcastSound("buzzer");
        logEvent(`突發事件計時時間到！(${state.incidentTimer.title})`);
        renderIncidentTimerDOM();
        renderControlDOM();
        broadcastState();
      } else {
        state.incidentTimer.currentTime = Math.max(0, Math.round(remainingMs / 100) / 10);
        if (!state.incidentTimer.warned10s && remainingMs <= 10050 && remainingMs > 1000) {
          state.incidentTimer.warned10s = true;
          broadcastSound("whistle");
          logEvent(`突發事件計時倒數 10 秒提示！`);
        }
        const cd = document.getElementById("ctrl-incident-countdown-display");
        if (cd) cd.textContent = formatIncidentTime(state.incidentTimer.currentTime, false);
      }
    }
  }, 50);
}

function setIncidentDuration(seconds) {
  if (!state.incidentTimer) state.incidentTimer = { active: true };
  const isCountUp = Boolean(state.incidentTimer.countUp);
  state.incidentTimer.duration = seconds;
  state.incidentTimer.currentTime = isCountUp ? 0.0 : seconds;
  state.incidentTimer.warned8s = false;
  state.incidentTimer.warned10s = false;
  if (state.incidentTimer.running) {
    if (isCountUp) {
      state.incidentTimer.startTime = Date.now();
      state.incidentTimer.endTime = null;
    } else {
      state.incidentTimer.endTime = Date.now() + Math.round(seconds * 1000);
      state.incidentTimer.startTime = null;
    }
  }
  state.timestamp = Date.now();
  logEvent(`突發計時設定為 ${formatIncidentTime(state.incidentTimer.currentTime, isCountUp)}`);
  renderIncidentTimerDOM();
  renderControlDOM();
  broadcastState();
}

function adjustIncidentTime(delta) {
  if (!state.incidentTimer) return;
  const isCountUp = Boolean(state.incidentTimer.countUp);
  if (isCountUp) {
    state.incidentTimer.currentTime = Math.max(0, Math.min(10.0, Math.round((state.incidentTimer.currentTime + delta) * 10) / 10));
    if (state.incidentTimer.currentTime < 8.0) {
      state.incidentTimer.warned8s = false;
    }
    if (state.incidentTimer.running) {
      state.incidentTimer.startTime = Date.now() - Math.round(state.incidentTimer.currentTime * 1000);
    }
  } else {
    state.incidentTimer.currentTime = Math.max(0, Math.round((state.incidentTimer.currentTime + delta) * 10) / 10);
    if (state.incidentTimer.currentTime > 10) {
      state.incidentTimer.warned10s = false;
    }
    if (state.incidentTimer.running) {
      state.incidentTimer.endTime = Date.now() + Math.round(state.incidentTimer.currentTime * 1000);
    }
  }
  state.timestamp = Date.now();
  renderIncidentTimerDOM();
  renderControlDOM();
  broadcastState();
}

function resetIncidentTimer() {
  if (!state.incidentTimer || state.incidentTimer.pureDisplay) return;
  state.incidentTimer.running = false;
  if (incidentInterval) {
    clearInterval(incidentInterval);
    incidentInterval = null;
  }
  const isCountUp = Boolean(state.incidentTimer.countUp);
  state.incidentTimer.currentTime = isCountUp ? 0.0 : (state.incidentTimer.duration || 60);
  state.incidentTimer.startTime = null;
  state.incidentTimer.endTime = null;
  state.incidentTimer.warned8s = false;
  state.incidentTimer.warned10s = false;
  state.timestamp = Date.now();
  logEvent(`重設突發事件計時為 ${formatIncidentTime(state.incidentTimer.currentTime, isCountUp)}`);
  renderIncidentTimerDOM();
  renderControlDOM();
  broadcastState();
}

function changeIncidentTitle(newTitle) {
  if (!state.incidentTimer) return;
  state.incidentTimer.title = newTitle;
  const isPureDisplay = (newTitle === "VIDEO REVIEW" || newTitle === "REFEREE CONSULT");
  state.incidentTimer.pureDisplay = isPureDisplay;
  state.incidentTimer.warned8s = false;
  state.incidentTimer.warned10s = false;

  if (isPureDisplay) {
    state.incidentTimer.running = false;
    if (incidentInterval) {
      clearInterval(incidentInterval);
      incidentInterval = null;
    }
    state.incidentTimer.startTime = null;
    state.incidentTimer.endTime = null;
  } else {
    const isCountUp = (newTitle === "KNOCKDOWN");
    state.incidentTimer.countUp = isCountUp;

    if (isCountUp) {
      state.incidentTimer.duration = 10.0;
      state.incidentTimer.currentTime = 0.0;
      if (state.incidentTimer.running) {
        state.incidentTimer.startTime = Date.now();
        state.incidentTimer.endTime = null;
      }
    } else {
      if (state.incidentTimer.duration <= 10) {
        state.incidentTimer.duration = 60;
      }
      state.incidentTimer.currentTime = state.incidentTimer.duration;
      if (state.incidentTimer.running) {
        state.incidentTimer.endTime = Date.now() + Math.round(state.incidentTimer.currentTime * 1000);
        state.incidentTimer.startTime = null;
      }
    }
  }
  state.timestamp = Date.now();
  renderIncidentTimerDOM();
  renderControlDOM();
  broadcastState();
}

function triggerQuickIncident(title, seconds) {
  if (!state.incidentTimer) {
    state.incidentTimer = { active: true };
  }
  state.incidentTimer.active = true;
  state.incidentTimer.title = title;
  const isPureDisplay = (title === "VIDEO REVIEW" || title === "REFEREE CONSULT");
  state.incidentTimer.pureDisplay = isPureDisplay;

  if (isPureDisplay) {
    state.incidentTimer.running = false;
    if (incidentInterval) {
      clearInterval(incidentInterval);
      incidentInterval = null;
    }
    state.incidentTimer.startTime = null;
    state.incidentTimer.endTime = null;
    state.timestamp = Date.now();
    renderIncidentTimerDOM();
    renderControlDOM();
    broadcastState();
    return;
  }

  state.incidentTimer.countUp = (title === "KNOCKDOWN");
  setIncidentDuration(seconds || (title === "KNOCKDOWN" ? 10 : 60));
}

function renderIncidentTimerDOM() {
  const overlay = document.getElementById("sb-incident-overlay");
  const ctrlBar = document.getElementById("ctrl-incident-timer-bar");
  const toggleBtn = document.getElementById("btn-toggle-incident-timer");
  
  const isIncidentActive = Boolean(state.incidentTimer && state.incidentTimer.active);
  
  if (overlay) {
    overlay.style.display = isIncidentActive ? "block" : "none";
  }
  if (ctrlBar) {
    ctrlBar.style.display = isIncidentActive ? "flex" : "none";
  }
  if (toggleBtn) {
    toggleBtn.classList.toggle("active", isIncidentActive);
  }
  
  if (!isIncidentActive) return;
  
  const title = state.incidentTimer.title || "KNOCKDOWN";
  const isPureDisplay = Boolean(
    state.incidentTimer.pureDisplay || 
    (title && (title.includes("VIDEO REVIEW") || title.includes("REFEREE CONSULT") || title.includes("錄影審查") || title.includes("裁判研商")))
  );
  const isCountUp = Boolean(state.incidentTimer.countUp);

  // Scoreboard Card DOM
  const cardEl = document.getElementById("sb-incident-card") || document.querySelector(".sb-incident-card");
  if (cardEl) {
    cardEl.classList.toggle("pure-display", isPureDisplay);
    if (isPureDisplay) {
      cardEl.setAttribute("data-pure", "true");
    } else {
      cardEl.removeAttribute("data-pure");
    }
  }

  const titleEl = document.getElementById("sb-incident-title");
  if (titleEl) {
    titleEl.textContent = title;
  }
  
  const timeEl = document.getElementById("sb-incident-time");
  if (timeEl) {
    if (isPureDisplay) {
      timeEl.style.display = "none";
      timeEl.textContent = "";
    } else {
      timeEl.style.display = "block";
      if (!state.incidentTimer.running) {
        timeEl.textContent = formatIncidentTime(state.incidentTimer.currentTime, isCountUp);
        if (isCountUp) {
          timeEl.classList.toggle("at-8s", state.incidentTimer.currentTime >= 8.0 && state.incidentTimer.currentTime < 10.0);
          timeEl.classList.toggle("at-10s", state.incidentTimer.currentTime >= 10.0);
          timeEl.classList.remove("warning-10s");
        } else {
          timeEl.classList.toggle("warning-10s", state.incidentTimer.currentTime <= 10 && state.incidentTimer.currentTime > 0);
          timeEl.classList.remove("at-8s", "at-10s");
        }
      }
    }
  }
  
  // Control Bar DOM
  const cdDisplay = document.getElementById("ctrl-incident-countdown-display");
  const pureBadge = document.getElementById("ctrl-incident-pure-badge");
  const presetsGroup = document.getElementById("ctrl-incident-presets-group");
  const playBtn = document.getElementById("btn-incident-toggle-play");
  const resetBtn = document.getElementById("btn-incident-reset");

  if (cdDisplay) {
    cdDisplay.style.display = isPureDisplay ? "none" : "block";
    if (!isPureDisplay) {
      cdDisplay.textContent = formatIncidentTime(state.incidentTimer.currentTime, isCountUp);
    }
  }
  if (pureBadge) {
    pureBadge.style.display = isPureDisplay ? "inline-flex" : "none";
  }
  if (presetsGroup) {
    const timeAdjustBtns = presetsGroup.querySelectorAll("button:not([onclick*='VIDEO']):not([onclick*='REFEREE']):not([onclick*='KNOCKDOWN']):not([onclick*='TIMEOUT'])");
    timeAdjustBtns.forEach(b => b.style.display = isPureDisplay ? "none" : "inline-block");
  }
  if (playBtn) {
    playBtn.style.display = isPureDisplay ? "none" : "inline-block";
    playBtn.textContent = state.incidentTimer.running ? "PAUSE" : "START";
    playBtn.className = state.incidentTimer.running ? "btn-secondary btn-sm" : "btn-primary btn-sm";
  }
  if (resetBtn) {
    resetBtn.style.display = isPureDisplay ? "none" : "inline-block";
  }
  
  const selectEl = document.getElementById("ctrl-incident-title-select");
  if (selectEl && state.incidentTimer.title) {
    selectEl.value = state.incidentTimer.title;
  }
}

window.openIncidentTimer = openIncidentTimer;
window.closeIncidentTimer = closeIncidentTimer;
window.toggleIncidentTimer = toggleIncidentTimer;
window.toggleIncidentTimerActive = toggleIncidentTimerActive;
window.setIncidentDuration = setIncidentDuration;
window.adjustIncidentTime = adjustIncidentTime;
window.resetIncidentTimer = resetIncidentTimer;
window.changeIncidentTitle = changeIncidentTitle;
window.triggerQuickIncident = triggerQuickIncident;

// ==========================================================================
// Early Termination & Decision Codes (提早結束 / 判定代號: RSC, PTG, WDR, PUN, DSQ)
// ==========================================================================
let currentEarlyCode = "RSC";

function openEarlyEndModal(code) {
  currentEarlyCode = code || "RSC";
  const modal = document.getElementById("ctrl-early-modal");
  const title = document.getElementById("early-modal-title");
  const desc = document.getElementById("early-modal-desc");
  const blueName = document.getElementById("early-blue-name");
  const redName = document.getElementById("early-red-name");
  const scopeRound = document.getElementById("scope-round");
  const scopeMatch = document.getElementById("scope-match");

  const meta = {
    RSC: { title: "提早結束裁決：RSC (Referee Stops Contest)", desc: "主審判定停止比賽（擊倒讀秒未起、實力差距過大、受傷無法繼續等）", defaultScope: "match" },
    PTG: { title: "提早結束裁決：PTG (Win by Point Gap)", desc: "12分分差勝（回合分差達12分以上，系統平時會自動偵測，亦可手動裁決）", defaultScope: "round" },
    WDR: { title: "提早結束裁決：WDR (Win by Withdrawal)", desc: "棄權勝（選手或教練主動棄權、拋毛巾棄賽）", defaultScope: "match" },
    PUN: { title: "提早結束裁決：PUN (Win by Punitive Declaration)", desc: "滿犯規判罰勝（選手累積滿5次警告，系統平時會自動偵測，亦可手動裁決）", defaultScope: "round" },
    DSQ: { title: "提早結束裁決：DSQ (Win by Disqualification)", desc: "失格勝（過磅未過、嚴重違反運動家精神或嚴重違規失格）", defaultScope: "match" }
  };

  const item = meta[currentEarlyCode] || { title: `提早結束裁決：${currentEarlyCode}`, desc: "", defaultScope: "match" };
  if (title) title.textContent = item.title;
  if (desc) desc.textContent = item.desc;
  if (blueName) blueName.textContent = state.blueName ? `${state.blueName} (BLUE)` : "藍方 (BLUE WIN)";
  if (redName) redName.textContent = state.redName ? `${state.redName} (RED)` : "紅方 (RED WIN)";

  if (item.defaultScope === "round") {
    if (scopeRound) scopeRound.checked = true;
  } else {
    if (scopeMatch) scopeMatch.checked = true;
  }

  if (modal) modal.style.display = "flex";
}

function closeEarlyEndModal() {
  const modal = document.getElementById("ctrl-early-modal");
  if (modal) modal.style.display = "none";
}

function confirmEarlyEnd(winnerColor) {
  const scope = (document.getElementById("scope-round") && document.getElementById("scope-round").checked) ? "round" : "match";
  closeEarlyEndModal();
  triggerEarlyTermination(winnerColor, currentEarlyCode, scope);
}

function dismissEarlyTerminationNotice() {
  state.earlyTerminationNotice = null;
  state.timestamp = Date.now();
  renderControlDOM();
  renderScoreboardDOM();
  broadcastState();
}

function triggerEarlyTermination(winnerColor, code, scope = "round") {
  // If timer is running, stop it
  if (state.timerRunning) {
    state.timerRunning = false;
    if (timerInterval) {
      clearInterval(timerInterval);
      timerInterval = null;
    }
    state.timerEndTime = null;
  }
  
  // If incident countdown is running, stop it
  if (state.incidentTimer && state.incidentTimer.running) {
    state.incidentTimer.running = false;
    if (incidentInterval) {
      clearInterval(incidentInterval);
      incidentInterval = null;
    }
  }

  const winnerName = state[`${winnerColor}Name`] || (winnerColor === "blue" ? "藍方" : "紅方");
  const loserColor = winnerColor === "blue" ? "red" : "blue";
  const loserName = state[`${loserColor}Name`] || (loserColor === "blue" ? "藍方" : "紅方");
  
  broadcastSound("buzzer");

  const codeLabels = {
    PTG: "分差勝 (Point Gap)",
    PUN: "判罰勝 (Punitive Declaration)",
    RSC: "主審終止 (Referee Stops Contest)",
    WDR: "棄權勝 (Withdrawal)",
    DSQ: "失格勝 (Disqualification)"
  };
  const label = codeLabels[code] || code;

  // Decide if this scope ends the match directly
  const endsMatch = (scope === "match") || (code === "RSC" || code === "WDR" || code === "DSQ") || (state.scoringMode === "totalScore");
  
  const rIdx = state.currentRound - 1;
  if (!state.roundScores) {
    state.roundScores = [
      { blue: null, red: null, winner: null, code: null },
      { blue: null, red: null, winner: null, code: null },
      { blue: null, red: null, winner: null, code: null }
    ];
  }

  if (endsMatch) {
    // Ends entire match immediately
    state[`${winnerColor}Wins`]++;
    state.matchOver = true;
    state.matchWinner = winnerColor;
    state.matchResultCode = code;
    state.isRest = true;
    state.currentTime = 0;
    
    state.roundScores[rIdx] = {
      blue: state.blueScore,
      red: state.redScore,
      winner: winnerColor,
      code: code
    };
    
    logEvent(`[${code}] ${winnerName} (${winnerColor.toUpperCase()}) 榮獲整場比賽勝利！裁決：${label}`);
  } else {
    // Ends current round (PTG, PUN, or manual round end)
    state[`${winnerColor}Wins`]++;
    state.roundScores[rIdx] = {
      blue: state.blueScore,
      red: state.redScore,
      winner: winnerColor,
      code: code
    };
    
    logEvent(`[${code}] 第 ${state.currentRound} 局結束，${winnerName} (${winnerColor.toUpperCase()}) 獲勝！裁決：${label} [比分 ${state.blueScore}:${state.redScore}]`);
    
    // Check if match won in Best of 3
    if (state.scoringMode === "bestOf3" && (state.blueWins >= 2 || state.redWins >= 2)) {
      state.matchOver = true;
      state.matchWinner = state.blueWins >= 2 ? "blue" : "red";
      state.matchResultCode = code;
      state.isRest = true;
      state.currentTime = 0;
      const finalWinnerName = state[`${state.matchWinner}Name`] || (state.matchWinner === "blue" ? "藍方" : "紅方");
      logEvent(`[MATCH OVER] ${finalWinnerName} 贏得 2 局，獲得最終勝利！(裁決: ${code})`);
    } else {
      // Transition to rest
      state.isRest = true;
      state.currentTime = state.restDuration;
      state.restFiveSecWarned = false;
    }
  }

  state.earlyTerminationNotice = {
    winner: winnerColor,
    code: code,
    label: label,
    round: state.currentRound,
    scope: endsMatch ? "match" : "round",
    timestamp: Date.now()
  };

  state.timestamp = Date.now();
  renderControlDOM();
  renderScoreboardDOM();
  broadcastState();
}

function checkAutoEarlyTermination() {
  if (state.matchOver || state.isRest || (state.deviceTest && state.deviceTest.active)) {
    return false;
  }
  
  // 1. PUN (Punitive Declaration): Max Gam-jeoms reached in a round
  const maxGamjeoms = state.maxGamjeoms || 5;
  const autoPun = state.autoPun !== false;
  if (autoPun) {
    if (state.blueGamjeom >= maxGamjeoms) {
      logEvent(`[AUTO PUN] 藍方累積滿 ${maxGamjeoms} 次警告，紅方判罰勝 (PUN)!`);
      triggerEarlyTermination("red", "PUN", "round");
      return true;
    } else if (state.redGamjeom >= maxGamjeoms) {
      logEvent(`[AUTO PUN] 紅方累積滿 ${maxGamjeoms} 次警告，藍方判罰勝 (PUN)!`);
      triggerEarlyTermination("blue", "PUN", "round");
      return true;
    }
  }

  // 2. PTG (Point Gap): 12-point difference in a round
  const ptgGap = state.ptgGap || 12;
  const autoPtg = state.autoPtg !== false;
  if (autoPtg) {
    const diff = state.blueScore - state.redScore;
    if (diff >= ptgGap) {
      logEvent(`[AUTO PTG] 藍方達到 ${ptgGap} 分分差領先 (${state.blueScore}:${state.redScore})，藍方分差勝 (PTG)!`);
      triggerEarlyTermination("blue", "PTG", "round");
      return true;
    } else if (diff <= -ptgGap) {
      logEvent(`[AUTO PTG] 紅方達到 ${ptgGap} 分分差領先 (${state.redScore}:${state.blueScore})，紅方分差勝 (PTG)!`);
      triggerEarlyTermination("red", "PTG", "round");
      return true;
    }
  }

  return false;
}

window.openEarlyEndModal = openEarlyEndModal;
window.closeEarlyEndModal = closeEarlyEndModal;
window.confirmEarlyEnd = confirmEarlyEnd;
window.dismissEarlyTerminationNotice = dismissEarlyTerminationNotice;
window.triggerEarlyTermination = triggerEarlyTermination;
window.checkAutoEarlyTermination = checkAutoEarlyTermination;

function updateSuperiorityLead() {
  // WT Competition Rules (Article 15 - Decision of Superiority):
  // 1. Most points / count scored by turning kicks (4pt & 6pt)
  // 2. High-value techniques: Head kicks (3pt & 6pt)
  // 3. Higher number of registered hits (HITS)
  // 4. Fewer penalties (GAM-JEOM)
  // 5. Complete tie: 0 vs 0

  const blueTurning = state.blueTurning || 0;
  const redTurning = state.redTurning || 0;

  if (blueTurning !== redTurning) {
    if (blueTurning > redTurning) {
      state.blueSupLead = blueTurning - redTurning;
      state.redSupLead = 0;
    } else {
      state.blueSupLead = 0;
      state.redSupLead = redTurning - blueTurning;
    }
    return;
  }

  // Tier 2: Head kicks (3pt & 6pt)
  const blueHead = state.blueHead || 0;
  const redHead = state.redHead || 0;
  if (blueHead !== redHead) {
    if (blueHead > redHead) {
      state.blueSupLead = blueHead - redHead;
      state.redSupLead = 0;
    } else {
      state.blueSupLead = 0;
      state.redSupLead = redHead - blueHead;
    }
    return;
  }

  // Tier 3: Registered hits
  const blueHits = state.blueHits || 0;
  const redHits = state.redHits || 0;
  if (blueHits !== redHits) {
    if (blueHits > redHits) {
      state.blueSupLead = blueHits - redHits;
      state.redSupLead = 0;
    } else {
      state.blueSupLead = 0;
      state.redSupLead = redHits - blueHits;
    }
    return;
  }

  // Tier 4: Fewer penalties (Gam-jeom)
  const blueGamjeom = state.blueGamjeom || 0;
  const redGamjeom = state.redGamjeom || 0;
  if (blueGamjeom !== redGamjeom) {
    if (blueGamjeom < redGamjeom) {
      state.blueSupLead = redGamjeom - blueGamjeom;
      state.redSupLead = 0;
    } else {
      state.blueSupLead = 0;
      state.redSupLead = blueGamjeom - redGamjeom;
    }
    return;
  }

  // Tier 5: Dead tie
  state.blueSupLead = 0;
  state.redSupLead = 0;
}

function checkConsensus(judgeIndex, color, points) {
  const now = Date.now();
  
  // Safe init if dynamic points
  if (!judgePresses[color][points]) {
    judgePresses[color][points] = { 1: 0, 2: 0, 3: 0 };
  }
  if (!consumedPresses[color][points]) {
    consumedPresses[color][points] = { 1: false, 2: false, 3: false };
  }
  
  judgePresses[color][points][judgeIndex] = now;
  consumedPresses[color][points][judgeIndex] = false; // Fresh unconsumed press
  
  // Check lockout window (prevent double-hitting the same target/kick)
  const lastScore = lastScoreTime[color];
  if (now - lastScore < state.pointLockoutTime * 1000) {
    logEvent(`Lockout active for ${color.toUpperCase()} (${((state.pointLockoutTime * 1000 - (now - lastScore))/1000).toFixed(1)}s left). Input ignored.`);
    return;
  }
  
  // Look for another unconsumed press from another judge within the time window
  const windowMs = state.consensusWindow * 1000;
  let matchingJudges = [judgeIndex];
  
  for (let i = 1; i <= 3; i++) {
    if (i === judgeIndex) continue;
    
    const pressTime = judgePresses[color][points][i];
    const isConsumed = consumedPresses[color][points][i];
    
    if (pressTime > 0 && !isConsumed && (now - pressTime <= windowMs)) {
      matchingJudges.push(i);
    }
  }
  
  // Consensus reached if matching judges reach required threshold (default 1 for instant response)
  const requiredJudges = Math.max(1, state.minConsensusJudges !== undefined ? state.minConsensusJudges : 1);
  if (matchingJudges.length >= requiredJudges) {
    // Mark current kick as reached consensus in judge history
    const kickHist = state[`${color}JudgeHistory`];
    if (kickHist && kickHist.length > 0) {
      kickHist[kickHist.length - 1].consensus = true;
    }

    // Award score points and confirmed registered hit
    state[`${color}Score`] += points;
    state[`${color}Hits`]++;
    
    // Track technical categories for WT Superiority
    if (points === 4 || points === 6) {
      state[`${color}Turning`] = (state[`${color}Turning`] || 0) + 1;
    }
    if (points === 3 || points === 6) {
      state[`${color}Head`] = (state[`${color}Head`] || 0) + 1;
    }

    // Mark these judge inputs as consumed
    matchingJudges.forEach(jIdx => {
      consumedPresses[color][points][jIdx] = true;
    });
    
    // Set lockout timestamp
    lastScoreTime[color] = now;
    
    // Recalculate WT Superiority
    updateSuperiorityLead();

    let pointDesc = `+${points}pt`;
    if (points === 4) pointDesc = "中端轉身 +4pt 🌀";
    else if (points === 6) pointDesc = "上端轉身 +6pt 🌀";
    else if (points === 3) pointDesc = "上端頭部 +3pt";
    else if (points === 2) pointDesc = "中端軀幹 +2pt";
    else if (points === 1) pointDesc = "拳擊 +1pt";
    
    logEvent(`Consensus Reached (${color.toUpperCase()} ${pointDesc}) by Judges [${matchingJudges.join(',')}]. Awarded +${points} points!`);
    broadcastSound("point", points);
    checkAutoEarlyTermination();
  }
}

// Timer management
let lastHeartbeatTime = 0;

function toggleTimer() {
  if (state.timerRunning) {
    // Pause
    state.timerRunning = false;
    if (timerInterval) {
      clearInterval(timerInterval);
      timerInterval = null;
    }
    if (state.timerEndTime) {
      state.currentTime = Math.max(0, Math.round((state.timerEndTime - Date.now()) / 100) / 10);
      state.timerEndTime = null;
    }
    state.timestamp = Date.now();
    logEvent("Timer Paused");
    renderControlDOM();
    broadcastState();
  } else {
    // Play
    initAudio(); // Warm up audio context
    if (!state.matchOver && state.earlyTerminationNotice) {
      state.earlyTerminationNotice = null;
    }
    state.timerRunning = true;
    state.timerEndTime = Date.now() + Math.round(state.currentTime * 1000);
    if (state.currentTime > 10) {
      state.tenSecWarned = false;
    }
    if (state.currentTime > 5) {
      state.restFiveSecWarned = false;
    }
    state.timestamp = Date.now();
    
    startControlTimer();
    
    logEvent(`Timer Started (${state.isRest ? 'REST' : 'MATCH'} period)`);
    renderControlDOM();
    broadcastState();
  }
}

function startControlTimer() {
  if (timerInterval) clearInterval(timerInterval);
  lastHeartbeatTime = Date.now();
  
  timerInterval = setInterval(() => {
    if (!state.timerRunning || !state.timerEndTime) {
      clearInterval(timerInterval);
      timerInterval = null;
      return;
    }
    
    const remainingMs = state.timerEndTime - Date.now();
    if (remainingMs <= 30) {
      state.currentTime = 0;
      state.timerRunning = false;
      state.timerEndTime = null;
      state.timestamp = Date.now();
      clearInterval(timerInterval);
      timerInterval = null;
      
      // Round / rest period completed
      broadcastSound("buzzer");
      handlePeriodEnd();
      renderControlDOM();
      broadcastState();
    } else {
      state.currentTime = Math.max(0, Math.round(remainingMs / 100) / 10);
      
      // 10-second warning whistle for Match period (not Rest)
      if (!state.isRest && !state.tenSecWarned && remainingMs <= 10050 && remainingMs > 1000) {
        state.tenSecWarned = true;
        broadcastSound("whistle");
        logEvent("Match 倒數最後 10 秒哨音提示 (10s Whistle Warning)");
      }

      // 5-second warning whistle for Rest period
      if (state.isRest && !state.restFiveSecWarned && remainingMs <= 5050 && remainingMs > 1000) {
        state.restFiveSecWarned = true;
        broadcastSound("whistle");
        logEvent("Rest 休息倒數最後 5 秒哨音提示 (5s Rest Whistle Warning)");
      }

      const timerElem = document.getElementById("ctrl-timer-time");
      if (timerElem) timerElem.textContent = formatTime(state.currentTime);
      
      // Low-frequency heartbeat (every 1 second) to keep remote devices aligned without spamming network
      const now = Date.now();
      if (now - lastHeartbeatTime >= 1000) {
        lastHeartbeatTime = now;
        state.timestamp = now;
        channel.postMessage({ type: "STATE_UPDATE", state: state });
        try {
          localStorage.setItem("tkd_state", JSON.stringify(state));
        } catch (e) {}
      }
    }
  }, 50);
}

function handlePeriodEnd() {
  if (state.isRest) {
    // Rest ended, prepare next round
    state.isRest = false;
    state.earlyTerminationNotice = null;
    state.currentRound++;
    state.currentTime = state.roundDuration;
    state.tenSecWarned = false;
    state.restFiveSecWarned = false;
    state.blueJudgeHistory = [];
    state.redJudgeHistory = [];
    
    // Reset round scores in Best of 3 mode
    if (state.scoringMode === "bestOf3") {
      state.blueScore = 0;
      state.blueGamjeom = 0;
      state.blueHits = 0;
      state.blueTurning = 0;
      state.blueHead = 0;
      state.blueSupLead = 0;
      state.redScore = 0;
      state.redGamjeom = 0;
      state.redHits = 0;
      state.redTurning = 0;
      state.redHead = 0;
      state.redSupLead = 0;
    }
    
    logEvent(`Rest completed. Starting Round ${state.currentRound}`);
    if (state.autoDeviceTest) {
      startDeviceTest(state.currentRound);
    }
  } else {
    // Round ended, transition to rest
    state.tenSecWarned = false;
    state.restFiveSecWarned = false;
    logEvent(`Round ${state.currentRound} finished.`);
    
    // Decide winner automatically if bestOf3 mode
    let roundWinner = null;
    if (state.scoringMode === "bestOf3") {
      let winnerText = "";
      if (roundEndedByPenalty) {
        const winnerColor = roundEndedByPenalty;
        roundWinner = winnerColor;
        state[`${winnerColor}Wins`]++;
        winnerText = `${state[`${winnerColor}Name`] || (winnerColor === "blue" ? "藍方" : "紅方")} (${winnerColor === "blue" ? "Blue" : "Red"}) wins Round ${state.currentRound} by penalty!`;
        logEvent(winnerText);
        roundEndedByPenalty = null; // Clear the flag
      } else {
        const blueDisplayName = state.blueName || "藍方";
        const redDisplayName = state.redName || "紅方";

        if (state.blueScore > state.redScore) {
          roundWinner = "blue";
          state.blueWins++;
          winnerText = `${blueDisplayName} (Blue) wins Round ${state.currentRound}`;
          logEvent(`${winnerText} [Score: ${state.blueScore} - ${state.redScore}]`);
        } else if (state.redScore > state.blueScore) {
          roundWinner = "red";
          state.redWins++;
          winnerText = `${redDisplayName} (Red) wins Round ${state.currentRound}`;
          logEvent(`${winnerText} [Score: ${state.blueScore} - ${state.redScore}]`);
        } else {
          // Tie score - Resolve by WT Superiority criteria
          updateSuperiorityLead();

          if (state.blueSupLead > state.redSupLead) {
            roundWinner = "blue";
            state.blueWins++;
            winnerText = `${blueDisplayName} (Blue) wins Round ${state.currentRound} by WT Superiority (優勢判定勝)!`;
            logEvent(`${winnerText} [Tied Score: ${state.blueScore}-${state.redScore}, Sup Lead: +${state.blueSupLead}]`);
          } else if (state.redSupLead > state.blueSupLead) {
            roundWinner = "red";
            state.redWins++;
            winnerText = `${redDisplayName} (Red) wins Round ${state.currentRound} by WT Superiority (優勢判定勝)!`;
            logEvent(`${winnerText} [Tied Score: ${state.blueScore}-${state.redScore}, Sup Lead: +${state.redSupLead}]`);
          } else {
            winnerText = `Round ${state.currentRound} is a dead TIE (平手且優勢判定相同). Please manually award the round win.`;
            logEvent(winnerText);
          }
        }
      }

      // Record round score
      if (!state.roundScores) {
        state.roundScores = [
          { blue: null, red: null, winner: null },
          { blue: null, red: null, winner: null },
          { blue: null, red: null, winner: null }
        ];
      }
      const rIdx = state.currentRound - 1;
      state.roundScores[rIdx] = {
        blue: state.blueScore,
        red: state.redScore,
        winner: roundWinner
      };
      
      // Check if match won
      if (state.blueWins >= 2 || state.redWins >= 2) {
        state.matchOver = true;
        const winner = state.blueWins >= 2 ? (state.blueName || '藍方') : (state.redName || '紅方');
        const color = state.blueWins >= 2 ? 'BLUE' : 'RED';
        logEvent(`MATCH OVER! Winner: ${winner} (${color})`);
      }
    }
    
    // If match is over, stop timer completely and do not run rest countdown
    if (state.matchOver || (state.scoringMode === "totalScore" && state.currentRound >= 3)) {
      state.matchOver = true;
      state.isRest = true;
      state.currentTime = 0;
      state.timerRunning = false;
      if (timerInterval) {
        clearInterval(timerInterval);
        timerInterval = null;
      }
      state.timerEndTime = null;
    } else {
      // Normal between-round rest
      state.isRest = true;
      state.currentTime = state.restDuration;
    }
  }
}

function adjustTimer(secs) {
  state.currentTime = Math.max(0, Math.round((state.currentTime + secs) * 10) / 10);
  if (state.timerRunning && state.timerEndTime) {
    state.timerEndTime += secs * 1000;
  }
  if (state.currentTime > 10) {
    state.tenSecWarned = false;
  }
  if (state.currentTime > 5) {
    state.restFiveSecWarned = false;
  }
  state.timestamp = Date.now();
  logEvent(`Timer adjusted by ${secs}s. New time: ${formatTime(state.currentTime)}`);
  renderControlDOM();
  broadcastState();
}

function applySettings(e) {
  if (e) e.preventDefault();
  
  state.matchId = document.getElementById("cfg-match-id").value;
  state.matchClass = document.getElementById("cfg-match-class").value;
  
  state.blueName = document.getElementById("cfg-blue-name").value;
  state.blueTeam = document.getElementById("cfg-blue-team").value;
  
  state.redName = document.getElementById("cfg-red-name").value;
  state.redTeam = document.getElementById("cfg-red-team").value;
  
  state.scoringMode = document.getElementById("cfg-score-mode").value;
  state.roundDuration = parseInt(document.getElementById("cfg-round-duration").value);
  state.restDuration = parseInt(document.getElementById("cfg-rest-duration").value);
  
  const maxGamjeomsEl = document.getElementById("cfg-max-gamjeoms");
  if (maxGamjeomsEl) state.maxGamjeoms = parseInt(maxGamjeomsEl.value) || 5;
  const ptgGapEl = document.getElementById("cfg-ptg-gap");
  if (ptgGapEl) state.ptgGap = parseInt(ptgGapEl.value) || 12;
  const autoPtgEl = document.getElementById("cfg-auto-ptg");
  if (autoPtgEl) state.autoPtg = autoPtgEl.checked;
  const autoPunEl = document.getElementById("cfg-auto-pun");
  if (autoPunEl) state.autoPun = autoPunEl.checked;
  
  const consensusWinEl = document.getElementById("cfg-consensus-window");
  if (consensusWinEl) state.consensusWindow = parseFloat(consensusWinEl.value);
  const minJudgesEl = document.getElementById("cfg-min-judges");
  if (minJudgesEl) state.minConsensusJudges = parseInt(minJudgesEl.value) || 1;
  const pointsHitEl = document.getElementById("cfg-points-hit");
  if (pointsHitEl) state.pointsPerHit = parseInt(pointsHitEl.value) || 2;
  const lockoutEl = document.getElementById("cfg-lockout-time");
  if (lockoutEl) state.pointLockoutTime = parseFloat(lockoutEl.value) || 1.5;
  
  const autoTestEl = document.getElementById("cfg-auto-device-test");
  if (autoTestEl) state.autoDeviceTest = autoTestEl.checked;
  
  // Custom Keyboard mappings
  state.keys.j1Blue = document.getElementById("cfg-key-j1b").value;
  state.keys.j1Red = document.getElementById("cfg-key-j1r").value;
  state.keys.j2Blue = document.getElementById("cfg-key-j2b").value;
  state.keys.j2Red = document.getElementById("cfg-key-j2r").value;
  state.keys.j3Blue = document.getElementById("cfg-key-j3b").value;
  state.keys.j3Red = document.getElementById("cfg-key-j3r").value;

  // If timer not running, update current clock
  if (!state.timerRunning && !state.isRest) {
    state.currentTime = state.roundDuration;
  }
  if (state.currentTime > 10) {
    state.tenSecWarned = false;
  }
  if (state.currentTime > 5) {
    state.restFiveSecWarned = false;
  }
  state.timestamp = Date.now();

  logEvent("Settings applied and synced.");
  renderControlDOM();
  broadcastState();
}

function resetMatchFully() {
  if (confirm("Are you sure you want to reset the entire match? This clears all scores, penalties, and wins!")) {
    state.blueScore = 0;
    state.blueGamjeom = 0;
    state.blueHits = 0;
    state.blueTurning = 0;
    state.blueHead = 0;
    state.blueSupLead = 0;
    state.blueReplay = 1;
    state.blueWins = 0;
    
    state.redScore = 0;
    state.redGamjeom = 0;
    state.redHits = 0;
    state.redTurning = 0;
    state.redHead = 0;
    state.redSupLead = 0;
    state.redReplay = 1;
    state.redWins = 0;
    
    state.currentRound = 1;
    state.currentTime = state.roundDuration;
    state.isRest = false;
    state.matchOver = false;
    state.tenSecWarned = false;
    state.restFiveSecWarned = false;
    state.blueJudgeHistory = [];
    state.redJudgeHistory = [];
    state.roundScores = [
      { blue: null, red: null, winner: null, code: null },
      { blue: null, red: null, winner: null, code: null },
      { blue: null, red: null, winner: null, code: null }
    ];
    state.earlyTerminationNotice = null;
    state.matchWinner = null;
    state.matchResultCode = null;
    if (state.timerRunning) {
      state.timerRunning = false;
      if (timerInterval) {
        clearInterval(timerInterval);
        timerInterval = null;
      }
    }
    state.timerEndTime = null;
    state.timestamp = Date.now();
    
    // Clear judge records for points 1, 2, 3, 4, 6
    judgePresses = {
      blue: {
        1: { 1: 0, 2: 0, 3: 0 },
        2: { 1: 0, 2: 0, 3: 0 },
        3: { 1: 0, 2: 0, 3: 0 },
        4: { 1: 0, 2: 0, 3: 0 },
        6: { 1: 0, 2: 0, 3: 0 }
      },
      red: {
        1: { 1: 0, 2: 0, 3: 0 },
        2: { 1: 0, 2: 0, 3: 0 },
        3: { 1: 0, 2: 0, 3: 0 },
        4: { 1: 0, 2: 0, 3: 0 },
        6: { 1: 0, 2: 0, 3: 0 }
      }
    };
    
    consumedPresses = {
      blue: {
        1: { 1: false, 2: false, 3: false },
        2: { 1: false, 2: false, 3: false },
        3: { 1: false, 2: false, 3: false },
        4: { 1: false, 2: false, 3: false },
        6: { 1: false, 2: false, 3: false }
      },
      red: {
        1: { 1: false, 2: false, 3: false },
        2: { 1: false, 2: false, 3: false },
        3: { 1: false, 2: false, 3: false },
        4: { 1: false, 2: false, 3: false },
        6: { 1: false, 2: false, 3: false }
      }
    };
    
    logEvent("Match fully reset.");
    if (state.autoDeviceTest) {
      startDeviceTest(1);
    }
    renderControlDOM();
    broadcastState();
  }
}

function forceEndPeriod() {
  if (state.timerRunning) {
    state.timerRunning = false;
    if (timerInterval) {
      clearInterval(timerInterval);
      timerInterval = null;
    }
  }
  state.timerEndTime = null;
  state.tenSecWarned = false;
  state.restFiveSecWarned = false;
  state.timestamp = Date.now();
  
  if (state.isRest) {
    // Skip Rest and start next round
    state.isRest = false;
    state.earlyTerminationNotice = null;
    state.currentRound++;
    state.currentTime = state.roundDuration;
    state.blueJudgeHistory = [];
    state.redJudgeHistory = [];
    
    // Reset round scores in Best of 3 mode
    if (state.scoringMode === "bestOf3") {
      state.blueScore = 0;
      state.blueGamjeom = 0;
      state.blueHits = 0;
      state.blueTurning = 0;
      state.blueHead = 0;
      state.blueSupLead = 0;
      state.redScore = 0;
      state.redGamjeom = 0;
      state.redHits = 0;
      state.redTurning = 0;
      state.redHead = 0;
      state.redSupLead = 0;
    }
    logEvent(`Skipped rest. Manually started Round ${state.currentRound}`);
    if (state.autoDeviceTest) {
      startDeviceTest(state.currentRound);
    }
  } else {
    // Force end current round
    state.currentTime = 0;
    broadcastSound("buzzer");
    handlePeriodEnd();
  }
  
  renderControlDOM();
  broadcastState();
}

function syncControlForm() {
  document.getElementById("cfg-match-id").value = state.matchId;
  document.getElementById("cfg-match-class").value = state.matchClass;
  
  document.getElementById("cfg-blue-name").value = state.blueName;
  document.getElementById("cfg-blue-team").value = state.blueTeam;
  
  document.getElementById("cfg-red-name").value = state.redName;
  document.getElementById("cfg-red-team").value = state.redTeam;
  
  document.getElementById("cfg-score-mode").value = state.scoringMode;
  document.getElementById("cfg-max-gamjeoms").value = state.maxGamjeoms;
  document.getElementById("cfg-round-duration").value = state.roundDuration;
  document.getElementById("cfg-rest-duration").value = state.restDuration;
  
  const consensusWinEl = document.getElementById("cfg-consensus-window");
  if (consensusWinEl) consensusWinEl.value = state.consensusWindow;
  const minJudgesEl = document.getElementById("cfg-min-judges");
  if (minJudgesEl) minJudgesEl.value = state.minConsensusJudges || 1;
  const pointsHitEl = document.getElementById("cfg-points-hit");
  if (pointsHitEl) pointsHitEl.value = state.pointsPerHit || 2;
  const lockoutEl = document.getElementById("cfg-lockout-time");
  if (lockoutEl) lockoutEl.value = state.pointLockoutTime || 1.5;

  document.getElementById("cfg-key-j1b").value = state.keys.j1Blue;
  document.getElementById("cfg-key-j1r").value = state.keys.j1Red;
  document.getElementById("cfg-key-j2b").value = state.keys.j2Blue;
  document.getElementById("cfg-key-j2r").value = state.keys.j2Red;
  document.getElementById("cfg-key-j3b").value = state.keys.j3Blue;
  document.getElementById("cfg-key-j3r").value = state.keys.j3Red;

  const autoTestEl = document.getElementById("cfg-auto-device-test");
  if (autoTestEl) autoTestEl.checked = state.autoDeviceTest !== false;

  const ptgGapEl = document.getElementById("cfg-ptg-gap");
  if (ptgGapEl) ptgGapEl.value = state.ptgGap || 12;
  const autoPtgEl = document.getElementById("cfg-auto-ptg");
  if (autoPtgEl) autoPtgEl.checked = state.autoPtg !== false;
  const autoPunEl = document.getElementById("cfg-auto-pun");
  if (autoPunEl) autoPunEl.checked = state.autoPun !== false;
}

function renderControlDOM() {
  // Center Control Display
  document.getElementById("ctrl-match-badge").textContent = state.matchId 
    ? `${state.matchId} - R${state.currentRound} ${state.isRest ? 'REST' : 'MATCH'}`
    : `R${state.currentRound} ${state.isRest ? 'REST' : 'MATCH'}`;
  // Only update control timer text if timer is NOT currently running.
  // When running, startControlTimer handles smooth updates without stale time overwrite.
  if (!state.timerRunning) {
    const timerElem = document.getElementById("ctrl-timer-time");
    if (timerElem) {
      if (state.earlyTerminationNotice && state.earlyTerminationNotice.code) {
        timerElem.textContent = state.earlyTerminationNotice.code;
      } else {
        timerElem.textContent = formatTime(state.currentTime);
      }
    }
  }
  
  // Active Timer Play Button Label
  const toggleBtn = document.getElementById("btn-timer-toggle");
  if (state.timerRunning) {
    toggleBtn.textContent = "PAUSE (Space)";
    toggleBtn.className = "btn-primary btn-timer-play timer-running";
  } else {
    toggleBtn.textContent = "START (Space)";
    toggleBtn.className = "btn-primary btn-timer-play";
  }

  // Next Round / End Round button text
  const nextBtn = document.getElementById("btn-next-round");
  if (state.isRest) {
    nextBtn.textContent = "跳過休息 / 開始下一局 (Skip Rest)";
  } else {
    nextBtn.textContent = "強制結束本局 (End Round)";
  }

  // Competitor Card details
  document.getElementById("ctrl-blue-card-title").textContent = state.blueName || "藍方";
  document.getElementById("ctrl-blue-card-sub").textContent = state.blueTeam || "";
  document.getElementById("ctrl-blue-score-val").textContent = state.blueScore;
  document.getElementById("ctrl-blue-gamjeom-val").textContent = state.blueGamjeom;
  document.getElementById("ctrl-blue-hits-val").textContent = state.blueHits;
  document.getElementById("ctrl-blue-wins-val").textContent = state.blueWins;
  const blueTurningElem = document.getElementById("ctrl-blue-turning-val");
  if (blueTurningElem) blueTurningElem.textContent = state.blueTurning || 0;
  const blueSupLeadElem = document.getElementById("ctrl-blue-suplead-val");
  if (blueSupLeadElem) blueSupLeadElem.textContent = state.blueSupLead || 0;

  document.getElementById("ctrl-red-card-title").textContent = state.redName || "紅方";
  document.getElementById("ctrl-red-card-sub").textContent = state.redTeam || "";
  document.getElementById("ctrl-red-score-val").textContent = state.redScore;
  document.getElementById("ctrl-red-gamjeom-val").textContent = state.redGamjeom;
  document.getElementById("ctrl-red-hits-val").textContent = state.redHits;
  document.getElementById("ctrl-red-wins-val").textContent = state.redWins;
  const redTurningElem = document.getElementById("ctrl-red-turning-val");
  if (redTurningElem) redTurningElem.textContent = state.redTurning || 0;
  const redSupLeadElem = document.getElementById("ctrl-red-suplead-val");
  if (redSupLeadElem) redSupLeadElem.textContent = state.redSupLead || 0;

  // Keyboard mapping descriptions
  document.getElementById("lbl-j1b-map").textContent = state.keys.j1Blue.toUpperCase();
  document.getElementById("lbl-j1r-map").textContent = state.keys.j1Red.toUpperCase();
  document.getElementById("lbl-j2b-map").textContent = state.keys.j2Blue.toUpperCase();
  document.getElementById("lbl-j2r-map").textContent = state.keys.j2Red.toUpperCase();
  document.getElementById("lbl-j3b-map").textContent = state.keys.j3Blue.toUpperCase();
  document.getElementById("lbl-j3r-map").textContent = state.keys.j3Red.toUpperCase();

  // Render Sub-Round breakdown in Control Panel as well
  renderRoundHistoryDOM();
  renderIncidentTimerDOM();

  // Early termination notice bar in control panel
  const noticeBar = document.getElementById("ctrl-early-notice-bar");
  const noticeBadge = document.getElementById("ctrl-early-notice-badge");
  const noticeText = document.getElementById("ctrl-early-notice-text");

  if (state.earlyTerminationNotice) {
    const notice = state.earlyTerminationNotice;
    const winnerColor = notice.winner;
    const winnerDisplayName = state[`${winnerColor}Name`] || (winnerColor === "blue" ? "藍方" : "紅方");
    if (noticeBar) noticeBar.style.display = "flex";
    if (noticeBadge) noticeBadge.textContent = notice.code || "WIN";
    if (noticeText) {
      noticeText.textContent = `${winnerDisplayName} (${winnerColor.toUpperCase()}) ${notice.label} - ${notice.scope === "match" || state.matchOver ? "整場比賽獲勝" : `第 ${notice.round || state.currentRound} 局勝出`}`;
    }
  } else {
    if (noticeBar) noticeBar.style.display = "none";
  }
}

function setupAdjustmentButtons() {
  const sides = ["blue", "red"];
  const stats = ["score", "gamjeom", "hits", "turning", "wins"];
  
  sides.forEach(color => {
    stats.forEach(stat => {
      const plusBtn = document.getElementById(`btn-${color}-${stat}-plus`);
      const minusBtn = document.getElementById(`btn-${color}-${stat}-minus`);

      if (plusBtn) {
        plusBtn.onclick = () => {
          if (stat === "gamjeom") {
            state[`${color}Gamjeom`]++;
            // Gam-jeom rule: Adds 1 point to opponent score
            const opponent = color === "blue" ? "red" : "blue";
            state[`${opponent}Score`]++;
            
            logEvent(`Gam-jeom penalty to ${color.toUpperCase()}. Opponent ${opponent.toUpperCase()} +1 point. Total Gam-jeom: ${state[`${color}Gamjeom`]}`);
            broadcastSound("gamjeom");
            updateSuperiorityLead();
            renderControlDOM();
            broadcastState();
            checkAutoEarlyTermination();
            return;
          } else {
            state[`${color}${capitalizeFirst(stat)}`]++;
            logEvent(`Manual adjust: ${color.toUpperCase()} ${stat} +1`);
            if (stat === "wins") {
              state.matchOver = state.scoringMode === "bestOf3" && (state.blueWins >= 2 || state.redWins >= 2);
            }
            updateSuperiorityLead();
            renderControlDOM();
            broadcastState();
            if (stat === "score") {
              broadcastSound("point", 1);
              checkAutoEarlyTermination();
            }
            return;
          }
        };
      }
      
      if (minusBtn) {
        minusBtn.onclick = () => {
          if (stat === "gamjeom") {
            if (state[`${color}Gamjeom`] > 0) {
              state[`${color}Gamjeom`]--;
              // Remove the point added to opponent as well
              const opponent = color === "blue" ? "red" : "blue";
              if (state[`${opponent}Score`] > 0) {
                state[`${opponent}Score`]--;
              }
              logEvent(`Manual adjust: Removed Gam-jeom penalty from ${color.toUpperCase()}. Opponent ${opponent.toUpperCase()} -1 point.`);
            }
          } else {
            if (state[`${color}${capitalizeFirst(stat)}`] > 0) {
              state[`${color}${capitalizeFirst(stat)}`]--;
              logEvent(`Manual adjust: ${color.toUpperCase()} ${stat} -1`);
              if (stat === "wins") {
                state.matchOver = state.scoringMode === "bestOf3" && (state.blueWins >= 2 || state.redWins >= 2);
              }
            }
          }
          updateSuperiorityLead();
          renderControlDOM();
          broadcastState();
        };
      }
    });
  });
}

function capitalizeFirst(string) {
  return string.charAt(0).toUpperCase() + string.slice(1);
}

// Window load route trigger
window.addEventListener("DOMContentLoaded", route);
window.addEventListener("hashchange", route);
window.addEventListener("click", () => {
  // Some browsers block AudioContext from starting without a user gesture.
  // These listeners safely initialize on the first interaction in either window.
  initAudio();
});
window.addEventListener("keydown", () => {
  initAudio();
});
window.addEventListener("touchstart", () => {
  initAudio();
}, { passive: true });
