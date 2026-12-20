const IKON_CLIENT_BUILD = "IKON-BB-25P-ROUND5-REJOIN-LEADERBOARD-2026-12-20-01";
const API_URL = "https://script.google.com/macros/s/AKfycbyN-l-WMJ4s1OO_JF9ex1msnpLpkzvUZfYjDXm-F4PIDttwgdIJsH8Ev05eCPx-e0en7A/exec";
const $ = id => document.getElementById(id);
let room = "";
let team = "";
let playerName = "";
let regNo = "";
let state = null;
let serverTimeOffset = 0;
let poller = null;
let ticker = null;
let refreshInFlight = false;
let readySentKey = "";
let renderedStartAt = 0;
let answered = {};
let renderedRound = "";
let renderedTaskSignature = "";
// Round 4 riddle challenge: one option can be selected, then submitted.
let riddleSelections = {};
let quizSelections = {};
let logoSelections = {};
let puzzleStates = {};

let playerId = "";
let heartbeatTimer = null;
let focusViolationTimer = null;
let violationOverlay = null;
let terminatedLocally = false;
console.info("IKON Brain Battle client build:", IKON_CLIENT_BUILD);

function getOrCreatePlayerId(regNo) {
  const key = "ikonBrainBattlePlayerId_" + regNo;
  let id = localStorage.getItem(key);

  if (!id) {
    id = crypto.randomUUID
      ? crypto.randomUUID()
      : "p" + Date.now() + "_" + Math.random().toString(36).slice(2);

    localStorage.setItem(key, id);
  }

  return id;
}


/* =========================
   SCREEN MANAGEMENT
========================= */

function screen(id) {
  ["home", "team", "result"].forEach(x => {
    const el = $(x);
    if (el) el.classList.toggle("hidden", x !== id);
  });
  if (id === "result") widenLeaderboardLayout();
}

/* Widen only the result/leaderboard view; leave login and game screens unchanged. */
function widenLeaderboardLayout() {
  const result = $("result");
  if (!result) return;

  // Find the constrained page wrapper around the result panel.
  let node = result.parentElement;
  let widened = false;
  while (node && node !== document.body && node !== document.documentElement) {
    const rect = node.getBoundingClientRect();
    const css = window.getComputedStyle(node);
    const maxWidth = parseFloat(css.maxWidth);
    if (!widened && (rect.width < window.innerWidth * 0.92 ||
        (Number.isFinite(maxWidth) && maxWidth < window.innerWidth * 0.92))) {
      node.style.setProperty("width", "96vw", "important");
      node.style.setProperty("max-width", "1800px", "important");
      node.style.setProperty("margin-left", "auto", "important");
      node.style.setProperty("margin-right", "auto", "important");
      widened = true;
    }
    node = node.parentElement;
  }

  // Keep both team cards side-by-side and make every score column visible.
  let style = document.getElementById("ikonLeaderboardWideStyles");
  if (!style) {
    style = document.createElement("style");
    style.id = "ikonLeaderboardWideStyles";
    style.textContent = `
      #dynamicMembers { width:100% !important; max-width:none !important; grid-template-columns:repeat(2,minmax(0,1fr)) !important; gap:16px !important; }
      #dynamicMembers .members-card { min-width:0 !important; width:100% !important; max-width:none !important; }
      #dynamicMembers .member-table-wrap { width:100% !important; overflow-x:visible !important; }
      #dynamicMembers .member-table { width:100% !important; min-width:0 !important; table-layout:fixed !important; border-collapse:collapse !important; }
      #dynamicMembers .member-table th, #dynamicMembers .member-table td { padding:8px 5px !important; white-space:nowrap !important; font-size:11px !important; }
      #dynamicMembers .member-table th:nth-child(2), #dynamicMembers .member-table td:nth-child(2) { width:22% !important; white-space:normal !important; }
      #dynamicMembers .member-table th:nth-child(3), #dynamicMembers .member-table td:nth-child(3) { width:16% !important; }
      #dynamicMembers .member-table th:first-child, #dynamicMembers .member-table td:first-child { width:9% !important; }
      @media (max-width: 900px) {
        #dynamicMembers { grid-template-columns:1fr !important; }
        #dynamicMembers .member-table-wrap { overflow-x:auto !important; }
        #dynamicMembers .member-table { min-width:760px !important; }
      }
    `;
    document.head.appendChild(style);
  }
}


/* =========================
   SAFE HTML
========================= */

function safe(v) {
  return String(v ?? "").replace(/[&<>"']/g, c => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  }[c]));
}


/* =========================
   API CONNECTION
========================= */

function api(action, data = {}) {
  // joinPlayer is idempotent on the server (same RegNo resumes the same row),
  // so a failed JSONP transport can safely be retried without creating duplicates.
  const maxAttempts = action === "joinPlayer" ? 5 : 1;

  return new Promise((resolve, reject) => {
    let attempt = 0;

    const run = () => {
      attempt++;
      const cb = "ikon_cb_" + Date.now() + "_" + Math.random().toString(36).slice(2);
      const script = document.createElement("script");
      let settled = false;

      const timer = setTimeout(() => {
        finishError(new Error("Server is busy. Your saved answer/session is retained; retry will not add duplicate marks."), action === "joinPlayer");
      }, 65000);

      function cleanup() {
        clearTimeout(timer);
        script.onerror = null;
        delete window[cb];
        if (script.parentNode) script.parentNode.removeChild(script);
      }

      function finishError(err, retryable = false) {
        if (settled) return;
        settled = true;
        cleanup();
        if (retryable && attempt < maxAttempts) {
          setTimeout(run, attempt * 900);
        } else {
          reject(err);
        }
      }

      window[cb] = r => {
        if (settled) return;
        settled = true;
        cleanup();
        if (r && r.ok) resolve(r.data);
        else reject(Error((r && r.error) || "Request failed"));
      };

      script.onerror = () => {
        finishError(
          new Error("Game server connection failed after " + attempt + " attempt(s). Check the server deployment or network."),
          action === "joinPlayer"
        );
      };

      try {
        const endpoint = new URL(API_URL);
        endpoint.search = "";
        endpoint.hash = "";
        endpoint.searchParams.set("action", action);
        endpoint.searchParams.set("callback", cb);
        endpoint.searchParams.set("payload", JSON.stringify(data));
        endpoint.searchParams.set("_", String(Date.now()) + "_" + attempt);
        script.src = endpoint.toString();
        document.head.appendChild(script);
      } catch (err) {
        finishError(err, false);
      }
    };

    run();
  });
}

/* =========================
   STUDENT LOGIN
========================= */


async function join() {
  try {
    regNo = $("reg").value.trim().toUpperCase();

    if (!regNo) {
      throw Error("Please enter your Registration Number.");
    }

    // Get the saved ID or create one before sending the request.
    playerId = getOrCreatePlayerId(regNo);

    $("joinBtn").disabled = true;
    $("loginMessage").textContent = "Joining current battle…";

    const d = await api("joinPlayer", {
      regNo: regNo,
      playerId: playerId
    });

    // Server may return the old ID when resuming an existing entry.
    room = d.room;
    team = d.team;
    playerName = d.playerName;
    playerId = d.playerId || playerId;

    // Save the server-confirmed ID for the next login.
    localStorage.setItem(
      "ikonBrainBattlePlayerId_" + regNo,
      playerId
    );

    $("teamName").textContent =
      "🏁 " + (d.teamName || ("TEAM " + team)) + " • " + playerName;

    $("teamTitle").textContent =
      d.resumed
        ? "Welcome back! Rejoined your current battle."
        : "You joined successfully. Wait for all players, then teacher will start Round 1.";

    $("loginMessage").textContent = "";

    terminatedLocally = false;
    screen("team");
    // Stagger first state reads across clients to avoid a login-time request burst.
    setTimeout(() => { if (room && playerId) startPolling(); }, Math.floor(Math.random() * 2500));
    startHeartbeat();

  } catch (e) {
    $("loginMessage").textContent = e.message;
    $("joinBtn").disabled = false;
  }
}



/* =========================
   POLLING
========================= */

function startPolling() {
  if (poller) clearTimeout(poller);
  if (ticker) clearInterval(ticker);
  refresh();
  const scheduleNextPoll = () => {
    poller = setTimeout(async () => {
      if (!refreshInFlight) await refresh();
      scheduleNextPoll();
    }, state?.tieBreaker?.active && !Number(state.roundStartedAt || 0)
      ? 1000 + Math.floor(Math.random() * 300)
      : 10000 + Math.floor(Math.random() * 4000));
  };
  scheduleNextPoll();
  ticker = setInterval(renderTimer, 250);
}


async function refresh() {
  if (refreshInFlight) return;
  refreshInFlight = true;
  try {
    const requestStartedAt = Date.now();

    state = await api("getState", { room, team, regNo, playerId });

    const visibleRound = state.rounds?.[Number(state.currentRound ?? -1)];
    if (Number(state.currentRound) >= 0 && (!visibleRound || !Array.isArray(visibleRound.tasks) || !visibleRound.tasks.length)) {
      const message = "Server returned no questions for Team " + (state.resolvedTeam || team) + ", Round " + (Number(state.currentRound) + 1) + ". Counts: " + JSON.stringify(state.questionCounts || []);
      $("tasks").innerHTML = `<article class="task task-premium"><h3>Question data missing at server</h3><p>${safe(message)}</p></article>`;
      return;
    }

    const responseReceivedAt = Date.now();

    if (
      state.serverNow !== undefined &&
      Number.isFinite(Number(state.serverNow))
    ) {
      const clientMidpoint =
        (requestStartedAt + responseReceivedAt) / 2;

      serverTimeOffset =
        Number(state.serverNow) - clientMidpoint;
    }

    $("connection").textContent = "● Connected";

    render();
    renderTimer();

  } catch (e) {
    $("connection").textContent = "● Server error";
    // Preserve the live question and all local selections during transient
    // Apps Script lock contention/network errors. The next poll will recover.
    if ($("feedback")) $("feedback").textContent = "Connection delayed — your current question and selections are kept. Reconnecting automatically…";
    console.warn("Transient state poll failure:", e);
  } finally {
    refreshInFlight = false;
  }
}



function startHeartbeat(){
  if(heartbeatTimer) clearInterval(heartbeatTimer);
  const beat=()=>{if(!room||!regNo||!playerId||terminatedLocally)return;api("heartbeat",{room,regNo,playerId}).catch(e=>console.warn("heartbeat",e));};
  beat(); heartbeatTimer=setInterval(beat,60000);
}
function showViolationWarning(){
  if(terminatedLocally||!room||focusViolationTimer||!state||Number(state.currentRound)<0||state.finished)return;
  const overlay=document.createElement("div");overlay.id="focusWarning";overlay.style.cssText="position:fixed;inset:0;z-index:99999;background:#06101eeF;display:grid;place-items:center;padding:24px;color:#fff;text-align:center;font-family:Arial";
  overlay.innerHTML=`<div style="max-width:440px;background:#14243a;border:1px solid #edc66d;border-radius:18px;padding:28px"><h2 style="color:#edc66d">⚠ Return to the Battle!</h2><p>Tab/app switch detected. Return to the battle. Your session and saved progress will remain available.</p></div>`;document.body.appendChild(overlay);violationOverlay=overlay;
  const el=$("focusCount"); if(el) el.textContent=""; 
  // Temporary focus loss is not a termination event. The player can return
  // to the same session; server-side reconnect handling remains authoritative.
  focusViolationTimer=setTimeout(()=>{focusViolationTimer=null;},60000);
}
function cancelViolationWarning(){if(focusViolationTimer){clearTimeout(focusViolationTimer);clearInterval(focusViolationTimer);focusViolationTimer=null;}if(violationOverlay){violationOverlay.remove();violationOverlay=null;}}
// Focus/visibility changes are intentionally not treated as violations.
// Mobile notification shade, incoming calls, browser tab switches and OS
// app suspension must never end a player's quiz session.
document.addEventListener("visibilitychange",()=>{if(!document.hidden)cancelViolationWarning();});
window.addEventListener("focus",()=>cancelViolationWarning());

/* =========================
   CURRENT ROUND IDENTIFIER
========================= */

function getRoundKey() {
  if (state?.tieBreaker?.active) {
    return "TIE_BREAKER_" +
      Number(state.tieBreaker.questionIndex || 0);
  }

  return "NORMAL_" + Number(state?.currentRound ?? -1);
}


/* =========================
   MAIN RENDER
========================= */

function render() {
  if (!state) return;

  const idx = Number(state.currentRound ?? -1);
  const rounds = state.rounds || [];

  const scores = state.scores || {};

  $("teamScore").textContent = scores[team] || 0;

  if (state.finished) {
    showFinal();
    return;
  }

  if (idx < 0) {
    $("teamTitle").textContent =
      "Waiting for teacher to start Round 1…";

    $("tasks").innerHTML =
      "<p class='waiting'>You are in. The teacher will start Round 1 using Control B8 after all active members join.</p>";

    return;
  }

  const isTieBreaker =
    state.tieBreaker?.active === true || state.tieBreaker?.phase === "RESULT";

  const r = rounds[idx];

  if (isTieBreaker && state.tieBreaker?.phase === "RESULT") {
    const remaining = Math.max(0, Math.ceil((Number(state.tieBreaker.resultUntil || 0) - (Date.now() + serverTimeOffset)) / 1000));
    const winnerCode = state.tieBreaker.winner || state.winner || "";
    const winnerName = winnerCode ? (state.teams?.[winnerCode]?.name || winnerCode) : "";
    $("teamTitle").textContent = "⚡ TIE BREAKER RESULT";
    $("tasks").innerHTML = `<article class="task task-premium"><h2>⚡ ${winnerCode ? "TIE BREAKER WINNER" : "MATCH DRAW"}</h2><h3>${safe(winnerName || "No winner")}</h3><p>${safe(state.tieBreaker.message || "Tie result declared.")}</p><p>Final leaderboard will open in ${remaining} seconds…</p></article>`;
    $("feedback").textContent = "Tie result announced. Final leaderboard will open shortly.";
    return;
  }

  if (isTieBreaker && state.tieBreaker?.phase === "COUNTDOWN") {
    $("teamTitle").textContent = "⚡ TIE BREAKER LOADING";
    $("tasks").innerHTML = "<article class='task task-premium'><h2>⚡ Tie Breaker Loading</h2><p>Both teams will receive the same question. Please wait…</p></article>";
    return;
  }

  if (!r) {
    $("teamTitle").textContent = "Round data is not available";
    $("tasks").innerHTML = `<article class="task task-premium"><h3>Round ${idx + 1} data could not be loaded.</h3><p>Please ask the teacher to verify this team's Quiz Set ID in Control!B12/B13 and the matching RoundNo rows in Quiz Sets.</p></article>`;
    return;
  }

  if (isTieBreaker) {
    const questionNumber =
      Number(state.tieBreaker.questionIndex || 0) + 1;

    $("teamTitle").textContent =
      "⚡ SUDDEN DEATH • TIE BREAKER QUESTION " +
      questionNumber;
  } else {
    $("teamTitle").textContent =
      `ROUND ${idx + 1}: ${r.title}`;
  }

  const currentKey = getRoundKey();
  const taskList = Array.isArray(r.tasks) ? r.tasks : [];
  // Include task content in the key. This forces a re-render if the server
  // delivers the round header first and the actual Quiz Sets data afterwards.
  const taskSignature = JSON.stringify(taskList.map(t => ({
    taskNo: t.taskNo, type: t.type, prompt: t.prompt, imageUrl: t.imageUrl,
    options: t.options, gridSize: t.gridSize, previewSec: t.previewSec
  })));
  const shouldRenderTasks = renderedRound !== currentKey || renderedTaskSignature !== taskSignature;

  if (shouldRenderTasks) {
    const newRound = renderedRound !== currentKey;
    renderedRound = currentKey;
    renderedTaskSignature = taskSignature;
    if (newRound) {
      answered = {};
      riddleSelections = {};
      quizSelections = {};
      logoSelections = {};
      clearPuzzleStates();
      renderedStartAt = 0;
    }
    if (!taskList.length) {
      $("tasks").innerHTML = `<article class="task task-premium"><h3>No tasks found for Round ${Number(r.roundNo || idx + 1)}.</h3><p>Questions are loaded only from the selected team's Quiz Set. Check that Control!B12/B13 points to a SetID having active Quiz Sets rows for RoundNo ${Number(r.roundNo || idx + 1)}.</p></article>`;
    } else {
      try { renderTasks(r); }
      catch (err) {
        console.error("Task rendering failed", err);
        $("tasks").innerHTML = `<article class="task task-premium"><h3>Question display error</h3><p>${safe(err.message || err)}</p></article>`;
      }
    }
    if (taskList.length) announceQuestionDisplayed(r, currentKey);
  }

  const liveStartAt = Number(state.roundStartedAt || 0);
  if (liveStartAt > 0 && renderedStartAt !== liveStartAt) {
    renderedStartAt = liveStartAt;
    clearPuzzleStates();
    if (taskList.length) renderTasks(r);
  }

  const questionArea = $("tasks");
  if (questionArea) questionArea.classList.toggle("question-waiting", !Number(state.roundStartedAt || 0));
  if (!Number(state.roundStartedAt || 0)) {
    $("feedback").textContent = "Loading question on all player screens… Timer will start when everyone is ready.";
    $("teamTimer").textContent = "WAIT";
    $("teamProgress").style.width = "0%";
  }

  if (
    isTieBreaker &&
    Array.isArray(state.tieBreaker.answeredTeams) &&
    state.tieBreaker.answeredTeams.includes(team)
  ) {
    $("feedback").textContent =
      "Your team has submitted its answer. Waiting for the other team…";

    document.querySelectorAll(
      "#tasks button, #tasks input"
    ).forEach(x => x.disabled = true);
  }

  if (Number(state.round5AllCompletedAt || 0) > 0 && Number(r.roundNo) === 5) {
    const remaining = Math.max(0, 90 - Math.floor((Date.now() + serverTimeOffset - Number(state.round5AllCompletedAt)) / 1000));
    $("feedback").textContent = "All players completed the image puzzle. Final leaderboard will appear in " + remaining + " seconds…";
  }

  if (state.roundOver) {
    $("feedback").textContent =
      "Round complete. Waiting for next round…";
  }
}


function announceQuestionDisplayed(r, currentKey) {
  const version = Number(state?.questionVersion || 0);
  const key = `${room}:${version}:${currentKey}`;
  if (readySentKey === key || Number(state?.roundStartedAt || 0) > 0) return;
  readySentKey = key;
  const area = $("tasks");
  const images = area ? Array.from(area.querySelectorAll("img")) : [];
  const loaded = images.map(img => {
    if (img.complete) return Promise.resolve();
    return new Promise(resolve => {
      img.addEventListener("load", resolve, { once: true });
      img.addEventListener("error", resolve, { once: true });
    });
  });
  Promise.all(loaded).then(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    .then(() => api("ackQuestionReady", { room, regNo, playerId, questionVersion: version }))
    .then(result => {
      if (result?.retry) {
        setTimeout(() => api("ackQuestionReady", { room, regNo, playerId, questionVersion: version })
          .then(next => { if (next?.started && state && Number(state.questionVersion || 0) === version) { state.roundStartedAt = Number(next.roundStartedAt || Date.now()); state.roundPreviewStartedAt = Number(next.roundPreviewStartedAt || 0); state.questionReadyAt = Number(state.questionReadyAt || Date.now()); render(); renderTimer(); } })
          .catch(error => console.warn("Question-ready retry", error)), 1200);
      }
      if (result?.started && state && Number(state.questionVersion || 0) === version) {
        state.roundStartedAt = Number(result.roundStartedAt || Date.now());
        state.roundPreviewStartedAt = Number(result.roundPreviewStartedAt || 0);
        state.questionReadyAt = Number(state.questionReadyAt || Date.now());
        render();
        renderTimer();
      }
    })
    .catch(error => { readySentKey = ""; console.warn("Question ready acknowledgement", error); });
}

/* =========================
   RENDER TASKS
========================= */

// Stable per-player question order. The same question bank is used for the
// round, but every registration number gets its own deterministic shuffle.
// Including room/team/round keeps orders independent between battles and rounds,
// while refresh/rejoin preserves the player's order for the active round.
function playerQuestionOrder(tasks, roundNo) {
  const list = Array.isArray(tasks) ? tasks.slice() : [];
  if (list.length < 2) return list;

  const seedText = `${room}|${team}|${regNo}|${Number(roundNo)}`;
  let seed = 2166136261;
  for (let i = 0; i < seedText.length; i++) {
    seed ^= seedText.charCodeAt(i);
    seed = Math.imul(seed, 16777619);
  }

  // Mulberry32 seeded PRNG: reproducible across refreshes for this player.
  let randomState = seed >>> 0;
  const random = () => {
    randomState += 0x6D2B79F5;
    let t = randomState;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}

function renderTasks(r) {
  const area = $("tasks");
  if (!area) throw new Error("Page par #tasks container nahi mila.");
  if (!r || !Array.isArray(r.tasks) || !r.tasks.length) {
    area.innerHTML = `<article class="task task-premium"><h3>Is round ke questions nahi mile.</h3><p>Quiz Sets sheet me selected SetID aur RoundNo check karein.</p></article>`;
    return;
  }

  const isRiddleRound =
    Number(r.roundNo) === 4 ||
    String(r.type || "").toUpperCase() === "RIDDLE";

  // Keep the server's taskNo attached to each question. Visual position is
  // randomized per player; scoring and duplicate-submit checks still use taskNo.
  const playerTasks = playerQuestionOrder(r.tasks || [], r.roundNo);

  area.innerHTML = playerTasks
    .map((t, i) => taskHTML(t, i, isRiddleRound))
    .join("");

  playerTasks.forEach((t, i) => {

    // ROUND 4 MCQ: students may change selection until final submit.
    if (isRiddleRound) {
      const optionButtons = area.querySelectorAll(`[data-riddle-option="${i}"]`);
      const submitButton = area.querySelector(`[data-riddle-submit="${i}"]`);

      optionButtons.forEach(btn => {
        btn.addEventListener("click", () => {
          if (answered[i]) return;
          riddleSelections[i] = btn.dataset.answer;
          optionButtons.forEach(option => {
            option.classList.toggle("selected", option === btn);
            option.setAttribute("aria-pressed", option === btn ? "true" : "false");
          });
          if (submitButton) submitButton.disabled = false;
          $("feedback").textContent = "Answer selected. You can change it before submitting.";
        });
      });

      if (submitButton) {
        submitButton.disabled = true;
        submitButton.addEventListener("click", () => {
          if (riddleSelections[i] === undefined) {
            $("feedback").textContent = "Please select one option first.";
            return;
          }
          send(i, t.taskNo, riddleSelections[i]);
        });
      }
      return;
    }

    // ROUND 5: IMAGE SHUFFLE PUZZLE.
    if (String(t.type).toUpperCase() === "PUZZLE") {
      setupPuzzleTask(t, i);
      return;
    }

    // NORMAL QUIZ MCQ: selection is editable until SUBMIT ANSWER.
    if (String(t.type).toUpperCase() === "QUIZ") {
      const optionButtons = area.querySelectorAll(`[data-q="${i}"]`);
      const submitButton = area.querySelector(`[data-quiz-submit="${i}"]`);
      optionButtons.forEach(btn => {
        btn.addEventListener("click", () => {
          if (answered[i]) return;
          quizSelections[i] = btn.dataset.answer;
          optionButtons.forEach(option => {
            option.classList.toggle("selected", option === btn);
            option.setAttribute("aria-pressed", option === btn ? "true" : "false");
          });
          if (submitButton) submitButton.disabled = false;
          $("feedback").textContent = "Answer selected. You can change it before submitting.";
        });
      });
      if (submitButton) {
        submitButton.disabled = true;
        submitButton.addEventListener("click", () => {
          if (quizSelections[i] === undefined) {
            $("feedback").textContent = "Please select one option first.";
            return;
          }
          send(i, t.taskNo, quizSelections[i]);
        });
      }

    } else if (String(t.type).toUpperCase() === "LOGO") {
      const optionButtons = area.querySelectorAll(`[data-logo-option="${i}"]`);
      const submitButton = area.querySelector(`[data-logo-submit="${i}"]`);
      optionButtons.forEach(btn => {
        btn.addEventListener("click", () => {
          if (answered[i]) return;
          logoSelections[i] = btn.dataset.answer;
          optionButtons.forEach(option => {
            option.classList.toggle("selected", option === btn);
            option.setAttribute("aria-pressed", option === btn ? "true" : "false");
          });
          if (submitButton) submitButton.disabled = false;
          $("feedback").textContent = "Logo answer selected. Submit when ready.";
        });
      });
      if (submitButton) {
        submitButton.disabled = true;
        submitButton.addEventListener("click", () => {
          if (logoSelections[i] === undefined) {
            $("feedback").textContent = "Please select one logo option first.";
            return;
          }
          send(i, t.taskNo, logoSelections[i]);
        });
      }
    } else {
      const btn = area.querySelector(`[data-submit="${i}"]`);

      if (btn) {
        btn.onclick = () => {
          const input = area.querySelector(`[data-input="${i}"]`);

          send(
            i,
            t.taskNo,
            input ? input.value : ""
          );
        };
      }

      const input = area.querySelector(`[data-input="${i}"]`);

      if (input && Number(r.roundNo) === 5) {
        input.addEventListener("keydown", event => {
          if (
            event.key === "Enter" &&
            btn &&
            !btn.disabled
          ) {
            btn.click();
          }
        });
      }
    }
  });
}


/* =========================
   IMAGE PUZZLE ROUND
========================= */

function clearPuzzleStates() {
  Object.values(puzzleStates).forEach(p => {
    if (p && p.previewTimer) clearInterval(p.previewTimer);
  });
  puzzleStates = {};
}

function setupPuzzleTask(t, i) {
  const imageUrl = t.imageUrl || driveImageUrl(t.prompt);
  const grid = Math.max(3, Math.min(5, Number(t.gridSize) || 4));
  const previewSec = Math.max(1, Number(t.previewSec) || 10);
  const preview = document.querySelector(`[data-puzzle-preview="${i}"]`);
  const board = document.querySelector(`[data-puzzle-board="${i}"]`);
  const status = document.querySelector(`[data-puzzle-status="${i}"]`);
  const count = document.querySelector(`[data-puzzle-countdown="${i}"]`);
  if (!imageUrl || !preview || !board || !status) return;

  const ps = puzzleStates[i] = {
    tiles: [], selected: null, solved: false, ready: false,
    grid, imageUrl, board, status, preview, count, taskNo: t.taskNo,
    previewTimer: null, taskIndex: i
  };

  const roundStart = Number(state.roundPreviewStartedAt || state.roundStartedAt || 0);
  if (!roundStart) {
    if (count) count.textContent = "WAIT";
    return;
  }
  const updatePreview = () => {
    const elapsed = Math.max(0, (Date.now() + serverTimeOffset - roundStart) / 1000);
    const remaining = Math.max(0, previewSec - elapsed);
    if (count) count.textContent = String(Math.ceil(remaining));
    if (remaining <= 0) {
      if (ps.previewTimer) clearInterval(ps.previewTimer);
      ps.previewTimer = null;
      beginPuzzleBoard(i);
    }
  };
  updatePreview();
  if (!ps.ready && (Date.now() + serverTimeOffset - roundStart) < previewSec * 1000) {
    ps.previewTimer = setInterval(updatePreview, 200);
  }
}

function beginPuzzleBoard(i) {
  const ps = puzzleStates[i];
  if (!ps || ps.ready || ps.solved || answered[i]) return;
  ps.ready = true;
  ps.preview.classList.add("hidden");
  ps.board.classList.remove("hidden");
  ps.status.textContent = "Tap two pieces to swap them, or drag a piece to another position.";

  const image = new Image();
  image.onload = () => {
    ps.board.style.aspectRatio = `${image.naturalWidth} / ${image.naturalHeight}`;
    ps.board.style.setProperty("--puzzle-piece-ratio", `${image.naturalWidth} / ${image.naturalHeight}`);
    const total = ps.grid * ps.grid;
    ps.tiles = Array.from({ length: total }, (_, n) => n);
    for (let n = ps.tiles.length - 1; n > 0; n--) {
      const j = Math.floor(Math.random() * (n + 1));
      [ps.tiles[n], ps.tiles[j]] = [ps.tiles[j], ps.tiles[n]];
    }
    if (ps.tiles.every((v, n) => v === n)) [ps.tiles[0], ps.tiles[1]] = [ps.tiles[1], ps.tiles[0]];
    renderPuzzleBoard(i);
  };
  image.onerror = () => {
    ps.status.textContent = "Image could not load. Please contact your teacher.";
  };
  image.src = ps.imageUrl;
}

function renderPuzzleBoard(i) {
  const ps = puzzleStates[i];
  if (!ps || !ps.ready) return;
  const grid = ps.grid;
  ps.board.style.gridTemplateColumns = `repeat(${grid}, minmax(0, 1fr))`;
  ps.board.style.gridTemplateRows = `repeat(${grid}, minmax(0, 1fr))`;
  ps.board.innerHTML = ps.tiles.map((piece, slot) => {
    const col = piece % grid;
    const row = Math.floor(piece / grid);
    const x = grid === 1 ? 0 : col / (grid - 1) * 100;
    const y = grid === 1 ? 0 : row / (grid - 1) * 100;
    const correct = piece === slot;
    return `<button type="button" class="puzzle-piece${correct ? " is-correct" : ""}${ps.selected === slot ? " is-selected" : ""}"
      data-puzzle-piece="${i}" data-slot="${slot}" draggable="${!correct}" aria-label="Puzzle piece ${slot + 1}"
      style="background-image:url(&quot;${safe(ps.imageUrl)}&quot;);background-size:${grid * 100}% ${grid * 100}%;background-position:${x}% ${y}%"></button>`;
  }).join("");

  ps.board.querySelectorAll("[data-puzzle-piece]").forEach(button => {
    const slot = Number(button.dataset.slot);
    button.addEventListener("click", () => handlePuzzleTap(i, slot));
    button.addEventListener("dragstart", event => {
      if (ps.tiles[slot] === slot || ps.solved) { event.preventDefault(); return; }
      event.dataTransfer.setData("text/plain", String(slot));
      event.dataTransfer.effectAllowed = "move";
    });
    button.addEventListener("dragover", event => event.preventDefault());
    button.addEventListener("drop", event => {
      event.preventDefault();
      const from = Number(event.dataTransfer.getData("text/plain"));
      swapPuzzleSlots(i, from, slot);
    });
  });
}

function handlePuzzleTap(i, slot) {
  const ps = puzzleStates[i];
  if (!ps || ps.solved || answered[i] || !ps.ready) return;
  if (ps.tiles[slot] === slot) {
    ps.status.textContent = "That piece is already in the correct position. Select a misplaced piece.";
    return;
  }
  if (ps.selected === null) {
    ps.selected = slot;
    ps.status.textContent = "Now select the position where this piece belongs.";
    renderPuzzleBoard(i);
    return;
  }
  if (ps.selected === slot) {
    ps.selected = null;
    renderPuzzleBoard(i);
    return;
  }
  swapPuzzleSlots(i, ps.selected, slot);
}

function swapPuzzleSlots(i, from, to) {
  const ps = puzzleStates[i];
  if (!ps || ps.solved || answered[i] || from === to || !Number.isInteger(from) || !Number.isInteger(to)) return;
  if (from < 0 || to < 0 || from >= ps.tiles.length || to >= ps.tiles.length) return;
  if (ps.tiles[from] === from || ps.tiles[to] === to) {
    ps.status.textContent = "Correctly placed pieces stay locked. Move two misplaced pieces.";
    ps.selected = null;
    renderPuzzleBoard(i);
    return;
  }
  [ps.tiles[from], ps.tiles[to]] = [ps.tiles[to], ps.tiles[from]];
  ps.selected = null;
  renderPuzzleBoard(i);
  if (ps.tiles.every((piece, slot) => piece === slot)) {
    ps.solved = true;
    ps.status.textContent = "🎉 Image completed! Saving your full marks…";
    ps.board.querySelectorAll("button").forEach(button => button.disabled = true);
    send(i, ps.taskNo, "PUZZLE_COMPLETE");
  }
}


/* =========================
   TASK HTML
========================= */

function driveImageUrl(value) {
  const raw = String(value || "").trim();

  if (!raw) return "";

  const idMatch = raw.match(
    /(?:drive\.google\.com\/thumbnail\?id=|drive\.google\.com\/uc\?[^#]*id=|drive\.google\.com\/file\/d\/|drive\.google\.com\/open\?id=)([a-zA-Z0-9_-]+)/
  );

  if (idMatch) {
    return "https://drive.google.com/thumbnail?id=" +
      encodeURIComponent(idMatch[1]) + "&sz=w1000";
  }

  if (/^https:\/\//i.test(raw)) {
    return raw;
  }

  return "";
}


function taskHTML(t, i, isRiddleRound = false) {
  const type = String(t.type || "TEXT").toUpperCase();

  const taskLabel = state.tieBreaker?.active
    ? "⚡ TIE BREAKER QUESTION"
    : `TASK ${i + 1}`;


  // ROUND 4: RIDDLE WITH FOUR OPTIONS
  if (isRiddleRound || type === "RIDDLE") {
    return `
      <article class="task task-premium riddle-task">
        <small>${taskLabel} • RIDDLE CHALLENGE</small>

        <h3>${safe(t.prompt)}</h3>

        <p class="task-hint">
          Select an answer. You can change it before submitting.
        </p>

        <div class="answers riddle-answers">
          ${(t.options || []).map((o, n) => `
            <button
              type="button"
              class="answer riddle-option"
              data-riddle-option="${i}"
              data-answer="${safe(o)}"
              aria-pressed="false"
            >
              <span class="answer-letter">
                ${"ABCD"[n] || n + 1}
              </span>

              <span>${safe(o)}</span>
            </button>
          `).join("")}
        </div>

        <button
          type="button"
          class="primary-submit"
          data-riddle-submit="${i}"
          disabled
        >
          SUBMIT ANSWER
        </button>
      </article>`;
  }


  const currentRoundNo = Number(
    state?.rounds?.[Number(state?.currentRound ?? -1)]?.roundNo || 0
  );


  // ROUND 5: ADMIN-UPLOADED IMAGE SHUFFLE PUZZLE.
  if (currentRoundNo === 5 || type === "PUZZLE") {
    const imageUrl = t.imageUrl || driveImageUrl(t.prompt);
    const grid = Math.max(3, Math.min(5, Number(t.gridSize) || 4));
    const previewSec = Math.max(1, Number(t.previewSec) || 10);
    return `
      <article class="task task-premium puzzle-task">
        <small>${taskLabel} • IKON PUZZLE MASTER</small>
        <h3>Arrange the scattered image</h3>
        <p class="task-hint">Study the original image, then move the pieces into the correct order before time runs out.</p>
        ${imageUrl ? `
          <div class="puzzle-preview" data-puzzle-preview="${i}">
            <img src="${safe(imageUrl)}" alt="Puzzle preview image" referrerpolicy="no-referrer">
            <div class="puzzle-preview-count">IMAGE PREVIEW • <strong data-puzzle-countdown="${i}">${previewSec}</strong>s</div>
          </div>
          <div class="puzzle-board-wrap">
            <div class="puzzle-board hidden" data-puzzle-board="${i}" data-grid="${grid}" aria-label="Image puzzle board"></div>
          </div>
          <p class="puzzle-status" data-puzzle-status="${i}">Memorise the image. The puzzle will shuffle after the preview.</p>
          <button type="button" class="primary-submit puzzle-retry hidden" data-puzzle-retry="${i}">RETRY SAVE</button>
        ` : `
          <p class="logo-image-error">Puzzle image not found. Ask your teacher to check the Round 5 ImageFilename / Prompt in the selected Quiz Set and shared Drive folder.</p>
        `}
      </article>`;
  }


  // NORMAL MULTIPLE-CHOICE QUIZ
  if (type === "QUIZ") {
    return `
      <article class="task task-premium">

        <small>${taskLabel}</small>

        <h3>${safe(t.prompt)}</h3>

        <div class="answers">
          ${(t.options || []).map((o, n) => `
            <button
              type="button"
              class="answer"
              data-q="${i}"
              data-answer="${safe(o)}"
              aria-pressed="false"
            >
              <span class="answer-letter">
                ${"ABCD"[n] || n + 1}
              </span>

              <span>${safe(o)}</span>
            </button>
          `).join("")}
        </div>
        <button type="button" class="primary-submit" data-quiz-submit="${i}" disabled>SUBMIT ANSWER</button>
        <p class="task-hint">You can change your selection before submitting.</p>

      </article>`;
  }


  // ROUND 2: GUESS THE LOGO — image plus exactly four selectable options.
  if (type === "LOGO") {
    const imageUrl = t.imageUrl || driveImageUrl(t.prompt);
    const options = (t.options || []).filter(x => String(x ?? "").trim() !== "").slice(0, 4);

    return `
      <article class="task task-premium logo-task">
        <small>${taskLabel} • GUESS THE LOGO</small>
        <h3>Which brand does this logo belong to?</h3>
        ${imageUrl ? `
          <div class="logo-image-frame">
            <img class="guess-logo-image" src="${safe(imageUrl)}" alt="Guess the brand logo"
              referrerpolicy="no-referrer"
              onerror="this.onerror=null;this.parentElement.innerHTML='<p class=logo-image-error>Logo image could not load. Ask your teacher to check the image file and sharing permission.</p>';">
          </div>
        ` : `<p class="logo-image-error">Logo image file is missing. Check the ImageFilename / Prompt cell in Quiz Sets.</p>`}
        <p class="task-hint">Select one of the four options. You can change your choice before submitting.</p>
        <div class="answers logo-answers">
          ${options.map((o, n) => `
            <button type="button" class="answer logo-option" data-logo-option="${i}"
              data-answer="${safe(o)}" aria-pressed="false">
              <span class="answer-letter">${"ABCD"[n]}</span><span>${safe(o)}</span>
            </button>
          `).join("")}
        </div>
        ${options.length === 4 ? `
          <button type="button" class="primary-submit" data-logo-submit="${i}" disabled>SUBMIT ANSWER</button>
        ` : `<p class="logo-image-error">This logo question has ${options.length} options. Add all four options (OptionA–OptionD) in Quiz Sets.</p>`}
      </article>`;
  }


  // OTHER TEXT / SCRAMBLE TASKS
  const hint = type === "SCRAMBLE"
    ? "Unscramble the word"
    : "Enter your answer";

  return `
    <article class="task task-premium">

      <small>
        ${taskLabel} • ${safe(type)}
      </small>

      <h3>${safe(t.prompt)}</h3>

      <input
        data-input="${i}"
        autocomplete="off"
        placeholder="${hint}"
      >

      <button
        class="primary-submit"
        data-submit="${i}"
      >
        SUBMIT ANSWER
      </button>

    </article>`;
}


/* =========================
   SUBMIT ANSWER
========================= */

async function send(i, taskNo, answer) {
  if (answered[i] || state.roundOver) return;

  answer = String(answer ?? "").trim();

  if (!answer) {
    $("feedback").textContent =
      "Please select or enter an answer.";
    return;
  }

  answered[i] = true;

  const buttons = document.querySelectorAll(
    `[data-q="${i}"], [data-submit="${i}"], [data-quiz-submit="${i}"], ` +
    `[data-riddle-option="${i}"], [data-riddle-submit="${i}"], ` +
    `[data-logo-option="${i}"], [data-logo-submit="${i}"], ` +
    `[data-puzzle-piece="${i}"], [data-puzzle-retry="${i}"]`
  );

  buttons.forEach(b => b.disabled = true);

  $("feedback").textContent = "Saving your answer…";

  const payload = {
    room,
    team,
    playerName,
    regNo,
    playerId,
    taskNo: Number(taskNo),
    answer
  };

  let lastError;

  for (let attempt = 1; attempt <= 5; attempt++) {
    try {
      const result = await api("submitAnswer", payload);

      $("feedback").textContent =
        result?.message || "Answer submitted successfully.";
      const puzzleRetry = document.querySelector(`[data-puzzle-retry="${i}"]`);
      if (puzzleRetry) puzzleRetry.classList.add("hidden");

      if (result?.teamScore !== undefined) {
        $("teamScore").textContent = result.teamScore;
      }

      await refresh();
      return;

    } catch (e) {
      lastError = e;

      if (attempt < 5) {
        $("feedback").textContent =
          "Server busy. Safely retrying answer save… Attempt " +
          (attempt + 1) + " of 5.";
        const backoff = Math.min(7000, 900 * Math.pow(1.7, attempt - 1));
        await new Promise(resolve => setTimeout(resolve, backoff + Math.floor(Math.random()*500)));
      }
    }
  }

  answered[i] = false;

  const retryButton = document.querySelector(`[data-riddle-submit="${i}"]`);
  if (retryButton && riddleSelections[i] !== undefined) retryButton.disabled = false;

  const quizRetry = document.querySelector(`[data-quiz-submit="${i}"]`);
  if (quizRetry && quizSelections[i] !== undefined) quizRetry.disabled = false;
  const logoRetry = document.querySelector(`[data-logo-submit="${i}"]`);
  if (logoRetry && logoSelections[i] !== undefined) logoRetry.disabled = false;
  document.querySelectorAll(`[data-q="${i}"], [data-riddle-option="${i}"], [data-logo-option="${i}"]`).forEach(button => button.disabled = false);

  const puzzleRetry = document.querySelector(`[data-puzzle-retry="${i}"]`);
  if (puzzleRetry && puzzleStates[i]?.solved) {
    puzzleRetry.classList.remove("hidden");
    puzzleRetry.disabled = false;
    puzzleRetry.onclick = () => send(i, puzzleStates[i].taskNo, "PUZZLE_COMPLETE");
  }

  $("feedback").textContent =
    "Submission status could not be confirmed. Retry if your answer was not saved.";

  console.error(
    "Answer submission status:",
    lastError
  );
}


/* =========================
   SERVER-SYNCHRONIZED TIMER
========================= */

function renderTimer() {
  if (!state || state.finished) return;

  if (state.tieBreaker?.phase === "RESULT") {
    const remaining = Math.max(0, Math.ceil((Number(state.tieBreaker.resultUntil || 0) - (Date.now() + serverTimeOffset)) / 1000));
    $("teamTimer").textContent = "RESULT 00:" + String(remaining).padStart(2, "0");
    $("teamProgress").style.width = ((10 - remaining) / 10 * 100) + "%";
    if (remaining <= 0 && !refreshInFlight) refresh();
    return;
  }

  // Round 5: once every player has saved the image puzzle, show a shared
  // 60-second countdown to the final leaderboard instead of waiting for the
  // original round timer to expire.
  const allPuzzleDoneAt = Number(state.round5AllCompletedAt || 0);
  if (Number(state.rounds?.[Number(state.currentRound ?? -1)]?.roundNo) === 5 && allPuzzleDoneAt > 0) {
    const remaining = Math.max(0, 90 - Math.floor((Date.now() + serverTimeOffset - allPuzzleDoneAt) / 1000));
    $("teamTimer").textContent = "RESULT " + String(Math.floor(remaining / 60)).padStart(2, "0") + ":" + String(remaining % 60).padStart(2, "0");
    $("teamProgress").style.width = ((90 - remaining) / 90 * 100) + "%";
    return;
  }

  const idx = Number(state.currentRound ?? -1);

  if (idx < 0) return;

  const isTieBreaker =
    state.tieBreaker?.active === true;

  let duration;

  if (isTieBreaker) {
    duration = 45;

  } else {
    const r = state.rounds?.[idx];

    if (!r) return;

    duration = Number(r.durationSec) || 60;
  }

  const startedAt = Number(state.roundStartedAt || 0);
  const synchronizedNow = Date.now() + serverTimeOffset;
  const activeRound = state.rounds?.[idx];
  if (!startedAt) {
    $("teamTimer").textContent = "WAIT";
    $("teamProgress").style.width = "0%";
    return;
  }
  if (Number(activeRound?.roundNo) === 5 && Number(state.roundPreviewStartedAt || 0) > 0 && synchronizedNow < startedAt) {
    $("teamTimer").textContent = "PREVIEW";
    $("teamProgress").style.width = "0%";
    return;
  }

  const left = startedAt
    ? Math.max(
        0,
        Math.ceil(
          (startedAt + duration * 1000 - synchronizedNow) / 1000
        )
      )
    : duration;

  $("teamTimer").textContent =
    String(Math.floor(left / 60)).padStart(2, "0") +
    ":" +
    String(left % 60).padStart(2, "0");

  $("teamProgress").style.width =
    Math.max(0, left / duration * 100) + "%";
}


/* =========================
   FINAL RESULT
========================= */

function setText(id, value) {
  const el = $(id);

  if (el) {
    el.textContent = value;

  } else {
    console.warn("Missing HTML element: #" + id);
  }
}


function showFinal() {
  const scores = state.scores || {};
  const individual = state.individualScores || {};
  // Merge every known source of team IDs. Some older server responses expose
  // only the first two teamCodes while teams/individualScores contain team 3.
  const codes = [...new Set([
    ...(Array.isArray(state.teamCodes) ? state.teamCodes : []),
    ...Object.keys(state.teams || {}),
    ...Object.keys(individual || {}),
    ...Object.keys(scores || {})
  ].map(v => String(v || '').trim()).filter(Boolean))];
  const storedWinner = state.winner || state.tieBreaker?.winner || "";
  const totals = codes.map(c=>Number(scores[c]||0));
  const maxScore = totals.length ? Math.max(...totals) : 0;
  const leaders = codes.filter(c=>Number(scores[c]||0)===maxScore);
  // A stored tie-break winner is used only when the overall top score is tied.
  const winner = leaders.length===1 ? leaders[0] : (leaders.length>1 && leaders.includes(storedWinner) ? storedWinner : "");
  const all = codes.flatMap(c => individual[c] || [])
    .sort((a, b) => Number(b.score || 0) - Number(a.score || 0));
  const root = $("result");
  if (!root) throw new Error("Result screen #result HTML me nahi mila.");

  setText("winner", winner
    ? "🏆 " + (state.teams?.[winner]?.name || winner) + " WINS THIS MATCH!"
    : "MATCH DRAW — ADMIN REVIEW REQUIRED");

  // Existing static result markup is supported; dynamic containers remain
  // optional. This avoids writing innerHTML to a missing DOM element.
  let dynamicScores = $("dynamicScores");
  if (!dynamicScores) {
    dynamicScores = document.createElement("div");
    dynamicScores.id = "dynamicScores";
    dynamicScores.className = "dynamic-scores-grid";
    const winnerEl = $("winner");
    (winnerEl?.parentElement || root).appendChild(dynamicScores);
  }
  if (dynamicScores) {
    dynamicScores.innerHTML = codes.map((c, i) =>
      '<article class="team-score-card ' + (i % 2 ? 'team-b-card' : 'team-a-card') + '"><div class="team-card-top"><span class="team-symbol">' + safe(c) + '</span><span class="team-caption">TEAM TOTAL</span></div><h3>' + safe(state.teams?.[c]?.name || c) + '</h3><strong class="team-total">' + Number(scores[c] || 0) + '</strong><small>POINTS</small></article>'
    ).join("");
  } else {
    const a = codes[0], b = codes[1];
    setText("finalNameA", state.teams?.[a]?.name || a || "TEAM A");
    setText("finalScoreA", Number(scores[a] || 0));
    setText("finalNameB", state.teams?.[b]?.name || b || "TEAM B");
    setText("finalScoreB", Number(scores[b] || 0));
  }

  const top = all.slice(0, 3);
  const topEl = $("topPerformers");
  if (topEl) {
    topEl.innerHTML = top.map((m, i) =>
      '<article class="mvp-card ' + (i % 2 ? 'mvp-b' : 'mvp-a') + '"><div class="mvp-crown">' + (i === 0 ? '♛' : '★') + '</div><span class="mvp-label">' + safe(m.team) + ' • TOP SCORER</span><strong>' + safe(m.name) + '</strong><span class="mvp-reg">' + safe(m.regNo) + '</span><b>' + Number(m.score || 0) + ' <small>PTS</small></b></article>'
    ).join("") || '<p>No player data.</p>';
  }

  const buildMemberRows = c => {
    const list = individual[c] || [];
    if (!list.length) return '<div class="empty-members">No joined member records found.</div>';
    const rows = list.map(m => {
      const rounds = m.roundScores || {};
      return '<tr><td><span class="rank-pill">' + (Number(m.rank) === 1 ? '🥇' : '#' + Number(m.rank)) + '</span></td>' +
        '<td><strong>' + safe(m.name) + '</strong></td><td>' + safe(m.regNo) + '</td>' +
        '<td>' + Number(rounds[1] || 0) + '</td><td>' + Number(rounds[2] || 0) + '</td>' +
        '<td>' + Number(rounds[3] || 0) + '</td><td>' + Number(rounds[4] || 0) + '</td>' +
        '<td>' + Number(rounds[5] || 0) + '</td><td>' + Number(m.attempts || 0) + '</td>' +
        '<td><strong class="member-points">' + Number(m.score || 0) + '</strong></td></tr>';
    }).join("");
    return '<div class="member-table-wrap"><table class="member-table"><thead><tr><th>RANK</th><th>TEAM MEMBER</th><th>REG. NO.</th><th>ROUND 1</th><th>ROUND 2</th><th>ROUND 3</th><th>ROUND 4</th><th>ROUND 5</th><th>ATTEMPTS</th><th>TOTAL</th></tr></thead><tbody>' + rows + '</tbody></table></div>';
  };
  let dynamicMembers = $("dynamicMembers");
  if (!dynamicMembers) {
    dynamicMembers = document.createElement("div");
    dynamicMembers.id = "dynamicMembers";
    dynamicMembers.className = "dynamic-members-grid";
    const scoresHost = $("dynamicScores");
    (scoresHost?.parentElement || root).appendChild(dynamicMembers);
  }
  if (dynamicMembers) {
    dynamicMembers.innerHTML = codes.map(c =>
      '<article class="members-card"><div class="members-heading"><span class="team-symbol">' + safe(c) + '</span><div><h3>' + safe(state.teams?.[c]?.name || c) + '</h3><small>PLAYER RANKING</small></div></div>' + buildMemberRows(c) + '</article>'
    ).join("");
  } else {
    const a = codes[0], b = codes[1];
    setText("membersTitleA", state.teams?.[a]?.name || a || "TEAM A");
    setText("membersTitleB", state.teams?.[b]?.name || b || "TEAM B");
    const membersA = $("membersA"), membersB = $("membersB");
    if (membersA) membersA.innerHTML = buildMemberRows(a);
    if (membersB) membersB.innerHTML = buildMemberRows(b);
  }

  setText("totalMembers", all.length);
  setText("totalAttempts", all.reduce((n, m) => n + Number(m.attempts || 0), 0));
  screen("result");
}


/* =========================
   EVENTS
========================= */

$("joinBtn").addEventListener(
  "click",
  join
);

$("reg").addEventListener(
  "keydown",
  e => {
    if (e.key === "Enter") {
      join();
    }
  }
);
