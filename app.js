(() => {
  "use strict";

  const KEY = String((window.APP_CONFIG && window.APP_CONFIG.TMDB_KEY) || "").trim();
  const API = "https://api.themoviedb.org/3";
  const IMG = "https://image.tmdb.org/t/p/w342";
  const MAX_SEEDS = 3;

  const state = {
    mode: "movie",
    duo: false,
    people: [[], []], // each seed: {id, title, year}
    genreNames: {},   // id -> name (movie + tv merged)
    genreLists: { movie: [], tv: [] },
  };

  const $ = (id) => document.getElementById(id);
  const names = ["You", "Your partner"];
  let runId = 0; // id of the latest recommend() run; older runs must not touch the page
  let restoreId = 0; // id of the latest restoreFromHash() call
  let linkNotice = ""; // message about a share link, shown once its results load

  function el(tag, props, ...kids) {
    const n = document.createElement(tag);
    if (props) for (const [k, v] of Object.entries(props)) {
      if (k === "class") n.className = v;
      else if (k.startsWith("on")) n.addEventListener(k.slice(2), v);
      else n.setAttribute(k, v);
    }
    for (const k of kids) n.append(k);
    return n;
  }

  async function tmdb(path, params = {}) {
    const url = new URL(API + path);
    const headers = { accept: "application/json" };
    if (KEY.length > 40) headers.Authorization = "Bearer " + KEY;
    else url.searchParams.set("api_key", KEY);
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 15000);
    let res;
    try { res = await fetch(url, { headers, signal: ctl.signal }); }
    catch (e) {
      throw new Error(e && e.name === "AbortError" ? "TMDB took too long. Try again." : "Couldn't reach TMDB. Check your connection.");
    } finally { clearTimeout(timer); }
    if (res.status === 401) throw new Error("TMDB rejected the API key. Check config.js.");
    if (!res.ok) throw new Error("TMDB request failed (" + res.status + ").");
    return res.json();
  }

  const titleOf = (i) => i.title || i.name || "Untitled";
  const yearOf = (i) => String(i.release_date || i.first_air_date || "").slice(0, 4);

  function setStatus(msg, isError) {
    const s = $("status");
    s.textContent = msg || "";
    s.className = "status" + (isError ? " error" : "");
  }

  /* ---------- seed pickers ---------- */

  function renderChips(p) {
    const box = $("chips" + p);
    box.replaceChildren();
    for (const s of state.people[p]) {
      box.append(el("span", { class: "chip" },
        s.title + (s.year ? " (" + s.year + ")" : ""),
        el("button", {
          type: "button", "aria-label": "Remove " + s.title,
          onclick: () => { state.people[p] = state.people[p].filter((x) => x.id !== s.id); renderChips(p); },
        }, "×")));
    }
    const n = state.people[p].length;
    $("hint" + p).textContent = n >= MAX_SEEDS ? "That's 3. Remove one to swap it." : "Pick up to 3 (" + n + " chosen).";
  }

  function setupSearch(p) {
    const input = $("q" + p), drop = $("drop" + p);
    let timer = 0, seq = 0;

    const close = () => { drop.hidden = true; drop.replaceChildren(); };

    input.addEventListener("input", () => {
      clearTimeout(timer);
      const q = input.value.trim();
      if (q.length < 2 || !KEY || state.people[p].length >= MAX_SEEDS) { close(); return; }
      timer = setTimeout(async () => {
        if (input.value.trim() !== q) return; // box was cleared or changed (e.g. mode switch)
        const mine = ++seq;
        const reqMode = state.mode;
        try {
          const data = await tmdb("/search/" + state.mode, { query: q, include_adult: "false" });
          if (mine !== seq || reqMode !== state.mode || input.value.trim() !== q) return;
          drop.replaceChildren();
          drop.dataset.q = q; // the text this list was built for
          const items = data.results.slice(0, 6);
          if (!items.length) drop.append(el("li", { class: "none" }, "No matches"));
          for (const it of items) {
            drop.append(el("li", null, el("button", {
              type: "button",
              onclick: () => {
                if (state.people[p].length < MAX_SEEDS && !state.people[p].some((x) => x.id === it.id)) {
                  state.people[p].push({ id: it.id, title: titleOf(it), year: yearOf(it) });
                  renderChips(p);
                }
                input.value = "";
                close();
              },
            }, titleOf(it) + (yearOf(it) ? " (" + yearOf(it) + ")" : ""))));
          }
          drop.hidden = false;
        } catch (e) { if (mine === seq && reqMode === state.mode) setStatus(e.message, true); }
      }, 250);
    });
    input.addEventListener("keydown", (e) => {
      if (e.key === "Escape") close();
      const first = drop.querySelector("button");
      if (e.key === "Enter" && first && drop.dataset.q === input.value.trim()) { e.preventDefault(); first.click(); }
      if (e.key === "ArrowDown" && first) { e.preventDefault(); first.focus(); }
    });
    drop.addEventListener("keydown", (e) => {
      const btns = [...drop.querySelectorAll("button")];
      const i = btns.indexOf(document.activeElement);
      if (e.key === "ArrowDown") { e.preventDefault(); (btns[i + 1] || btns[i]).focus(); }
      else if (e.key === "ArrowUp") { e.preventDefault(); (i > 0 ? btns[i - 1] : input).focus(); }
      else if (e.key === "Escape") { close(); input.focus(); }
    });
    document.addEventListener("click", (e) => { if (!e.target.closest("#person" + p + " .search")) close(); });
  }

  /* ---------- genres ---------- */

  async function loadGenres() {
    const [m, t] = await Promise.all([tmdb("/genre/movie/list"), tmdb("/genre/tv/list")]);
    state.genreLists.movie = m.genres;
    state.genreLists.tv = t.genres;
    for (const g of [...m.genres, ...t.genres]) state.genreNames[g.id] = g.name;
    fillGenreSelect();
  }

  function fillGenreSelect() {
    const sel = $("genre");
    const keep = sel.value;
    sel.replaceChildren(el("option", { value: "" }, "Any"));
    for (const g of state.genreLists[state.mode]) sel.append(el("option", { value: String(g.id) }, g.name));
    if ([...sel.options].some((o) => o.value === keep)) sel.value = keep;
  }

  /* ---------- recommendation ---------- */

  async function personProfile(seeds, mode) {
    const rows = await Promise.all(seeds.map(async (s) => {
      const [d, r] = await Promise.all([
        tmdb("/" + mode + "/" + s.id),
        tmdb("/" + mode + "/" + s.id + "/recommendations"),
      ]);
      return { seed: s, genres: (d.genres || []).map((g) => g.id), recs: r.results || [] };
    }));

    // Genre weights: share of this person's seeds that have each genre.
    const gw = {};
    for (const r of rows) for (const g of new Set(r.genres)) gw[g] = (gw[g] || 0) + 1 / rows.length;

    // Recommendation hits, weighted by rank, with the seed titles that produced them.
    const pool = new Map();
    for (const r of rows) {
      r.recs.forEach((it, k) => {
        const e = pool.get(it.id) || { item: it, hit: 0, from: [] };
        e.hit += 1 - k / (r.recs.length + 5);
        e.from.push(r.seed.title);
        pool.set(it.id, e);
      });
    }
    return { gw, pool, seedIds: new Set(seeds.map((s) => s.id)) };
  }

  function scoreFor(profile, item) {
    const e = profile.pool.get(item.id);
    const gids = item.genre_ids || [];
    const affinity = gids.length ? gids.reduce((a, g) => a + (profile.gw[g] || 0), 0) / gids.length : 0;
    return (e ? e.hit : 0) + affinity * 1.5 + (item.vote_average || 0) / 10;
  }

  function runtimeText(d, mode) {
    if (mode === "movie") {
      if (!d.runtime) return "";
      const h = Math.floor(d.runtime / 60), m = d.runtime % 60;
      return ((h ? h + "h " : "") + (m ? m + "m" : "")).trim();
    }
    const ep = (d.episode_run_time && d.episode_run_time[0]) || (d.last_episode_to_air && d.last_episode_to_air.runtime);
    const seasons = d.number_of_seasons ? d.number_of_seasons + (d.number_of_seasons === 1 ? " season" : " seasons") : "";
    return [ep ? ep + " min/ep" : "", seasons].filter(Boolean).join(" · ");
  }

  async function recommend() {
    const who = state.duo ? [0, 1] : [0];
    for (const p of who) {
      if (!state.people[p].length) {
        setStatus("Add at least one title for " + (who.length > 1 ? names[p].toLowerCase() : "yourself") + " first." +
          (linkNotice ? " " + linkNotice.trim() : ""), true);
        linkNotice = "";
        return;
      }
    }
    const btn = $("go");
    // Snapshot everything this run depends on, so edits made while it loads can't leak in.
    const snap = {
      mode: state.mode, duo: state.duo,
      seeds: state.people.map((l) => l.slice()),
      genre: $("genre").value, rating: $("minRating").value, runtime: $("maxRuntime").value,
    };
    const mode = snap.mode;
    const notice = linkNotice.trim();
    linkNotice = "";
    const run = ++runId;
    $("copy").hidden = true; // shown again only after a successful render
    btn.disabled = true;
    $("results").replaceChildren();
    setStatus("Finding your picks…");
    try {
      const profiles = await Promise.all(who.map((p) => personProfile(snap.seeds[p], mode)));
      const seedIds = new Set(profiles.flatMap((pr) => [...pr.seedIds]));
      const union = new Map();
      for (const pr of profiles) for (const [id, e] of pr.pool) if (!union.has(id)) union.set(id, e.item);

      const genre = Number(snap.genre) || 0;
      const minRating = Number(snap.rating) || 0;
      const maxRuntime = mode === "movie" ? Number(snap.runtime) || 0 : 0;

      const pass = (minVotes) => [...union.values()].filter((it) =>
        !seedIds.has(it.id) &&
        (it.vote_count || 0) >= minVotes &&
        (it.vote_average || 0) >= minRating &&
        (!genre || (it.genre_ids || []).includes(genre)));
      // Prefer well-voted titles; fall back to newer ones when the pool is thin.
      let cands = pass(150);
      if (cands.length < 6) cands = pass(30);

      const scored = cands.map((it) => {
        const s = profiles.map((pr) => scoreFor(pr, it));
        return { it, score: s.length > 1 ? Math.sqrt(s[0] * s[1]) : s[0] };
      }).sort((a, b) => b.score - a.score).slice(0, 16);

      const detailed = await Promise.all(scored.map(async (c) => {
        try { return { ...c, d: await tmdb("/" + mode + "/" + c.it.id) }; }
        catch { return { ...c, d: {} }; }
      }));

      if (run !== runId) return; // a newer run, or a mode switch, replaced this one

      const finalists = detailed
        .filter((c) => !maxRuntime || (c.d.runtime && c.d.runtime <= maxRuntime))
        .slice(0, 6);

      if (!finalists.length) {
        setStatus("Nothing matched those filters. Try a lower rating" +
        (mode === "movie" ? ", a different genre, or any length." : " or a different genre.") + (notice ? " " + notice : ""), true);
        return;
      }
      setStatus(notice, !!notice);
      renderResults(finalists, profiles, who);
      updateHash(snap);
      $("copy").hidden = false;
    } catch (e) {
      if (run === runId) setStatus(e.message, true);
    } finally {
      if (run === runId) btn.disabled = false;
    }
  }

  function reasonLines(item, profiles, who) {
    const lines = [];
    profiles.forEach((pr, i) => {
      const e = pr.pool.get(item.id);
      const label = who.length > 1 ? names[who[i]] : "You";
      if (e) {
        const verb = who.length > 1 && label !== "You" ? "likes" : "like";
        lines.push(label + " " + verb + " " + [...new Set(e.from)].join(", ") + ", and viewers of that often pick this.");
      }
    });
    const shared = (item.genre_ids || []).filter((g) => profiles.some((pr) => (pr.gw[g] || 0) > 0));
    if (shared.length) lines.push("Same genres as your picks: " + shared.map((g) => state.genreNames[g]).filter(Boolean).join(", ") + ".");
    if (who.length > 1) {
      const both = profiles.every((pr) => pr.pool.has(item.id));
      const from = profiles.map((pr, i) => (pr.pool.has(item.id) ? who[i] : -1)).filter((i) => i >= 0);
      lines.unshift(both ? "A match for both of you."
        : from.length ? "Comes from " + (from[0] === 0 ? "your" : "your partner's") + " picks; its genres also suit the other."
        : "Its genres suit both of you.");
    }
    return lines.slice(0, 3);
  }

  function renderResults(finalists, profiles, who) {
    const box = $("results");
    box.replaceChildren();
    for (const c of finalists) {
      const it = c.it;
      const poster = it.poster_path
        ? el("img", { class: "poster", src: IMG + it.poster_path, alt: "Poster for " + titleOf(it), loading: "lazy" })
        : el("div", { class: "poster empty" }, "No poster");
      const meta = [yearOf(it), it.vote_average ? "★ " + it.vote_average.toFixed(1) : "", runtimeText(c.d, state.mode)].filter(Boolean).join(" · ");
      const why = el("ul", { class: "why" });
      for (const l of reasonLines(it, profiles, who)) why.append(el("li", null, l));
      const body = el("div", null, el("h3", null, titleOf(it)), el("div", { class: "meta" }, meta), why);
      if (it.overview) body.append(el("p", { class: "overview" }, it.overview));
      box.append(el("article", { class: "card" }, poster, body));
    }
    box.firstChild && box.firstChild.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }

  /* ---------- share link ---------- */

  function updateHash(snap) {
    const p = new URLSearchParams();
    p.set("m", snap.mode);
    p.set("a", snap.seeds[0].map((s) => s.id).join(","));
    if (snap.duo) p.set("b", snap.seeds[1].map((s) => s.id).join(","));
    if (snap.genre) p.set("g", snap.genre);
    p.set("r", snap.rating);
    if (snap.mode === "movie" && snap.runtime !== "0") p.set("t", snap.runtime);
    history.replaceState(null, "", "#" + p.toString());
  }

  async function restoreFromHash() {
    if (location.hash.length <= 1) return false;
    const p = new URLSearchParams(location.hash.slice(1));
    const mode = p.get("m");
    if (mode !== "movie" && mode !== "tv") return false;
    const ids = (v) => (v || "").split(",").map(Number).filter((n) => Number.isInteger(n) && n > 0).slice(0, MAX_SEEDS);
    const a = ids(p.get("a")), b = ids(p.get("b"));
    if (!a.length) return false;

    const rid = ++restoreId;
    runId++; // cancel any run still loading, as a mode switch does
    if (KEY) $("go").disabled = false;
    $("results").replaceChildren();
    $("copy").hidden = true;
    setStatus("");
    linkNotice = "";
    for (const q of [0, 1]) { $("q" + q).value = ""; $("drop" + q).hidden = true; $("drop" + q).replaceChildren(); }
    setMode(mode);
    document.querySelector('input[name="mode"][value="' + mode + '"]').checked = true;
    setDuo(b.length > 0);
    $("duo").checked = b.length > 0;
    fillGenreSelect();
    // Reset filters first so ones the link leaves out don't carry over from the last search.
    $("genre").value = ""; $("minRating").value = "7"; $("maxRuntime").value = "0";
    if ([...$("genre").options].some((o) => o.value === p.get("g"))) $("genre").value = p.get("g");
    if (["0", "6", "7", "8"].includes(p.get("r"))) $("minRating").value = p.get("r");
    if (["0", "100", "120", "150"].includes(p.get("t"))) $("maxRuntime").value = p.get("t");

    await Promise.all([[0, a], [1, b]].map(async ([i, list]) => {
      const out = await Promise.all(list.map(async (id) => {
        try { const d = await tmdb("/" + mode + "/" + id); return { id, title: titleOf(d), year: yearOf(d) }; }
        catch { return null; }
      }));
      if (rid !== restoreId) return; // a newer link was opened meanwhile
      state.people[i] = out.filter(Boolean);
      const lost = out.length - state.people[i].length;
      if (lost) linkNotice += "Couldn't load " + lost + (lost === 1 ? " title" : " titles") + " from this link. ";
      renderChips(i);
    }));
    return rid === restoreId;
  }

  /* ---------- mode / duo ---------- */

  function setMode(m) {
    state.mode = m;
    $("runtimeWrap").hidden = m !== "movie";
    fillGenreSelect();
  }

  function setDuo(on) {
    state.duo = on;
    $("person1").hidden = !on;
  }

  /* ---------- init ---------- */

  async function init() {
    for (const p of [0, 1]) { setupSearch(p); renderChips(p); }

    document.querySelectorAll('input[name="mode"]').forEach((r) => r.addEventListener("change", () => {
      if (!r.checked) return;
      setMode(r.value);
      runId++; // abandon any run still loading for the previous mode
      restoreId++; // and any share-link restore still loading
      linkNotice = "";
      if (KEY) $("go").disabled = false;
      state.people = [[], []];
      renderChips(0); renderChips(1);
      for (const p of [0, 1]) { $("q" + p).value = ""; $("drop" + p).hidden = true; $("drop" + p).replaceChildren(); }
      $("results").replaceChildren();
      $("copy").hidden = true;
      setStatus("");
    }));
    $("duo").addEventListener("change", (e) => setDuo(e.target.checked));
    $("go").addEventListener("click", recommend);
    $("copy").addEventListener("click", async () => {
      // The address bar holds the hash of the results on screen (set in recommend()).
      try { await navigator.clipboard.writeText(location.href); setStatus("Link copied."); }
      catch { setStatus("Copy this page's address from your browser's address bar."); }
    });

    if (!KEY) {
      const b = $("banner");
      b.hidden = false;
      b.textContent = "Add your free TMDB API key in config.js to turn this on (themoviedb.org > Settings > API).";
      $("go").disabled = true;
      return;
    }

    window.addEventListener("hashchange", async () => {
      try { if (await restoreFromHash()) await recommend(); }
      catch (e) { setStatus(e.message, true); }
    });

    try {
      await loadGenres();
      if (await restoreFromHash()) await recommend();
    } catch (e) { setStatus(e.message, true); }
  }

  init();
})();
