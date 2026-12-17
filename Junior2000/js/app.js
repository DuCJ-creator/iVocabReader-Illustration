/* Junior 2000 — static picture-book reader (no server, no build step).
   Four books, 20 readings. English + per-sentence Traditional Chinese
   toggle + English read-aloud (en-US). Bold vocabulary words come from
   each story's marks[] (token_index counts word tokens only, punctuation
   excluded); tapping one shows its part of speech, Chinese meaning and
   the unit it belongs to. Reading progress is kept in localStorage. */
(function () {
  "use strict";

  var CATALOG = window.JUNIOR2000_CATALOG || [];
  var BY_ID = {};
  CATALOG.forEach(function (c) { BY_ID[c.id] = c; });
  var BOOKS = ["I", "II", "III", "IV"];
  var PROGRESS_KEY = "junior2000-progress";
  var ZH_KEY = "junior2000-show-zh";
  var SLOW_KEY = "junior2000-slow";
  var cache = {};
  var current = null; // {story, sentences:[{el,en}]} while reading

  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }
  function imgPath(id, name) { return "images/" + id + "/" + name + ".webp"; }

  /* ---------------- progress ---------------- */
  function loadProgress() {
    try { return JSON.parse(localStorage.getItem(PROGRESS_KEY) || "{}") || {}; }
    catch (e) { return {}; }
  }
  function saveProgress(id, pct, done) {
    var all = loadProgress();
    var prev = all[id] || {};
    all[id] = {
      pct: Math.max(prev.pct || 0, Math.round(pct * 100)),
      done: !!(prev.done || done)
    };
    try { localStorage.setItem(PROGRESS_KEY, JSON.stringify(all)); } catch (e) {}
    return all[id];
  }
  function statusText(p) {
    if (!p || !p.pct) return '<span class="status">未讀</span>';
    if (p.done || p.pct >= 95) return '<span class="status done">✓ 已讀完</span>';
    return '<span class="status">閱讀中 ' + p.pct + '%</span>';
  }

  /* ---------------- speech (en-US) ---------------- */
  var SPEECH_OK = "speechSynthesis" in window &&
    typeof SpeechSynthesisUtterance !== "undefined";
  var speechSession = 0;
  function isSlow() { return localStorage.getItem(SLOW_KEY) === "1"; }
  function pickVoice() {
    var voices = window.speechSynthesis.getVoices(), i;
    for (i = 0; i < voices.length; i++)
      if (voices[i].lang === "en-US") return voices[i];
    for (i = 0; i < voices.length; i++)
      if (voices[i].lang.indexOf("en") === 0) return voices[i];
    return null;
  }
  if (SPEECH_OK) window.speechSynthesis.addEventListener("voiceschanged", pickVoice);

  function clearSpeaking() {
    document.querySelectorAll(".sent.speaking").forEach(function (el) {
      el.classList.remove("speaking");
    });
  }
  function stopSpeech() {
    speechSession += 1;
    if (SPEECH_OK) window.speechSynthesis.cancel();
    clearSpeaking();
  }
  // items: [{text, el}] read in order; only the English sentence text is
  // spoken, never the vocabulary markings.
  function speakList(items) {
    if (!SPEECH_OK || !items.length) return;
    var session = ++speechSession;
    window.speechSynthesis.cancel();
    var step = function (idx) {
      if (speechSession !== session) return;
      clearSpeaking();
      if (idx >= items.length) return;
      var item = items[idx];
      if (item.el) {
        item.el.classList.add("speaking");
        item.el.scrollIntoView({ block: "center", behavior: "smooth" });
      }
      var utter = new SpeechSynthesisUtterance(item.text);
      utter.lang = "en-US";
      utter.rate = isSlow() ? 0.75 : 1;
      var voice = pickVoice();
      if (voice) utter.voice = voice;
      utter.onend = utter.onerror = function () { step(idx + 1); };
      window.speechSynthesis.speak(utter);
    };
    step(0);
  }
  function speakWord(word) {
    speakList([{ text: word, el: null }]);
  }

  /* ---------------- vocabulary marks ---------------- */
  var TRIM_RE = /^[.,;:!?()\[\]{}"“”‘’—–\-…]+|[.,;:!?()\[\]{}"“”‘’—–\-…]+$/g;
  function cleanToken(t) {
    return t.replace(TRIM_RE, "").replace(/’/g, "'").toLowerCase();
  }
  // Character span [start,end) of a mark inside its sentence, or null.
  // token_index counts whitespace-separated tokens that contain a letter
  // or digit (punctuation-only tokens do not count); a multi-word form
  // spans that many tokens. If the span does not match the recorded form,
  // fall back to finding the form as a standalone phrase in the sentence.
  function markSpan(en, mark) {
    var tokens = [], re = /\S+/g, m;
    while ((m = re.exec(en)) !== null) {
      if (/[A-Za-z0-9]/.test(m[0]))
        tokens.push({ start: m.index, end: m.index + m[0].length, text: m[0] });
    }
    var n = String(mark.form).trim().split(/\s+/).length;
    var first = tokens[mark.token_index];
    var last = tokens[mark.token_index + n - 1];
    if (first && last) {
      var got = tokens.slice(mark.token_index, mark.token_index + n)
        .map(function (t) { return cleanToken(t.text); }).join(" ");
      var want = String(mark.form).trim().split(/\s+/)
        .map(cleanToken).join(" ");
      if (got === want) return [first.start, last.end];
    }
    var pattern = String(mark.form).trim().split(/\s+/)
      .map(function (w) {
        return w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      }).join("\\s+");
    var hit = new RegExp("(?<![A-Za-z-])" + pattern + "(?![A-Za-z-])", "i")
      .exec(en);
    if (hit) return [hit.index, hit.index + hit[0].length];
    if (window.console && console.warn)
      console.warn("Vocabulary mark not found: " + mark.form + " in: " + en);
    return null;
  }

  // Sentence HTML with bold, tappable vocabulary words.
  function sentenceHtml(story, paraIdx, sentIdx, en) {
    var spans = [];
    story.marks.forEach(function (mark, markIdx) {
      if (mark.para !== paraIdx || mark.sent !== sentIdx) return;
      var span = markSpan(en, mark);
      if (span) spans.push({ start: span[0], end: span[1], markIdx: markIdx });
    });
    spans.sort(function (a, b) { return a.start - b.start; });
    var html = "", pos = 0;
    spans.forEach(function (sp) {
      if (sp.start < pos) return; // overlapping mark: keep the first
      var raw = en.slice(sp.start, sp.end);
      var lead = (raw.match(/^[.,;:!?()\[\]{}"“”‘’—–\-…]+/) || [""])[0];
      var trail = (raw.slice(lead.length)
        .match(/[.,;:!?()\[\]{}"“”‘’—–\-…]+$/) || [""])[0];
      var core = raw.slice(lead.length, raw.length - trail.length);
      if (!core) return;
      html += esc(en.slice(pos, sp.start)) + esc(lead) +
        '<b class="vocab" data-mark="' + sp.markIdx + '" role="button" ' +
        'tabindex="0" title="點按看單字">' + esc(core) + "</b>" + esc(trail);
      pos = sp.end;
    });
    return html + esc(en.slice(pos));
  }

  /* ---------------- word popover ---------------- */
  function closePopover() {
    document.getElementById("popover-root").innerHTML = "";
  }
  function showWord(mark) {
    var root = document.getElementById("popover-root");
    var formNote = mark.form &&
      mark.form.toLowerCase() !== String(mark.word).toLowerCase()
      ? "文中形式：" + esc(mark.form) + "　" : "";
    root.innerHTML =
      '<div class="pop-backdrop"></div><div class="pop" role="dialog">' +
      '<button class="close" aria-label="關閉">×</button>' +
      "<h3>" + esc(mark.word) + "</h3>" +
      '<div><span class="pos">' + esc(mark.pos) + '</span>' +
      '<span class="gloss">' + esc(mark.gloss_zh) + "</span></div>" +
      '<p class="unit">' + formNote + "所屬單元：" + esc(mark.unit_id) + "</p>" +
      '<button class="btn primary" id="pop-speak">🔊 唸這個單字</button></div>';
    root.querySelector(".pop-backdrop").addEventListener("click", closePopover);
    root.querySelector(".close").addEventListener("click", closePopover);
    root.querySelector("#pop-speak").addEventListener("click", function () {
      speakWord(mark.word);
    });
  }

  /* ---------------- shared chrome ---------------- */
  function footerHtml() {
    return '<footer class="site">' +
      "<p>提問、觀察、發現。Ask. Observe. Discover.</p>" +
      '<p><a href="https://ducj-creator.github.io/gaoyou-FRP/projects/science/">' +
      "共舞科學園 · To Dance with Science</a></p>" +
      "<p>線上閱讀，尊重版權 · © Tr. Shirley Du 杜老師，保留所有權利</p>" +
      "</footer>";
  }
  function fixImages(scope) {
    scope.querySelectorAll("img[data-ph]").forEach(function (img) {
      img.addEventListener("error", function () {
        var ph = document.createElement("div");
        ph.className = "ph";
        ph.textContent = img.getAttribute("data-ph");
        img.replaceWith(ph);
      });
    });
  }

  /* ---------------- home / catalog ---------------- */
  function renderHome() {
    stopSpeech();
    current = null;
    document.title = "Junior 2000 線上繪本 · 共舞科學園 To Dance with Science";
    var progress = loadProgress();
    var doneCount = CATALOG.filter(function (c) {
      var p = progress[c.id];
      return p && (p.done || p.pct >= 95);
    }).length;
    var totalVocab = CATALOG.reduce(function (s, c) { return s + c.vocabCount; }, 0);
    var html =
      '<main class="wrap"><header class="hero">' +
      '<p class="eyebrow">共舞科學園 · TO DANCE WITH SCIENCE</p>' +
      "<h1>Junior 2000 線上繪本</h1>" +
      '<p class="slogan">提問、觀察、發現。Ask. Observe. Discover.</p>' +
      '<p class="meta">四冊共 20 篇閱讀 · 英文故事 · 中文翻譯 · 英文朗讀<br>' +
      "粗體單字點按看詞性與中文 · Tr. Shirley Du 杜老師</p>" +
      '<p class="progress-summary">已讀完 ' + doneCount + " / " + CATALOG.length +
      " 篇 · 全書用到單字 " + totalVocab.toLocaleString() + " 個</p></header>";
    BOOKS.forEach(function (book) {
      var items = CATALOG.filter(function (c) { return c.book === book; });
      if (!items.length) return;
      html += '<section><div class="book-head"><h2>Book ' + book + "</h2>" +
        "<span>第 " + book + " 冊 · " + items.length + " 篇 · " +
        items[0].range + " – " + items[items.length - 1].range + "</span></div>" +
        '<div class="cards">';
      items.forEach(function (c) {
        html += '<a class="card" href="#/story/' + c.id + '">' +
          '<div class="cover"><img data-ph="' + c.id + '" src="' +
          imgPath(c.id, "cover") + '" alt="' + esc(c.titleEn) + ' 封面" loading="lazy"></div>' +
          '<div class="body"><span class="range">' + c.id + " · " + c.range + "</span>" +
          "<h3>" + esc(c.titleEn) + "</h3>" +
          '<p class="zh">' + esc(c.titleZh) + "</p>" +
          '<p class="facts"><span>用到單字 ' + c.vocabCount + " 個</span>" +
          "<span>" + c.paragraphCount + " 段</span>" +
          statusText(progress[c.id]) + "</p></div></a>";
      });
      html += "</div></section>";
    });
    html += "</main>" + footerHtml();
    var app = document.getElementById("app");
    app.innerHTML = html;
    fixImages(app);
    window.scrollTo(0, 0);
  }

  /* ---------------- reader ---------------- */
  function showZhDefault() { return localStorage.getItem(ZH_KEY) !== "0"; }

  function renderStory(story) {
    var meta = BY_ID[story.id] || {};
    document.title = story.title_en + " · Junior 2000 線上繪本";
    var zhOn = showZhDefault();
    var html =
      '<div class="topbar"><div class="topbar-in">' +
      '<a class="btn" href="#/">← 目錄</a>' +
      '<button class="btn primary" id="btn-read-all">🔊 朗讀整篇</button>' +
      '<button class="btn" id="btn-stop">⏹ 停止</button>' +
      '<button class="btn" id="btn-slow" aria-pressed="' + isSlow() + '">🐢 慢速</button>' +
      '<span class="spacer"></span>' +
      '<button class="btn" id="btn-zh" aria-pressed="' + zhOn + '">中文翻譯</button>' +
      '</div><div class="read-progress"><i id="read-bar"></i></div></div>' +
      '<main class="reader">' +
      '<span class="range">Book ' + story.book + " · " + story.id + " · " +
      (meta.range || "") + "</span>" +
      "<h1>" + esc(story.title_en) + "</h1>" +
      '<p class="title-zh">' + esc(story.title_zh) + "</p>" +
      '<p class="facts">涵蓋單元 ' + story.unit_ids.join("、") +
      " · 本篇用到單字 " + story.marks.length + " 個（粗體，點按看詞性／中文／所屬單元）" +
      " · Tr. Shirley Du 杜老師</p>" +
      '<p class="course-link"><a href="https://ducj-creator.github.io/iVocab-Self-Practice/Junior2000ns.html?unit=' + story.id + '" target="_blank" rel="noopener">自然科學課程（' + story.id + "）</a></p>" +
      '<figure class="illus"><img data-ph="' + story.id + '" src="' +
      imgPath(story.id, "cover") + '" alt="' + esc(story.title_en) + ' 封面"></figure>';

    story.paragraphs.forEach(function (para, pIdx) {
      html += '<figure class="illus"><img data-ph="' + story.id + " · " +
        (pIdx + 1) + '" src="' + imgPath(story.id, "p" + (pIdx + 1)) +
        '" alt="插圖 ' + (pIdx + 1) + '" loading="lazy"></figure>' +
        '<div class="para">';
      para.sentences.forEach(function (sent, sIdx) {
        html += '<p class="sent" id="sent-' + pIdx + "-" + sIdx + '">' +
          '<span class="en">' + sentenceHtml(story, pIdx, sIdx, sent.en) + "</span>" +
          '<span class="sent-tools">' +
          '<button class="mini speak-one" data-p="' + pIdx + '" data-s="' + sIdx +
          '" title="朗讀這一句">🔊</button>' +
          '<button class="mini zh-one" aria-pressed="' + zhOn +
          '" title="這一句的中文">中</button></span>' +
          '<span class="zh"' + (zhOn ? "" : " hidden") + ">" + esc(sent.zh) +
          "</span></p>";
      });
      html += "</div>";
    });

    // Vocabulary used in this reading, grouped by unit.
    var byUnit = {};
    story.marks.forEach(function (mark, i) {
      (byUnit[mark.unit_id] = byUnit[mark.unit_id] || []).push(i);
    });
    html += '<section class="endbox"><h2>本篇用到的單字（' + story.marks.length +
      " 個）</h2>";
    story.unit_ids.forEach(function (unitId) {
      var idxs = byUnit[unitId];
      if (!idxs || !idxs.length) return;
      html += '<div class="vocab-group"><h3>' + esc(unitId) + "（" + idxs.length +
        ' 個）</h3><div class="chips">';
      idxs.forEach(function (i) {
        html += '<button class="chip" data-mark="' + i + '">' +
          esc(story.marks[i].word) + "</button>";
      });
      html += "</div></div>";
    });
    html += '<p><button class="btn primary" id="btn-done">✓ 我讀完了</button></p>' +
      '<p class="course-link"><a href="https://ducj-creator.github.io/iVocab-Self-Practice/Junior2000ns.html?unit=' + story.id + '" target="_blank" rel="noopener">進入自然科學課程（' + story.id + "）</a></p></section>";

    var idx = CATALOG.findIndex(function (c) { return c.id === story.id; });
    var prev = CATALOG[idx - 1], next = CATALOG[idx + 1];
    html += '<nav class="pager">';
    html += prev
      ? '<a href="#/story/' + prev.id + '"><small>← 上一篇 · ' + prev.id + " · " +
        prev.range + "</small>" + esc(prev.titleEn) + "</a>"
      : "<span></span>";
    html += next
      ? '<a class="next" href="#/story/' + next.id + '"><small>下一篇 · ' + next.id +
        " · " + next.range + " →</small>" + esc(next.titleEn) + "</a>"
      : "<span></span>";
    html += "</nav></main>" + footerHtml();

    var app = document.getElementById("app");
    app.innerHTML = html;
    fixImages(app);
    window.scrollTo(0, 0);
    current = { story: story };
    saveProgress(story.id, 0.01, false);
    wireReader(story);
    updateReadBar();
  }

  function wireReader(story) {
    document.getElementById("btn-read-all").addEventListener("click", function () {
      var items = [];
      story.paragraphs.forEach(function (para, pIdx) {
        para.sentences.forEach(function (sent, sIdx) {
          items.push({
            text: sent.en,
            el: document.getElementById("sent-" + pIdx + "-" + sIdx)
          });
        });
      });
      speakList(items);
    });
    document.getElementById("btn-stop").addEventListener("click", stopSpeech);
    var slowBtn = document.getElementById("btn-slow");
    slowBtn.addEventListener("click", function () {
      var next = !isSlow();
      try { localStorage.setItem(SLOW_KEY, next ? "1" : "0"); } catch (e) {}
      slowBtn.setAttribute("aria-pressed", String(next));
    });
    var zhBtn = document.getElementById("btn-zh");
    zhBtn.addEventListener("click", function () {
      var next = zhBtn.getAttribute("aria-pressed") !== "true";
      zhBtn.setAttribute("aria-pressed", String(next));
      try { localStorage.setItem(ZH_KEY, next ? "1" : "0"); } catch (e) {}
      document.querySelectorAll(".sent").forEach(function (el) {
        el.querySelector(".zh").hidden = !next;
        el.querySelector(".zh-one").setAttribute("aria-pressed", String(next));
      });
    });
    document.querySelectorAll(".speak-one").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var p = +btn.getAttribute("data-p"), s = +btn.getAttribute("data-s");
        speakList([{
          text: story.paragraphs[p].sentences[s].en,
          el: document.getElementById("sent-" + p + "-" + s)
        }]);
      });
    });
    document.querySelectorAll(".zh-one").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var zh = btn.closest(".sent").querySelector(".zh");
        zh.hidden = !zh.hidden;
        btn.setAttribute("aria-pressed", String(!zh.hidden));
      });
    });
    document.querySelectorAll("[data-mark]").forEach(function (el) {
      var open = function () {
        showWord(story.marks[+el.getAttribute("data-mark")]);
      };
      el.addEventListener("click", open);
      el.addEventListener("keydown", function (ev) {
        if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); open(); }
      });
    });
    document.getElementById("btn-done").addEventListener("click", function () {
      saveProgress(story.id, 1, true);
      this.textContent = "✓ 已記錄讀完";
      updateReadBar();
    });
    if (!SPEECH_OK) {
      ["btn-read-all", "btn-stop", "btn-slow"].forEach(function (id) {
        document.getElementById(id).disabled = true;
      });
    }
  }

  function updateReadBar() {
    var bar = document.getElementById("read-bar");
    if (!bar || !current) return;
    var doc = document.documentElement;
    var max = doc.scrollHeight - window.innerHeight;
    var pct = max > 0 ? Math.min(1, window.scrollY / max) : 1;
    bar.style.width = Math.round(pct * 100) + "%";
    saveProgress(current.story.id, pct, pct >= 0.95);
  }
  var scrollTick = false;
  window.addEventListener("scroll", function () {
    if (scrollTick) return;
    scrollTick = true;
    requestAnimationFrame(function () { scrollTick = false; updateReadBar(); });
  }, { passive: true });
  document.addEventListener("keydown", function (ev) {
    if (ev.key === "Escape") closePopover();
  });

  /* ---------------- routing ---------------- */
  function route() {
    closePopover();
    var m = location.hash.match(/^#\/story\/([A-Za-z0-9-]+)/) ||
      (function(){ var q = /[?&]unit=([A-Za-z0-9-]+)/.exec(location.search || ""); return q ? ["", q[1]] : null; })();
    if (!m || !BY_ID[m[1]]) { renderHome(); return; }
    var id = m[1];
    stopSpeech();
    if (cache[id]) { renderStory(cache[id]); return; }
    document.getElementById("app").innerHTML =
      '<main class="wrap"><p class="loading">載入中…</p></main>';
    fetch("data/" + id + ".json")
      .then(function (r) {
        if (!r.ok) throw new Error(r.status);
        return r.json();
      })
      .then(function (story) { cache[id] = story; renderStory(story); })
      .catch(function () {
        document.getElementById("app").innerHTML =
          '<main class="wrap"><p class="loading">這一篇載入失敗，' +
          '<a href="#/">回目錄</a>再試一次。</p></main>';
      });
  }
  window.addEventListener("hashchange", route);
  route();
})();
