/* ============================================================
   app.js — Samvedna
   Reads .txt files from <owner>/<repo>/<postsDir> via GitHub API.
   No upload, no manifest, no cache.
   ============================================================ */

(function () {
  "use strict";

  const cfg = window.BLOG_CONFIG || {};

  const TITLE =
    (cfg.siteName && cfg.siteName.trim()) || "Samvedna";

  const TAGLINE =
    (cfg.tagline && cfg.tagline.trim()) || "A journal of thoughts";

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
    status:   document.getElementById("status")
  };

  const state = { posts: [], index: -1 };

  /* ============================================================
     CONFIG CHECK
     ============================================================ */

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

  /* ============================================================
     DATE HELPERS
     ============================================================ */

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

  /* ============================================================
     GITHUB
     For each file we want the FIRST commit date (the upload date).
     GitHub returns commits newest-first, so the last element is
     the oldest = the commit that first added the file.
     ============================================================ */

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
      oldest?.commit?.committer?.date ||
      oldest?.commit?.author?.date   ||
      null
    );
  }

  /* ============================================================
     LOAD
     ============================================================ */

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
    setStatus("Loading entries…");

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
        throw new Error(
          `GitHub API returned ${listRes.status}. Check owner/repo in config.js.`
        );
      }

      const listing = await listRes.json();
      if (!Array.isArray(listing)) {
        throw new Error("Unexpected response from GitHub.");
      }

      const files = listing.filter(
        (f) => f.type === "file" && /\.txt$/i.test(f.name)
      );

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
          console.warn("[samvedna] failed:", file.name, err);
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
        setStatus(
          posts.length + " entr" + (posts.length > 1 ? "ies" : "y") + " loaded."
        );
      } else {
        setStatus("No entries could be loaded.", true);
      }

      render();

    } catch (err) {
      console.error("[samvedna]", err);
      state.posts = [];
      state.index = -1;
      setStatus(err.message || "Failed to load entries.", true);
      render();
    }
  }

  /* ============================================================
     RENDER
     ============================================================ */

  function renderList() {
    els.list.innerHTML = "";

    if (!state.posts.length) {
      const li = document.createElement("li");
      li.className = "empty";
      li.textContent = "No entries";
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
      els.caption.textContent = "No entries yet";
      els.date.textContent = "";
      els.content.textContent =
        "Upload a .txt file to the \"" + (cfg.postsDir || "posts") +
        "/\" folder of your GitHub repository. " +
        "Then reload this page.";
      els.position.textContent = "";
      els.prev.disabled = true;
      els.next.disabled = true;
      document.title = TITLE;
      return;
    }

    els.caption.textContent = post.caption;
    els.date.textContent = formatDate(post.date);
    els.date.title = formatDateTime(post.date);
    els.content.textContent = post.content;
    els.position.textContent = (state.index + 1) + " / " + state.posts.length;
    els.prev.disabled = state.index <= 0;
    els.next.disabled = state.index >= state.posts.length - 1;
    document.title = post.caption + " · " + TITLE;
  }

  function render() {
    renderList();
    renderPost();
  }

  /* ============================================================
     NAVIGATION
     ============================================================ */

  function showPost(i) {
    if (i < 0 || i >= state.posts.length) return;
    state.index = i;
    render();
    try {
      history.replaceState(
        null, "", "#" + encodeURIComponent(state.posts[i].caption)
      );
    } catch (e) { /* ignore on file:// */ }
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  /* ============================================================
     WIRE UP
     ============================================================ */

  els.title.textContent   = TITLE;
  els.tagline.textContent = TAGLINE;

  els.prev.addEventListener("click", () => showPost(state.index - 1));
  els.next.addEventListener("click", () => showPost(state.index + 1));

  document.addEventListener("keydown", (e) => {
    if (e.target.matches("input, textarea, select")) return;
    if (e.key === "ArrowLeft")  { e.preventDefault(); showPost(state.index - 1); }
    if (e.key === "ArrowRight") { e.preventDefault(); showPost(state.index + 1); }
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
