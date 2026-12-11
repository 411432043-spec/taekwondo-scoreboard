const express = require('express');
const path = require('path');
const app = express();
const port = process.env.PORT || 8080;

app.use(express.json());
app.use(express.static(path.join(__dirname)));

let pendingPresses = [];
let matchState = null; // Global state store on the cloud server (Kyorugi)

// Poomsae global state & judge submissions store
let poomsaeState = null;
let poomsaeSessionId = Date.now().toString();
let poomsaeJudges = {}; // { "1": { judge: 1, sessionId, accuracy, presSpeed, presRhythm, presEnergy, presentation, total, minorCount, majorCount, submitted, lastSeen }, ... }

// Return the hostname/IP of the server to clients
app.get('/api/ip', (req, res) => {
  res.send(req.headers.host);
});

// ==========================================================================
// Kyorugi (對打) Endpoints
// ==========================================================================
// Helper: determine whether Kyorugi judge presses are currently accepted
function isKyorugiScoringAllowed(st) {
  if (!st) return false;
  if (st.deviceTest && st.deviceTest.active) return true;
  return Boolean(st.timerRunning && !st.isRest && !st.matchOver);
}

// Endpoint for mobile devices to submit referee presses
app.get('/api/press', (req, res) => {
  const { judge, color, points } = req.query;
  if (matchState && !isKyorugiScoringAllowed(matchState)) {
    return res.send('paused');
  }
  if (judge && color) {
    pendingPresses.push(`${judge}:${color}:${points || 2}`);
  }
  res.send('ok');
});

// Endpoint for scoreboard console to poll referee presses
app.get('/api/poll', (req, res) => {
  const presses = [...pendingPresses];
  pendingPresses = [];
  res.json(presses);
});

// Save the latest scoreboard state on the server
app.post('/api/state', (req, res) => {
  matchState = req.body;
  // Drop any queued presses whenever scoring is paused/stopped (outside device test)
  if (matchState && !isKyorugiScoringAllowed(matchState)) {
    pendingPresses = [];
  }
  res.send('ok');
});

// Retrieve the latest scoreboard state from the server
app.get('/api/state', (req, res) => {
  res.json(matchState);
});

// ==========================================================================
// Poomsae (品勢) Endpoints
// ==========================================================================
// Save the latest Poomsae state on the server
app.post('/api/poomsae/state', (req, res) => {
  poomsaeState = req.body;
  if (poomsaeState && poomsaeState.sessionId && poomsaeState.sessionId !== poomsaeSessionId) {
    poomsaeSessionId = poomsaeState.sessionId;
  }
  res.send('ok');
});

// Retrieve the latest Poomsae state from the server
app.get('/api/poomsae/state', (req, res) => {
  res.json(poomsaeState);
});

// Mobile judge submits or updates live scoring / heartbeat
app.post('/api/poomsae/judge', (req, res) => {
  const payload = req.body || {};
  const judgeNum = String(payload.judge || '');
  if (!judgeNum) {
    return res.status(400).json({ error: 'Missing judge number' });
  }
  // Ignore stale submissions from an older session
  if (payload.sessionId && payload.sessionId !== poomsaeSessionId) {
    return res.json({ ok: false, stale: true, sessionId: poomsaeSessionId });
  }
  poomsaeJudges[judgeNum] = {
    judge: parseInt(judgeNum, 10),
    sessionId: poomsaeSessionId,
    accuracy: typeof payload.accuracy === 'number' ? payload.accuracy : 4.0,
    presSpeed: typeof payload.presSpeed === 'number' ? payload.presSpeed : 1.5,
    presRhythm: typeof payload.presRhythm === 'number' ? payload.presRhythm : 1.5,
    presEnergy: typeof payload.presEnergy === 'number' ? payload.presEnergy : 1.5,
    presentation: typeof payload.presentation === 'number' ? payload.presentation : 4.5,
    total: typeof payload.total === 'number' ? payload.total : 8.5,
    minorCount: payload.minorCount || 0,
    majorCount: payload.majorCount || 0,
    status: payload.status || (payload.submitted ? 'submitted' : 'scoring'),
    submitted: Boolean(payload.submitted),
    lastSeen: Date.now()
  };
  res.json({ ok: true, sessionId: poomsaeSessionId });
});

// Operator console polls all judge scores & connection status
app.get('/api/poomsae/judges', (req, res) => {
  res.json({
    sessionId: poomsaeSessionId,
    judges: poomsaeJudges
  });
});

// Operator console resets all judges for a new routine / athlete
app.post('/api/poomsae/reset-judges', (req, res) => {
  const newSession = (req.body && req.body.sessionId) ? String(req.body.sessionId) : Date.now().toString();
  poomsaeSessionId = newSession;
  poomsaeJudges = {};
  res.json({ ok: true, sessionId: poomsaeSessionId });
});

app.listen(port, () => {
  console.log(`Taekwondo Scoreboard Server running on port ${port}`);
});
