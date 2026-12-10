
const API_URL = "https://script.google.com/macros/s/AKfycbxx9rCcC8VrDeh5U7F4-04BcZhChOnZRJKA1pin1_ncEzFr0xeCcfhOU5hdqZMLuUSrCg/exec";

const $ = id => document.getElementById(id);

let room = "";
let team = "";
let playerName = "";
let regNo = "";
let state = null;

let serverTimeOffset = 0;

let poller = null;
let ticker = null;

let answered = {};
let renderedRound = "";

// Round 4 riddle challenge: one option can be selected, then submitted.
let riddleSelections = {};

let playerId = "";
let heartbeatTimer = null;
let focusViolationTimer = null;
let violationOverlay = null;
let terminatedLocally = false;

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
  return new Promise((resolve, reject) => {

    const cb = "ikon_cb_" + Math.random().toString(36).slice(2);
    const script = document.createElement("script");

    const timer = setTimeout(() => {
      cleanup();
      reject(Error(
        "Server response is delayed. Your answer may already be saved."
      ));
    }, 40000);

    function cleanup() {
      clearTimeout(timer);
      delete window[cb];
      script.remove();
    }

    window[cb] = r => {
      cleanup();

      if (r?.ok) {
        resolve(r.data);
      } else {
        reject(Error(r?.error || "Request failed"));
      }
    };

    script.onerror = () => {
      cleanup();
      reject(Error("Could not connect to the game server."));
    };

    // Build URL from one endpoint only.
    // This prevents duplicate Apps Script URLs.
    const endpoint = new URL(API_URL);

    endpoint.search = "";
    endpoint.hash = "";

    endpoint.searchParams.set("action", action);
    endpoint.searchParams.set("callback", cb);
    endpoint.searchParams.set("payload", JSON.stringify(data));
    endpoint.searchParams.set("_", String(Date.now()));

    script.src = endpoint.toString();
    document.head.appendChild(script);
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
        : "You joined successfully. Waiting for teacher to start…";

    $("loginMessage").textContent = "";

    terminatedLocally = false;
    screen("team");
    startPolling();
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
  if (poller) clearInterval(poller);

  refresh();
  poller = setInterval(refresh, 5000);

  if (ticker) clearInterval(ticker);
  ticker = setInterval(renderTimer, 250);
}


async function refresh() {
  try {
    const requestStartedAt = Date.now();

    state = await api("getState", { room });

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
    $("connection").textContent = "● Reconnecting";
    console.warn(e);
  }
}



function startHeartbeat(){
  if(heartbeatTimer) clearInterval(heartbeatTimer);
  const beat=()=>{if(!room||!regNo||!playerId||terminatedLocally)return;api("heartbeat",{room,regNo,playerId}).catch(e=>console.warn("heartbeat",e));};
  beat(); heartbeatTimer=setInterval(beat,15000);
}
function showViolationWarning(){
  if(terminatedLocally||!room||focusViolationTimer||!state||Number(state.currentRound)<0||state.finished)return;
  const overlay=document.createElement("div");overlay.id="focusWarning";overlay.style.cssText="position:fixed;inset:0;z-index:99999;background:#06101eeF;display:grid;place-items:center;padding:24px;color:#fff;text-align:center;font-family:Arial";
  overlay.innerHTML=`<div style="max-width:440px;background:#14243a;border:1px solid #edc66d;border-radius:18px;padding:28px"><h2 style="color:#edc66d">⚠ Return to the Battle!</h2><p>Tab/app switch detected. Return within <strong id="focusCount">5</strong> seconds or your player session will be terminated.</p></div>`;document.body.appendChild(overlay);violationOverlay=overlay;
  let left=5;const tick=()=>{const el=$("focusCount");if(el)el.textContent=left;if(left<=0){clearInterval(focusViolationTimer);focusViolationTimer=null;api("terminatePlayer",{room,regNo,playerId}).finally(()=>{terminatedLocally=true;screen("home");$("loginMessage").textContent="Your session was terminated for leaving the battle. Contact your teacher.";});return;}left--;};tick();focusViolationTimer=setInterval(tick,1000);
}
function cancelViolationWarning(){if(focusViolationTimer){clearInterval(focusViolationTimer);focusViolationTimer=null;}if(violationOverlay){violationOverlay.remove();violationOverlay=null;}}
document.addEventListener("visibilitychange",()=>{if(document.hidden)showViolationWarning();else cancelViolationWarning();});
window.addEventListener("blur",()=>{if(!document.hidden)showViolationWarning();});
window.addEventListener("focus",()=>{if(!document.hidden)cancelViolationWarning();});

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
      "Waiting for teacher to start the battle…";

    $("tasks").innerHTML =
      "<p class='waiting'>You are in. Please wait for the teacher.</p>";

    return;
  }

  const isTieBreaker =
    state.tieBreaker?.active === true;

  const r = rounds[idx];

  if (!r) {
    $("teamTitle").textContent =
      "Waiting for next question…";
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

  if (renderedRound !== currentKey) {
    renderedRound = currentKey;
    answered = {};
    riddleSelections = {};

    renderTasks(r);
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

  if (state.roundOver) {
    $("feedback").textContent =
      "Round complete. Waiting for next round…";
  }
}


/* =========================
   RENDER TASKS
========================= */

function renderTasks(r) {
  const area = $("tasks");

  const isRiddleRound =
    Number(r.roundNo) === 4 ||
    String(r.type || "").toUpperCase() === "RIDDLE";

  area.innerHTML = (r.tasks || [])
    .map((t, i) => taskHTML(t, i, isRiddleRound))
    .join("");

  (r.tasks || []).forEach((t, i) => {

    // ROUND 4: FOUR OPTIONS + SEPARATE SUBMIT BUTTON
    if (isRiddleRound) {
      const optionButtons = area.querySelectorAll(
        `[data-riddle-option="${i}"]`
      );

      const submitButton = area.querySelector(
        `[data-riddle-submit="${i}"]`
      );

      optionButtons.forEach(btn => {
        btn.addEventListener("click", () => {
          if (
            riddleSelections[i] !== undefined ||
            answered[i]
          ) return;

          riddleSelections[i] = btn.dataset.answer;

          optionButtons.forEach(option => {
            option.disabled = true;

            option.classList.toggle(
              "selected",
              option === btn
            );

            option.setAttribute(
              "aria-pressed",
              option === btn ? "true" : "false"
            );
          });

          if (submitButton) {
            submitButton.disabled = false;
          }

          $("feedback").textContent =
            "Option selected. Press SUBMIT ANSWER to lock your response.";
        });
      });

      if (submitButton) {
        submitButton.disabled = true;

        submitButton.addEventListener("click", () => {
          if (riddleSelections[i] === undefined) {
            $("feedback").textContent =
              "Please select one option first.";
            return;
          }

          send(i, t.taskNo, riddleSelections[i]);
        });
      }

      return;
    }


    // NORMAL QUIZ ROUNDS
    if (String(t.type).toUpperCase() === "QUIZ") {
      area.querySelectorAll(`[data-q="${i}"]`).forEach(btn => {
        btn.addEventListener("click", () => {
          send(i, t.taskNo, btn.dataset.answer);
        });
      });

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
          Select one answer. Once selected, it cannot be changed.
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


  // ROUND 5: DIALOGUE - TYPE MOVIE NAME AND SUBMIT
  if (currentRoundNo === 5) {
    return `
      <article class="task task-premium dialogue-task">

        <small>
          ${taskLabel} • GUESS THE BOLLYWOOD MOVIE
        </small>

        <div class="dialogue-icon" aria-hidden="true">
          🎬
        </div>

        <h3 class="dialogue-heading">
          Which Bollywood movie is this dialogue from?
        </h3>

        <div class="dialogue-quote">
          <span class="dialogue-quote-mark">“</span>

          <p>${safe(t.prompt)}</p>

          <span class="dialogue-quote-mark closing">”</span>
        </div>

        <label
          class="dialogue-label"
          for="dialogue-answer-${i}"
        >
          ENTER MOVIE NAME
        </label>

        <input
          id="dialogue-answer-${i}"
          class="dialogue-input"
          data-input="${i}"
          autocomplete="off"
          autocapitalize="words"
          placeholder="Type the Bollywood movie name"
        >

        <button
          class="primary-submit"
          data-submit="${i}"
        >
          SUBMIT ANSWER
        </button>

        <p class="task-hint">
          Your answer cannot be changed after submission.
        </p>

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
              class="answer"
              data-q="${i}"
              data-answer="${safe(o)}"
            >
              <span class="answer-letter">
                ${"ABCD"[n] || n + 1}
              </span>

              <span>${safe(o)}</span>
            </button>
          `).join("")}
        </div>

      </article>`;
  }


  // LOGO IDENTIFICATION TASK
  if (type === "LOGO") {
const imageUrl = t.imageUrl || driveImageUrl(t.prompt);

    return `
      <article class="task task-premium logo-task">

        <small>
          ${taskLabel} • GUESS THE LOGO
        </small>

        <h3>
          Which brand does this logo belong to?
        </h3>

        ${imageUrl
          ? `
            <div class="logo-image-frame">
              <img
                class="guess-logo-image"
                src="${safe(imageUrl)}"
                alt="Guess the brand logo"
                referrerpolicy="no-referrer"
                onerror="this.onerror=null;this.parentElement.innerHTML='<p class=logo-image-error>Logo could not load. Please contact your teacher.</p>';"
              >
            </div>
          `
          : `
            <p class="logo-image-error">
              Logo file not found. Please check the Tasks sheet filename.
            </p>
          `
        }

        <p class="task-hint">
          Look carefully and enter the brand name.
        </p>

        <input
          data-input="${i}"
          autocomplete="off"
          placeholder="Enter brand / company name"
        >

        <button
          class="primary-submit"
          data-submit="${i}"
        >
          SUBMIT ANSWER
        </button>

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
    `[data-q="${i}"], [data-submit="${i}"], ` +
    `[data-riddle-option="${i}"], [data-riddle-submit="${i}"]`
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

  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const result = await api("submitAnswer", payload);

      $("feedback").textContent =
        result?.message || "Answer submitted successfully.";

      if (result?.teamScore !== undefined) {
        $("teamScore").textContent = result.teamScore;
      }

      await refresh();
      return;

    } catch (e) {
      lastError = e;

      if (attempt < 3) {
        $("feedback").textContent =
          "Connection delayed. Checking saved answer… Attempt " +
          (attempt + 1) + " of 3.";

        await new Promise(resolve => setTimeout(resolve, 1500));
      }
    }
  }

  answered[i] = false;

  const retryButton = document.querySelector(
    `[data-riddle-submit="${i}"]`
  );

  if (
    retryButton &&
    riddleSelections[i] !== undefined
  ) {
    retryButton.disabled = false;
  }

  $("feedback").textContent =
    "Submission status could not be confirmed. Please wait and check with your teacher.";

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

  const startedAt =
    Number(state.roundStartedAt || 0);

  const synchronizedNow =
    Date.now() + serverTimeOffset;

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
  const codes=state.teamCodes||Object.keys(state.teams||{}), scores=state.scores||{}, individual=state.individualScores||{};
  const winner=state.winner||state.tieBreaker?.winner||"";
  const all=codes.flatMap(c=>individual[c]||[]).sort((a,b)=>Number(b.score||0)-Number(a.score||0));
  const root=$("result");
  setText("winner",winner ? "🏆 "+(state.teams?.[winner]?.name||winner)+" WINS THIS MATCH!" : "MATCH DRAW — ADMIN REVIEW REQUIRED");
  $("dynamicScores").innerHTML=codes.map((c,i)=>'<article class="team-score-card '+(i%2?'team-b-card':'team-a-card')+'"><div class="team-card-top"><span class="team-symbol">'+safe(c)+'</span><span class="team-caption">TEAM TOTAL</span></div><h3>'+safe(state.teams?.[c]?.name||c)+'</h3><strong class="team-total">'+Number(scores[c]||0)+'</strong><small>POINTS</small></article>').join("");
  const top=all.slice(0,3);
  $("topPerformers").innerHTML=top.map((m,i)=>'<article class="mvp-card '+(i%2?'mvp-b':'mvp-a')+'"><div class="mvp-crown">'+(i===0?'♛':'★')+'</div><span class="mvp-label">'+safe(m.team)+' • TOP SCORER</span><strong>'+safe(m.name)+'</strong><span class="mvp-reg">'+safe(m.regNo)+'</span><b>'+Number(m.score||0)+' <small>PTS</small></b></article>').join("")||'<p>No player data.</p>';
  $("dynamicMembers").innerHTML=codes.map(c=>{
    const list=individual[c]||[];
    const rows=list.map(m=>'<tr><td><span class="rank-pill">'+(Number(m.rank)===1?'🥇':'#'+Number(m.rank))+'</span></td><td><strong>'+safe(m.name)+'</strong></td><td>'+safe(m.regNo)+'</td><td>'+Number(m.attempts||0)+'</td><td><strong class="member-points">'+Number(m.score||0)+'</strong></td></tr>').join("");
    return '<article class="members-card"><div class="members-heading"><span class="team-symbol">'+safe(c)+'</span><div><h3>'+safe(state.teams?.[c]?.name||c)+'</h3><small>PLAYER RANKING</small></div></div>'+(list.length?'<div class="member-table-wrap"><table class="member-table"><thead><tr><th>RANK</th><th>TEAM MEMBER</th><th>REG. NO.</th><th>ATTEMPTS</th><th>SCORE</th></tr></thead><tbody>'+rows+'</tbody></table></div>':'<div class="empty-members">No joined member records found.</div>')+'</article>';
  }).join("");
  setText("totalMembers",all.length);setText("totalAttempts",all.reduce((n,m)=>n+Number(m.attempts||0),0));screen("result");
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
