"use strict";
/* Full-text word search over search/<lang>.json, with KWIC snippets, a concordance view and CSV export. */
(() => {
  const $ = id => document.getElementById(id);
  const form = $("text-search");
  if (!form) return;
  const input = $("search-query"), langSelect = $("search-lang"), typeSelect = $("search-type");
  const fromInput = $("search-from"), toInput = $("search-to"), whole = $("search-whole"), matchCase = $("search-case");
  const status = $("search-status"), summary = $("search-summary"), list = $("search-list"), kwic = $("kwic");
  const more = $("search-more"), chart = $("year-chart"), tip = $("year-tip");
  const PAGE = 40, KWIC_PAGE = 300, CONTEXT = 72;
  const cache = new Map();
  let languages = [];
  let result = null, view = "documents", shown = 0, kwicSort = "doc";

  /* ── accent-insensitive patterns ─────────────────────── */
  const fold = text => text.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase();
  const variants = new Map();
  for (let code = 0xc0; code <= 0x24f; code++) {
    const char = String.fromCodePoint(code);
    const base = fold(char);
    if (base.length === 1 && base !== char.toLocaleLowerCase()) {
      if (!variants.has(base)) variants.set(base, new Set());
      variants.get(base).add(char.toLocaleLowerCase()).add(char.toLocaleUpperCase());
    }
  }
  const escapeRegExp = text => text.replace(/[.*+?^${}()|[\]\\\/-]/g, "\\$&");
  function letterPattern(char, exact) {
    if (exact) return escapeRegExp(char);
    const base = fold(char);
    const extra = variants.get(base);
    return extra ? `[${escapeRegExp(base)}${[...extra].map(escapeRegExp).join("")}]` : escapeRegExp(base);
  }
  function termPattern(term, exact, wholeWords) {
    const words = term.trim().split(/\s+/).map(word => {
      const prefix = word.endsWith("*");
      const core = [...word.replace(/\*+$/, "")].map(char => char === "*" ? "[\\p{L}\\p{N}]*" : letterPattern(char, exact)).join("");
      return {core, prefix};
    }).filter(word => word.core);
    if (!words.length) return null;
    const body = words.map(w => w.core + (w.prefix ? "[\\p{L}\\p{N}]*" : "")).join("[\\s\\u00a0]+");
    const last = words[words.length - 1];
    const before = wholeWords || words[0].prefix ? "(?<![\\p{L}\\p{N}])" : "";
    const after = wholeWords && !last.prefix ? "(?![\\p{L}\\p{N}])" : "";
    return new RegExp(before + body + after, exact ? "gu" : "giu");
  }

  /* query syntax: words (AND), "phrases", prefix*, -exclude, a | b */
  function parse(query, exact, wholeWords) {
    const clauses = [], excluded = [], plain = [];
    let pendingOr = false;
    for (const match of query.matchAll(/(-?)"([^"]+)"|(\|)|(-?)(\S+)/g)) {
      if (match[3]) { pendingOr = true; continue; }
      const negative = Boolean(match[1] || match[4]);
      const raw = match[2] ?? match[5];
      if (!raw || raw === "-" ) continue;
      const pattern = termPattern(raw, exact, wholeWords);
      if (!pattern) continue;
      if (negative) { excluded.push(pattern); continue; }
      plain.push(raw.replace(/\*/g, ""));
      if (pendingOr && clauses.length) clauses[clauses.length - 1].push(pattern);
      else clauses.push([pattern]);
      pendingOr = false;
    }
    return {clauses, excluded, plain};
  }

  /* ── data ────────────────────────────────────────────── */
  async function loadLanguage(code) {
    if (!cache.has(code)) {
      cache.set(code, fetch(`search/${code}.json`).then(response => {
        if (!response.ok) throw new Error(`Search index for ${code} unavailable`);
        return response.json();
      }).then(data => ({code, ...data})));
    }
    return cache.get(code);
  }
  function wanted() {
    return langSelect.value === "all" ? languages.map(l => l.language) : [langSelect.value];
  }
  async function corpora() {
    const codes = wanted();
    const pending = codes.filter(code => !cache.has(code));
    if (pending.length) {
      const size = languages.filter(l => pending.includes(l.language)).reduce((sum, l) => sum + l.bytes, 0);
      status.textContent = `Loading ${pending.map(code => languages.find(l => l.language === code)?.label || code).join(" and ")} texts (${(size / 1e6).toFixed(1)} MB before compression)…`;
    }
    const loaded = await Promise.all(codes.map(loadLanguage));
    const types = new Set(loaded.flatMap(corpus => corpus.docs.map(doc => doc[6])));
    const current = typeSelect.value;
    typeSelect.replaceChildren(new Option("All types", ""), ...[...types].sort().map(type => new Option(type, type)));
    typeSelect.value = types.has(current) ? current : "";
    return loaded;
  }

  /* ── search ──────────────────────────────────────────── */
  function ranges(text, patterns) {
    const found = [];
    for (const pattern of patterns) {
      pattern.lastIndex = 0;
      for (const match of text.matchAll(pattern)) if (match[0]) found.push([match.index, match.index + match[0].length]);
    }
    found.sort((a, b) => a[0] - b[0] || b[1] - a[1]);
    const merged = [];
    for (const range of found) {
      const last = merged[merged.length - 1];
      if (last && range[0] <= last[1]) last[1] = Math.max(last[1], range[1]);
      else merged.push([...range]);
    }
    return merged;
  }
  function test(pattern, text) { pattern.lastIndex = 0; return pattern.test(text); }

  async function run({push = true} = {}) {
    const query = input.value.trim();
    if (push) saveURL();
    if (!query) {
      result = null;
      status.textContent = "";
      summary.hidden = true; list.replaceChildren(); kwic.hidden = true; more.hidden = true;
      return;
    }
    const parsed = parse(query, matchCase.checked, whole.checked);
    if (!parsed.clauses.length) {
      status.textContent = "Add at least one word to look for.";
      return;
    }
    let loaded;
    try { loaded = await corpora(); } catch (error) { status.textContent = error.message; return; }
    const from = Number(fromInput.value) || 0, to = Number(toInput.value) || 9999, type = typeSelect.value;
    const positive = parsed.clauses.flat();
    const docs = new Map();
    let occurrences = 0;
    for (const corpus of loaded) {
      const eligible = corpus.docs.map(doc => (!type || doc[6] === type) && (!doc[5] ? !(fromInput.value || toInput.value) : Number(doc[5]) >= from && Number(doc[5]) <= to));
      for (const [index, anchor, section, text] of corpus.passages) {
        if (!eligible[index]) continue;
        if (!parsed.clauses.every(clause => clause.some(pattern => test(pattern, text)))) continue;
        if (parsed.excluded.some(pattern => test(pattern, text))) continue;
        const hits = ranges(text, positive);
        if (!hits.length) continue;
        const key = corpus.code + ":" + index;
        if (!docs.has(key)) {
          const [documentId, agreementId, title, part, href, year, kind, parties] = corpus.docs[index];
          docs.set(key, {documentId, agreementId, title, part, href, year, kind, parties, language: corpus.code, passages: [], hits: 0});
        }
        const doc = docs.get(key);
        doc.passages.push({anchor, section, text, hits});
        doc.hits += hits.length;
        occurrences += hits.length;
      }
    }
    const ordered = [...docs.values()].sort((a, b) => b.hits - a.hits || (b.year || "").localeCompare(a.year || ""));
    result = {query, parsed, docs: ordered, occurrences, passages: ordered.reduce((sum, d) => sum + d.passages.length, 0)};
    shown = 0;
    render();
  }

  /* ── rendering ───────────────────────────────────────── */
  const esc = text => text.replace(/[&<>"]/g, char => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;"}[char]));
  function marked(text, hits, start = 0, end = text.length) {
    let out = "", cursor = start;
    for (const [a, b] of hits) {
      if (b <= start || a >= end) continue;
      out += esc(text.slice(cursor, Math.max(a, start))) + "<mark>" + esc(text.slice(Math.max(a, start), Math.min(b, end))) + "</mark>";
      cursor = Math.min(b, end);
    }
    return out + esc(text.slice(cursor, end));
  }
  function snippet(passage) {
    const [first] = passage.hits;
    const radius = 170;
    let start = Math.max(0, first[0] - radius), end = Math.min(passage.text.length, first[1] + radius);
    if (start > 0) start = passage.text.indexOf(" ", start) + 1 || start;
    if (end < passage.text.length) end = passage.text.lastIndexOf(" ", end) > first[1] ? passage.text.lastIndexOf(" ", end) : end;
    return (start > 0 ? "… " : "") + marked(passage.text, passage.hits, start, end) + (end < passage.text.length ? " …" : "");
  }
  const findParam = () => result.parsed.plain[0] ? "?find=" + encodeURIComponent(result.parsed.plain[0]) : "";
  const passageLink = (doc, passage) => `${doc.href}${findParam()}#${passage.anchor}`;

  function documentCard(doc) {
    const item = document.createElement("li");
    item.className = "search-doc";
    const meta = [doc.year, doc.kind, doc.parties].filter(Boolean).join(" · ");
    const passages = doc.passages.map(p => `<li><a class="hit-link" href="${esc(passageLink(doc, p))}">`
      + `${p.section ? `<span class="hit-section">${esc(p.section)}</span>` : ""}<span class="hit-text">${snippet(p)}</span></a></li>`);
    item.innerHTML = `<header><h3><a href="${esc(doc.href)}${esc(findParam())}">${esc(doc.title)}</a></h3>`
      + (doc.part ? `<p class="search-part">${esc(doc.part)}</p>` : "")
      + `<p class="meta">${esc(meta)}</p><p class="search-count"><strong>${doc.hits}</strong> ${doc.hits === 1 ? "hit" : "hits"} in ${doc.passages.length} ${doc.passages.length === 1 ? "passage" : "passages"}`
      + ` · <a href="records/${esc(doc.agreementId)}.html?view=record">Catalogue record</a></p></header>`
      + `<ol class="hit-list">${passages.slice(0, 3).join("")}</ol>`
      + (passages.length > 3 ? `<details class="hit-more"><summary>Show ${passages.length - 3} more ${passages.length - 3 === 1 ? "passage" : "passages"}</summary><ol class="hit-list">${passages.slice(3).join("")}</ol></details>` : "");
    return item;
  }

  // Hits grouped by article (or section, or numbered paragraph): one row per provision that matches.
  function articleUnits() {
    const units = [];
    for (const doc of result.docs) {
      const groups = new Map();
      for (const p of doc.passages) {
        const label = p.section || "Unnumbered passages";
        if (!groups.has(label)) groups.set(label, {doc, label, passages: [], hits: 0});
        const unit = groups.get(label);
        unit.passages.push(p);
        unit.hits += p.hits.length;
      }
      units.push(...groups.values());
    }
    return units.sort((a, b) => b.hits - a.hits || (b.doc.year || "").localeCompare(a.doc.year || ""));
  }

  function articleCard(unit) {
    const item = document.createElement("li");
    item.className = "search-doc search-article";
    const doc = unit.doc;
    const passages = unit.passages.map(p => `<li><a class="hit-link" href="${esc(passageLink(doc, p))}"><span class="hit-text">${snippet(p)}</span></a></li>`);
    item.innerHTML = `<header><p class="hit-section">${esc(unit.label)}</p>`
      + `<h3><a href="${esc(passageLink(doc, unit.passages[0]))}">${esc(doc.title)}</a></h3>`
      + `<p class="search-count"><strong>${unit.hits}</strong> ${unit.hits === 1 ? "hit" : "hits"} · ${esc([doc.year, doc.kind].filter(Boolean).join(" · "))}</p></header>`
      + `<ol class="hit-list">${passages.slice(0, 2).join("")}</ol>`
      + (passages.length > 2 ? `<details class="hit-more"><summary>${passages.length - 2} more in this provision</summary><ol class="hit-list">${passages.slice(2).join("")}</ol></details>` : "");
    return item;
  }

  function concordance() {
    const lines = [];
    for (const doc of result.docs) for (const p of doc.passages) for (const [a, b] of p.hits) {
      lines.push({doc, passage: p, left: p.text.slice(Math.max(0, a - CONTEXT), a), match: p.text.slice(a, b), right: p.text.slice(b, b + CONTEXT)});
    }
    const reversed = text => [...text.trim()].reverse().join("").toLocaleLowerCase();
    if (kwicSort === "left") lines.sort((x, y) => reversed(x.left).localeCompare(reversed(y.left)));
    if (kwicSort === "right") lines.sort((x, y) => x.right.trim().toLocaleLowerCase().localeCompare(y.right.trim().toLocaleLowerCase()));
    return lines;
  }

  function render() {
    const {docs, occurrences, passages} = result;
    const agreements = new Set(docs.map(d => d.agreementId)).size;
    status.innerHTML = occurrences
      ? `<strong>${occurrences.toLocaleString()}</strong> ${occurrences === 1 ? "hit" : "hits"} in ${passages.toLocaleString()} ${passages === 1 ? "passage" : "passages"} · ${docs.length} ${docs.length === 1 ? "text" : "texts"} of ${agreements} ${agreements === 1 ? "agreement" : "agreements"}`
      : `No passages match <strong>${esc(result.query)}</strong>. Try a shorter word, a prefix with *, or another language.`;
    summary.hidden = !occurrences;
    drawYears();
    list.hidden = view === "kwic";
    kwic.hidden = view !== "kwic";
    $("kwic-sort-label").hidden = view !== "kwic";
    list.replaceChildren(); kwic.replaceChildren();
    shown = 0;
    renderMore();
  }

  function renderMore() {
    if (!result) return;
    if (view === "documents") {
      const next = result.docs.slice(shown, shown + PAGE);
      list.append(...next.map(documentCard));
      shown += next.length;
      more.hidden = shown >= result.docs.length;
      more.textContent = `Show more texts (${result.docs.length - shown} left)`;
    } else if (view === "articles") {
      const units = result.articles || (result.articles = articleUnits());
      const next = units.slice(shown, shown + PAGE);
      list.append(...next.map(articleCard));
      shown += next.length;
      more.hidden = shown >= units.length;
      more.textContent = `Show more articles (${units.length - shown} left)`;
    } else {
      const lines = result.lines || (result.lines = concordance());
      const next = lines.slice(shown, shown + KWIC_PAGE);
      const fragment = document.createDocumentFragment();
      for (const line of next) {
        const row = document.createElement("a");
        row.className = "kwic-line";
        row.href = passageLink(line.doc, line.passage);
        row.innerHTML = `<span class="kwic-left">${esc(line.left)}</span><mark class="kwic-match">${esc(line.match)}</mark>`
          + `<span class="kwic-right">${esc(line.right)}</span><span class="kwic-source">${esc(line.doc.title.slice(0, 60))}${line.doc.title.length > 60 ? "…" : ""}${line.passage.section ? " · " + esc(line.passage.section.slice(0, 40)) : ""}</span>`;
        fragment.append(row);
      }
      kwic.append(fragment);
      shown += next.length;
      more.hidden = shown >= lines.length;
      more.textContent = `Show more lines (${lines.length - shown} left)`;
    }
  }

  function drawYears() {
    const counts = new Map(), texts = new Map();
    let undated = 0;
    for (const doc of result.docs) {
      if (!doc.year) { undated += doc.hits; continue; }
      counts.set(doc.year, (counts.get(doc.year) || 0) + doc.hits);
      texts.set(doc.year, (texts.get(doc.year) || 0) + 1);
    }
    const years = [...counts.keys()].map(Number).sort((a, b) => a - b);
    chart.replaceChildren();
    $("year-note").textContent = undated ? `${undated} undated ${undated === 1 ? "hit" : "hits"} not shown` : "";
    if (!years.length) return;
    const first = years[0], last = years[years.length - 1];
    const max = Math.max(...counts.values());
    chart.setAttribute("aria-label", `Hits by instrument year, ${first} to ${last}. Highest: ${max}.`);
    const bars = document.createElement("div");
    bars.className = "year-bars";
    const span = last - first + 1;
    const step = span <= 16 ? 1 : span <= 40 ? 5 : 10;
    for (let year = first; year <= last; year++) {
      const value = counts.get(String(year)) || 0;
      const column = document.createElement("div");
      column.className = "year-col";
      const slot = document.createElement("div");
      slot.className = "year-slot";
      const bar = document.createElement("button");
      bar.type = "button";
      bar.className = "year-bar";
      bar.disabled = !value;
      bar.style.setProperty("--h", value ? Math.max(3, value / max * 100) + "%" : "0%");
      const count = texts.get(String(year));
      bar.dataset.tip = value ? `${year}: ${value} ${value === 1 ? "hit" : "hits"} in ${count} ${count === 1 ? "text" : "texts"} · click to filter` : `${year}: no hits`;
      bar.setAttribute("aria-label", bar.dataset.tip);
      bar.onclick = () => { fromInput.value = toInput.value = year; run(); };
      slot.append(bar);
      const label = document.createElement("span");
      label.className = "year-label";
      label.textContent = year === first || year === last || year % step === 0 ? String(year) : "";
      column.append(slot, label);
      bars.append(column);
    }
    const scale = document.createElement("div");
    scale.className = "year-scale";
    scale.textContent = `max ${max}`;
    chart.append(scale, bars);
  }
  chart.addEventListener("pointerover", event => {
    const bar = event.target.closest(".year-bar");
    if (!bar) return;
    tip.textContent = bar.dataset.tip;
    tip.hidden = false;
    const box = bar.getBoundingClientRect();
    tip.style.left = Math.min(innerWidth - tip.offsetWidth - 8, Math.max(8, box.left + box.width / 2 - tip.offsetWidth / 2)) + "px";
    tip.style.top = (box.top + scrollY - tip.offsetHeight - 8) + "px";
  });
  chart.addEventListener("pointerout", () => { tip.hidden = true; });

  /* ── CSV export ──────────────────────────────────────── */
  $("search-csv").onclick = () => {
    if (!result) return;
    const lines = result.lines || (result.lines = concordance());
    const cell = value => `"${String(value ?? "").replace(/"/g, '""')}"`;
    const base = new URL(".", location.href).href;
    const rows = [["agreement_id", "document_id", "title", "year", "type", "section", "left", "match", "right", "passage_url"],
      ...lines.map(l => [l.doc.agreementId, l.doc.documentId, l.doc.title, l.doc.year, l.doc.kind, l.passage.section,
        l.left, l.match, l.right, base + l.doc.href + "#" + l.passage.anchor])];
    const blob = new Blob(["﻿" + rows.map(row => row.map(cell).join(",")).join("\r\n")], {type: "text/csv;charset=utf-8"});
    const link = Object.assign(document.createElement("a"), {href: URL.createObjectURL(blob),
      download: `dlima-search-${result.query.replace(/[^\p{L}\p{N}]+/gu, "-").slice(0, 40)}.csv`});
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 2000);
  };

  /* ── state & events ──────────────────────────────────── */
  function saveURL() {
    const params = new URLSearchParams();
    if (input.value.trim()) params.set("q", input.value.trim());
    if (langSelect.value !== "en") params.set("lang", langSelect.value);
    if (typeSelect.value) params.set("type", typeSelect.value);
    if (fromInput.value) params.set("from", fromInput.value);
    if (toInput.value) params.set("to", toInput.value);
    if (!whole.checked) params.set("whole", "0");
    if (matchCase.checked) params.set("case", "1");
    if (view !== "documents") params.set("view", view);
    const query = params.toString();
    history.replaceState(null, "", location.pathname + (query ? "?" + query : ""));
  }
  function applyURL() {
    const params = new URLSearchParams(location.search);
    input.value = params.get("q") || "";
    if (params.get("lang") && [...langSelect.options].some(o => o.value === params.get("lang"))) langSelect.value = params.get("lang");
    fromInput.value = params.get("from") || "";
    toInput.value = params.get("to") || "";
    whole.checked = params.get("whole") !== "0";
    matchCase.checked = params.get("case") === "1";
    setView(["kwic", "articles"].includes(params.get("view")) ? params.get("view") : "documents", false);
    return params.get("type") || "";
  }
  function setView(next, redraw = true) {
    view = next;
    for (const tab of document.querySelectorAll("[data-view]")) tab.setAttribute("aria-selected", String(tab.dataset.view === view));
    if (redraw && result) { render(); saveURL(); }
  }
  for (const tab of document.querySelectorAll("[data-view]")) tab.onclick = () => setView(tab.dataset.view);
  $("kwic-sort").onchange = event => { kwicSort = event.target.value; if (result) { result.lines = null; render(); } };
  more.onclick = renderMore;
  form.addEventListener("submit", event => { event.preventDefault(); run(); });
  let timer;
  input.addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(() => { if (input.value.trim().length !== 1) run(); }, 380); });
  for (const control of [langSelect, typeSelect, whole, matchCase]) control.addEventListener("change", () => run());
  for (const control of [fromInput, toInput]) control.addEventListener("change", () => run());
  for (const example of document.querySelectorAll("[data-example]")) {
    example.onclick = () => { input.value = example.dataset.example; run(); input.focus(); };
  }

  fetch("search/languages.json").then(response => response.json()).then(async data => {
    languages = data;
    const type = applyURL();
    if (input.value.trim()) {
      await corpora();
      typeSelect.value = type;
      run({push: false});
    } else {
      corpora().then(() => { typeSelect.value = type; }).catch(() => {});
    }
  }).catch(() => { status.textContent = "The search index could not be loaded."; });
})();
