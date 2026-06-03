/* ─────────────────────────────────────────────
   QuizAI — app.js
───────────────────────────────────────────── */

/* ── Helpers ── */
const $ = (id) => document.getElementById(id);

/* ── App State ── */
const state = {
  apiKey: "",
  model: "gemini-3.5-flash",
  topic: "",
  level: "easy",
  count: 10,
  questions: [],
  current: 0,
  score: 0,
  skipped: 0,
  answered: false,
};

/* ─────────────────── SCREENS ─────────────────── */
const screens = {
  setup: $("screen-setup"),
  loading: $("screen-loading"),
  quiz: $("screen-quiz"),
  results: $("screen-results"),
};

function showScreen(name) {
  Object.values(screens).forEach((s) => {
    s.classList.add("hidden");
    s.classList.remove("screen");
  });
  const el = screens[name];
  el.classList.remove("hidden");
  void el.offsetWidth; // force reflow so animation replays
  el.classList.add("screen");
}

/* ─────────────────── SETUP CONTROLS ─────────────────── */

/* API key toggle */
$("toggle-key").addEventListener("click", () => {
  const inp = $("api-key");
  inp.type = inp.type === "password" ? "text" : "password";
});

/* Level buttons */
document.querySelectorAll(".level-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    document
      .querySelectorAll(".level-btn")
      .forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    state.level = btn.dataset.level;
  });
});

/* Count chips */
document.querySelectorAll(".count-chip").forEach((chip) => {
  chip.addEventListener("click", () => {
    document
      .querySelectorAll(".count-chip")
      .forEach((c) => c.classList.remove("active"));
    chip.classList.add("active");
    state.count = parseInt(chip.dataset.count, 10);
  });
});

/* ─────────────────── START BUTTON ─────────────────── */
$("start-btn").addEventListener("click", async () => {
  const key = $("api-key").value.trim();
  const topic = $("topic").value.trim();
  const selectedModel = $("model-select").value;
  const errBox = $("setup-error");

  /* Basic validation */
  if (!key) {
    showError(errBox, "Please enter your Gemini API key.");
    return;
  }
  if (!topic) {
    showError(errBox, "Please enter a quiz topic.");
    return;
  }

  errBox.classList.remove("show");
  state.apiKey = key;
  state.topic = topic;
  state.model = selectedModel;

  /* Show loading */
  showScreen("loading");
  $("loading-topic-label").textContent =
    `"${topic}" — ${capitalize(state.level)} level`;

  try {
    const questions = await generateQuestions();
    if (!questions || questions.length === 0) {
      throw new Error("No questions were returned. Try a different topic.");
    }
    state.questions = questions;
    state.current = 0;
    state.score = 0;
    state.skipped = 0;
    startQuiz();
  } catch (err) {
    showScreen("setup");
    showError(
      errBox,
      err.message ||
        "Failed to generate quiz. Please check your API key and try again.",
    );
  }
});

/* ─────────────────── GEMINI API ─────────────────── */
async function generateQuestions() {
  const levelDescriptions = {
    easy: "easy difficulty — test basic knowledge and simple concepts",
    medium: "medium difficulty — requires moderate understanding",
    hard: "hard difficulty — advanced knowledge and critical thinking required",
  };

  const prompt = `Generate exactly ${state.count} multiple-choice quiz questions about the topic: "${state.topic}".
Difficulty requirement: ${levelDescriptions[state.level] || levelDescriptions.medium}.

Provide exactly 4 entries in the "options" array. The "answer" field must be an integer mapping directly to the 0-based index of the correct value (0 for option A, 1 for B, 2 for C, or 3 for D).`;

  /* Dynamic endpoint targeting selected free tier model string */
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${state.model}:generateContent?key=${state.apiKey}`;

  let response;
  try {
    response = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [
          {
            parts: [{ text: prompt }],
          },
        ],
        generationConfig: {
          temperature: 0.6,
          maxOutputTokens: 8192,
          // Enforces strict native JSON constraints across Gemini backends
          responseMimeType: "application/json",
          responseSchema: {
            type: "ARRAY",
            items: {
              type: "OBJECT",
              properties: {
                question: { type: "STRING" },
                options: {
                  type: "ARRAY",
                  items: { type: "STRING" },
                  description: "Exactly 4 unique multi-choice values.",
                },
                answer: {
                  type: "INTEGER",
                  description:
                    "0-based index (0, 1, 2, or 3) indicating correct option choice.",
                },
                explanation: { type: "STRING" },
              },
              required: ["question", "options", "answer", "explanation"],
            },
          },
        },
      }),
    });
  } catch (networkErr) {
    throw new Error(
      "Network error: could not reach the Gemini API. Check your internet connection.",
    );
  }

  if (!response.ok) {
    let errMsg = `Gemini API error (status ${response.status}).`;
    try {
      const errData = await response.json();
      if (errData?.error?.message) errMsg = errData.error.message;
    } catch (_) {}

    if (response.status === 400)
      errMsg = "Bad request — check your settings format.";
    if (response.status === 401 || response.status === 403) {
      errMsg =
        "Invalid or unauthorized API key. Get one free at aistudio.google.com";
    }
    if (response.status === 429) {
      errMsg =
        "Rate limit reached for your free key. Please slow down generation queries or use a lighter model variant.";
    }
    throw new Error(errMsg);
  }

  const data = await response.json();
  const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text ?? "";

  if (!rawText) {
    throw new Error(
      "Gemini returned an empty structure. Try an alternate topic prompt.",
    );
  }

  try {
    const parsed = JSON.parse(rawText.trim());
    if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    throw new Error("Data structure invalid configuration.");
  } catch (e) {
    throw new Error(
      "Could not cleanly parse quiz data out of the structural JSON pipeline.",
    );
  }
}

/* ─────────────────── QUIZ LOGIC ─────────────────── */
function startQuiz() {
  $("q-total").textContent = state.questions.length;
  $("quiz-level-pill").textContent = capitalize(state.level);
  showScreen("quiz");
  renderQuestion();
}

function renderQuestion() {
  const q = state.questions[state.current];
  const total = state.questions.length;
  const idx = state.current;

  state.answered = false;

  /* Progress */
  const pct = ((idx + 1) / total) * 100;
  $("progress-fill").style.width = `${pct}%`;
  $("q-current").textContent = idx + 1;

  /* Live score */
  $("live-score").textContent = state.score;

  /* Question */
  $("question-num").textContent = `Question ${idx + 1} of ${total}`;
  $("question-text").textContent = q.question;

  /* Reset explanation */
  const expBox = $("explanation-box");
  expBox.classList.remove("show");
  $("explanation-text").textContent = "";

  /* Build options */
  const list = $("options-list");
  list.innerHTML = "";
  const LETTERS = ["A", "B", "C", "D"];

  q.options.forEach((optText, i) => {
    const btn = document.createElement("button");
    btn.className = "option-btn";
    btn.innerHTML = `
      <span class="option-letter">${LETTERS[i]}</span>
      <span class="option-text">${optText}</span>
      <span class="option-result-icon" aria-hidden="true"></span>
    `;
    btn.addEventListener("click", () => handleAnswer(i));
    list.appendChild(btn);
  });

  /* Reset next / skip */
  const nextBtn = $("next-btn");
  nextBtn.disabled = true;
  nextBtn.textContent = idx + 1 === total ? "Finish ✓" : "Next →";

  $("skip-btn").style.display = "";
}

function handleAnswer(selectedIdx) {
  if (state.answered) return;
  state.answered = true;

  const q = state.questions[state.current];
  const correct = q.answer;
  const btns = $("options-list").querySelectorAll(".option-btn");

  btns.forEach((btn, i) => {
    btn.disabled = true;
    const icon = btn.querySelector(".option-result-icon");

    if (i === correct) {
      btn.classList.add("correct");
      icon.textContent = "✓";
    } else if (i === selectedIdx && selectedIdx !== correct) {
      btn.classList.add("wrong");
      icon.textContent = "✗";
    }
  });

  if (selectedIdx === correct) {
    state.score++;
    $("live-score").textContent = state.score;
  }

  /* Show explanation */
  if (q.explanation) {
    $("explanation-text").textContent = q.explanation;
    $("explanation-box").classList.add("show");
  }

  $("next-btn").disabled = false;
  $("skip-btn").style.display = "none";
}

/* Skip */
$("skip-btn").addEventListener("click", () => {
  if (state.answered) return;
  state.skipped++;
  state.answered = true;

  const q = state.questions[state.current];
  const btns = $("options-list").querySelectorAll(".option-btn");

  btns.forEach((btn, i) => {
    btn.disabled = true;
    if (i === q.answer) {
      btn.classList.add("correct");
      btn.querySelector(".option-result-icon").textContent = "✓";
    }
  });

  if (q.explanation) {
    $("explanation-text").textContent = q.explanation;
    $("explanation-box").classList.add("show");
  }

  $("next-btn").disabled = false;
  $("skip-btn").style.display = "none";
});

/* Next */
$("next-btn").addEventListener("click", () => {
  if (!state.answered) return;
  state.current++;

  if (state.current >= state.questions.length) {
    showResults();
  } else {
    renderQuestion();
  }
});

/* ─────────────────── RESULTS ─────────────────── */
function showResults() {
  const total = state.questions.length;
  const score = state.score;
  const pct = Math.round((score / total) * 100);
  const wrong = Math.max(0, total - score - state.skipped);

  $("res-score").textContent = score;
  $("res-denom").textContent = `/ ${total}`;
  $("stat-correct").textContent = score;
  $("stat-wrong").textContent = wrong;
  $("stat-skipped").textContent = state.skipped;

  /* Grade */
  let grade, message, ringColor;
  if (pct >= 90) {
    grade = "🏆 Excellent!";
    message = "Outstanding! You clearly know this topic well.";
    ringColor = "var(--green)";
  } else if (pct >= 70) {
    grade = "🎯 Great Job!";
    message = "Solid performance! A bit more practice and you'll nail it.";
    ringColor = "var(--accent)";
  } else if (pct >= 50) {
    grade = "📚 Keep Going";
    message = "Good effort! Reviewing the material will help you improve.";
    ringColor = "var(--amber)";
  } else {
    grade = "💪 Keep Trying";
    message = "Don't give up! Every attempt makes you stronger.";
    ringColor = "var(--red)";
  }

  $("result-grade").textContent = grade;
  $("result-message").textContent = message;

  /* Animate ring */
  const ring = $("ring-fill");
  const circumference = 270.18;
  ring.style.stroke = ringColor;
  ring.style.strokeDashoffset = circumference;

  showScreen("results");

  setTimeout(() => {
    ring.style.strokeDashoffset = circumference - (pct / 100) * circumference;
  }, 250);
}

/* ─────────────────── RESULT ACTIONS ─────────────────── */
$("retry-btn").addEventListener("click", () => {
  $("setup-error").classList.remove("show");
  showScreen("setup");
});

$("same-topic-btn").addEventListener("click", async () => {
  showScreen("loading");
  $("loading-topic-label").textContent =
    `"${state.topic}" — ${capitalize(state.level)} level`;

  try {
    const questions = await generateQuestions();
    state.questions = questions;
    state.current = 0;
    state.score = 0;
    state.skipped = 0;
    startQuiz();
  } catch (err) {
    showScreen("setup");
    showError($("setup-error"), err.message || "Failed. Please try again.");
  }
});

/* ─────────────────── UTILITIES ─────────────────── */
function showError(el, msg) {
  el.textContent = msg;
  el.classList.add("show");
}

function capitalize(str) {
  return str ? str.charAt(0).toUpperCase() + str.slice(1) : "";
}
