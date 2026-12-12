/* ============================================================
   app.js — reads .txt files from <owner>/<repo>/<postsDir>
   using the GitHub public API. No upload, no manifest, no cache.

   Reading view never scrolls: long posts are split into pages
   that fit the visible .post-content area. Two nav rows:
     • content-nav  — flip pages WITHIN the current post
     • reader-nav   — jump to OTHER posts (older / newer)
   A separate posts/advertisement.txt is shown in the ad slot
   at the bottom of the page.
   ============================================================ */

(function () {
  "use strict";

  const cfg = window.BLOG_CONFIG || {};

  const els = {
    title:    document.getElementById("siteTitle"),
    tagline:  document.getElementById("siteTagline"),
    list:     document.getElementById("postList"),
    count:    document.getElementById("postCount"),
    caption:  document.getElementById("postCaption"),
    date:     document.getElementById("postDate"),
    content:  document.getElementById("postContent"),
    prev:     document.getElementById("prevBtn"),
    next:     document.getElementById("nextBtn"),
    position: document.getElementById("position"),
    status:   document.getElementById("status"),
    contentNav:      document.getElementById("contentNav"),
    contentPrev:     document.getElementById("contentPrevBtn"),
    contentNext:     document.getElementById("contentNextBtn"),
    contentPosition: document.getElementById("contentPosition"),
    adSlot:    document.getElementById("adSlot"),
    adContent: document.getElementById("adContent")
  };

  const state = { posts: [], index: -1 };

  // Pagination state for the currently displayed post.
  //   pages = [{start, end}] character slices of post.content
  //   page  = index of the currently shown slice
  const pag = { key: null, pages: [], page: 0, measurer: null, retries: 0 };

  /* ---------- config check ---------- */

  function configProblem() {
    if (!cfg.owner || cfg.owner === "YOUR-GITHUB-USERNAME") {
      return "config.js: replace YOUR-GITHUB-USERNAME with your GitHub username.";
    }
    if (!cfg.repo || cfg.repo === "YOUR-REPO-NAME") {
      return "config.js: replace YOUR-REPO-NAME with your repository name.";
    }
    return null;
  }

  function setStatus(msg, isError) {
    els.status.textContent = msg || "";
    els.status.style.color = isError ? "#c0392b" : "";
  }

  /* ---------- dates ---------- */

  function formatDate(iso) {
    if (!iso) return "";
    const d = new Date(iso);
    if (isNaN(d.getTime())) return "";
    return d.toLocaleDateString(undefined, {
      year: "numeric", month: "short", day: "numeric"
    });
  }

  function formatDateTime(iso) {
    if (!iso) return "";
    const d = new Date(iso);
    return isNaN(d.getTime()) ? "" : d.toLocaleString();
  }

  /* ---------- GitHub ----------
     For each file we want the FIRST commit date (the upload date).
     GitHub returns commits newest-first, so the last element is
     the oldest = the commit that first added the file.
     ------------------------------- */

  async function fetchUploadDate(fileName) {
    const { owner, repo, branch, postsDir } = cfg;
    const path = `${postsDir}/${fileName}`;
    const url =
      `https://api.github.com/repos/${owner}/${repo}/commits` +
      `?path=${encodeURIComponent(path)}` +
      `&sha=${encodeURIComponent(branch)}` +
      `&per_page=100`;

    const res = await fetch(url, {
      headers: { Accept: "application/vnd.github+json" }
    });
    if (!res.ok) return null;

    let commits;
    try { commits = await res.json(); }
    catch (e) { return null; }
    if (!Array.isArray(commits) || !commits.length) return null;

    const oldest = commits[commits.length - 1];
    return (
      (oldest && oldest.commit && oldest.commit.committer &&
        oldest.commit.committer.date) ||
      (oldest && oldest.commit && oldest.commit.author &&
        oldest.commit.author.date) ||
      null
    );
  }

  const isAdFile = (name) => /^advertisement\.txt$/i.test(name);

  /* ---------- load ---------- */

  async function load() {
    const problem = configProblem();
    if (problem) {
      state.posts = [];
      state.index = -1;
      setStatus(problem, true);
      render();
      return;
    }

    const { owner, repo, branch, postsDir } = cfg;
    setStatus("Loading posts from GitHub…");

    try {
      /* 1. List .txt files in posts/ */
      const listUrl =
        `https://api.github.com/repos/${owner}/${repo}/contents/` +
        `${encodeURIComponent(postsDir)}?ref=${encodeURIComponent(branch)}`;

      const listRes = await fetch(listUrl, {
        headers: { Accept: "application/vnd.github+json" }
      });

      if (listRes.status === 404) {
        throw new Error(
          `Folder "${postsDir}/" not found in ${owner}/${repo} on branch "${branch}". ` +
          `Make sure the repo is public and the folder exists.`
        );
      }
      if (listRes.status === 403) {
        throw new Error(
          "GitHub API rate limit reached. Wait 5–10 minutes and reload the page."
        );
      }
      if (!listRes.ok) {
        throw new Error(`GitHub API returned ${listRes.status}. Check owner/repo in config.js.`);
      }

      const listing = await listRes.json();
      if (!Array.isArray(listing)) {
        throw new Error("Unexpected response from GitHub.");
      }

      // Regular posts exclude advertisement.txt; the ad is loaded separately.
      const files = listing.filter(
        (f) => f.type === "file" && /\.txt$/i.test(f.name) && !isAdFile(f.name)
      );
      const adFile = listing.find(
        (f) => f.type === "file" && isAdFile(f.name)
      );

      // Fetch the advertisement in parallel with the posts.
      loadAdvertisement(adFile);

      if (!files.length) {
        state.posts = [];
        state.index = -1;
        setStatus(`No .txt files found in "${postsDir}/".`);
        render();
        return;
      }

      /* 2. Fetch each file's upload date + content in parallel */
      const results = await Promise.all(files.map(async (file) => {
        try {
          const [date, contentRes] = await Promise.all([
            fetchUploadDate(file.name),
            fetch(file.download_url, { cache: "no-cache" })
          ]);
          if (!contentRes.ok) return null;
          const content = await contentRes.text();

          return {
            caption: file.name.replace(/\.txt$/i, ""),
            date,
            time:  date ? Date.parse(date) : 0,
            content
          };
        } catch (err) {
          console.warn("[blog] failed:", file.name, err);
          return null;
        }
      }));

      const posts = results.filter(Boolean);

      /* 3. Sort oldest → newest */
      posts.sort((a, b) => {
        if (a.time !== b.time) return a.time - b.time;
        return a.caption.localeCompare(b.caption);
      });

      state.posts = posts;
      state.index = posts.length ? posts.length - 1 : -1;

      if (posts.length) {
        setStatus(posts.length + " post" + (posts.length > 1 ? "s" : "") + " loaded.");
      } else {
        setStatus("No posts could be loaded.", true);
      }

      render();

    } catch (err) {
      console.error("[blog]", err);
      state.posts = [];
      state.index = -1;
      setStatus(err.message || "Failed to load posts.", true);
      render();
    }
  }

  async function loadAdvertisement(adFile) {
    els.adSlot.classList.add("is-empty");
    els.adContent.textContent = "";
    if (!adFile || !adFile.download_url) return;
    try {
      const res = await fetch(adFile.download_url, { cache: "no-cache" });
      if (!res.ok) return;
      const text = (await res.text()).trim();
      if (text) {
        els.adContent.textContent = text;
        els.adSlot.classList.remove("is-empty");
      }
    } catch (e) { /* leave the empty placeholder */ }
  }

  /* ---------- pagination (no-scroll reading) ----------
     The visible .post-content has a fixed height and overflow:hidden.
     To avoid a scrollbar we split the post text into slices that
     each fit that height. A hidden clone with identical font and
     width is used to measure how much text fits. */

  function ensureMeasurer() {
    if (!pag.measurer) {
      const m = document.createElement("div");
      m.className = "post-content post-content--measure";
      m.setAttribute("aria-hidden", "true");
      document.body.appendChild(m);
      pag.measurer = m;
    }
    return pag.measurer;
  }

  function computePages(text) {
    const real = els.content;
    const targetH = real.clientHeight;
    const width = real.clientWidth;
    if (targetH <= 0 || width <= 0) return null; // not laid out yet

    const m = ensureMeasurer();
    m.style.width = width + "px";

    const n = text.length;
    if (n === 0) return [{ start: 0, end: 0 }];

    const pages = [];
    let pos = 0;
    while (pos < n) {
      // If even a single character does not fit, force one so we
      // always make progress (extremely small viewport case).
      m.textContent = text.slice(pos, pos + 1);
      if (m.scrollHeight > targetH) {
        pages.push({ start: pos, end: pos + 1 });
        pos += 1;
        continue;
      }

      // Binary search the largest `end` in (pos, n] that still fits.
      let lo = pos + 1, hi = n, best = pos + 1;
      while (lo <= hi) {
        const mid = Math.floor((lo + hi) / 2);
        m.textContent = text.slice(pos, mid);
        if (m.scrollHeight <= targetH) {
          best = mid;
          lo = mid + 1;
        } else {
          hi = mid - 1;
        }
      }
      pages.push({ start: pos, end: best });
      pos = best;
    }
    m.textContent = "";
    return pages;
  }

  function ensurePages() {
    const post = state.posts[state.index];
    if (!post) { pag.key = null; pag.pages = []; pag.page = 0; return; }
    const real = els.content;
    const key =
      state.index + ":" + post.content.length + ":" +
      real.clientWidth + "x" + real.clientHeight;
    if (pag.key !== key) {
      pag.pages = []; // clear any stale slices
      const pages = computePages(post.content);
      if (!pages) return;        // layout not ready; caller defers
      pag.key = key;
      pag.pages = pages;
      if (pag.page >= pages.length) pag.page = 0;
    }
  }

  function renderContentPage() {
    const post = state.posts[state.index];
    if (!post) {
      els.content.textContent = "";
      els.contentNav.classList.add("is-hidden");
      els.contentPrev.disabled = true;
      els.contentNext.disabled = true;
      els.contentPosition.textContent = "";
      return;
    }
    ensurePages();
    if (!pag.pages.length) {
      // Layout not ready yet — retry on the next frame (bounded).
      if (pag.retries < 60) {
        pag.retries += 1;
        requestAnimationFrame(renderContentPage);
      } else {
        pag.retries = 0;
        els.content.textContent = post.content;
        els.contentNav.classList.add("is-hidden");
      }
      return;
    }
    pag.retries = 0;

    const pg = pag.pages[pag.page] || pag.pages[0];
    els.content.textContent = post.content.slice(pg.start, pg.end);
    els.contentPosition.textContent =
      "Page " + (pag.page + 1) + " / " + pag.pages.length;
    els.contentPrev.disabled = pag.page <= 0;
    els.contentNext.disabled = pag.page >= pag.pages.length - 1;
    // Keep the page row visible even for single-page posts: hiding it
    // would resize the reading area AFTER pagination was computed and
    // make the last page overflow. A stable height = no scroll.
    els.contentNav.classList.remove("is-hidden");
  }

  function showPage(i) {
    ensurePages();
    if (!pag.pages.length) return;
    if (i < 0 || i >= pag.pages.length) return;
    pag.page = i;
    renderContentPage();
  }

  /* ---------- render ---------- */

  function renderList() {
    els.list.innerHTML = "";

    if (!state.posts.length) {
      const li = document.createElement("li");
      li.className = "empty";
      li.textContent = "No posts";
      els.list.appendChild(li);
      els.count.textContent = "0";
      return;
    }

    /* Sidebar shows newest first */
    for (let i = state.posts.length - 1; i >= 0; i--) {
      const post = state.posts[i];
      const li  = document.createElement("li");
      const btn = document.createElement("button");

      btn.type = "button";
      btn.className = "post-item" + (i === state.index ? " is-active" : "");

      const title = document.createElement("span");
      title.className = "post-item-title";
      title.textContent = post.caption;

      const date = document.createElement("span");
      date.className = "post-item-date";
      date.textContent = formatDate(post.date) || "Undated";

      btn.append(title, date);
      btn.addEventListener("click", () => showPost(i));
      li.appendChild(btn);
      els.list.appendChild(li);
    }

    els.count.textContent = String(state.posts.length);
  }

  function renderPost() {
    const post = state.posts[state.index];

    if (!post) {
      els.caption.textContent = "No posts yet";
      els.date.textContent = "";
      els.content.textContent =
        "Upload a .txt file to the \"" + (cfg.postsDir || "posts") +
        "/\" folder of your GitHub repository. Then reload this page.";
      els.position.textContent = "";
      els.prev.disabled = true;
      els.next.disabled = true;
      els.contentNav.classList.add("is-hidden");
      els.contentPrev.disabled = true;
      els.contentNext.disabled = true;
      els.contentPosition.textContent = "";
      document.title = "My TXT Blog";
      return;
    }

    els.caption.textContent = post.caption;
    els.date.textContent = formatDate(post.date);
    els.date.title = formatDateTime(post.date);
    els.position.textContent = (state.index + 1) + " / " + state.posts.length;
    els.prev.disabled = state.index <= 0;
    els.next.disabled = state.index >= state.posts.length - 1;
    document.title = post.caption + " · My TXT Blog";

    renderContentPage();
  }

  function render() {
    renderList();
    renderPost();
  }

  /* ---------- navigation ---------- */

  function showPost(i) {
    if (i < 0 || i >= state.posts.length) return;
    state.index = i;
    // Start reading the newly opened post from its first page.
    pag.key = null;
    pag.page = 0;
    render();
    try {
      history.replaceState(null, "", "#" + encodeURIComponent(state.posts[i].caption));
    } catch (e) { /* ignore on file:// */ }
  }

  /* ---------- wire up ---------- */

  if (cfg.owner && cfg.repo) {
    els.title.textContent = "My TXT Blog";
    els.tagline.textContent = cfg.owner + "/" + cfg.repo;
  }

  els.prev.addEventListener("click", () => showPost(state.index - 1));
  els.next.addEventListener("click", () => showPost(state.index + 1));
  els.contentPrev.addEventListener("click", () => showPage(pag.page - 1));
  els.contentNext.addEventListener("click", () => showPage(pag.page + 1));

  // Keyboard:
  //   ↑ / PageUp   → previous page within the post
  //   ↓ / PageDown → next page within the post
  //   ←            → older post
  //   →            → newer post
  document.addEventListener("keydown", (e) => {
    if (e.target.matches && e.target.matches("input, textarea, select")) return;
    switch (e.key) {
      case "ArrowUp":
      case "PageUp":
        e.preventDefault(); showPage(pag.page - 1); break;
      case "ArrowDown":
      case "PageDown":
        e.preventDefault(); showPage(pag.page + 1); break;
      case "ArrowLeft":
        e.preventDefault(); showPost(state.index - 1); break;
      case "ArrowRight":
        e.preventDefault(); showPost(state.index + 1); break;
    }
  });

  // Recompute pages on resize; keep the reader near the same spot.
  let resizeTimer = null;
  window.addEventListener("resize", () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      const post = state.posts[state.index];
      if (!post) return;
      const charStart =
        (pag.pages[pag.page] && pag.pages[pag.page].start) || 0;
      pag.key = null;
      ensurePages();
      if (pag.pages.length) {
        let idx = 0;
        for (let i = 0; i < pag.pages.length; i++) {
          if (pag.pages[i].start <= charStart) idx = i; else break;
        }
        pag.page = idx;
      }
      renderContentPage();
    }, 150);
  });

  load().then(() => {
    const hash = decodeURIComponent(location.hash.slice(1) || "");
    if (!hash || !state.posts.length) return;
    const found = state.posts.findIndex(
      (p) => p.caption.toLowerCase() === hash.toLowerCase()
    );
    if (found >= 0) showPost(found);
  });
})();
