"use strict";

const project = JSON.parse(document.getElementById("similarity-data").textContent);
const fields = Object.fromEntries([
  "form", "mode", "agreement", "target", "language", "part", "unit", "other",
  "unit-field", "other-field", "part-field", "party", "type", "from", "to", "cutoff",
  "coverage", "count", "list", "more", "examples", "scope", "workspace", "comparison",
  "panes", "diff", "score", "key", "link", "table", "texts", "terms",
].map(name => [name, document.getElementById(`similarity-${name}`)]));
const names = new Intl.DisplayNames(["en"], {type:"language"});
const records = project.scope_records;
const loading = new Map();
const indices = new Map();
const textFiles = new Map();
const textLoading = new Map();
const pageSize = 20;
let results = [], visible = pageSize, revision = 0, controlRevision = 0;
let selected = -1, workspaceRevision = 0, opened = null;

function element(tag, text, into) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (into) into.append(node);
  return node;
}

function link(text, href, into) {
  const anchor = element("a", text, into);
  anchor.href = href;
  return anchor;
}

function options(select, choices, placeholder, desired = select.value) {
  select.replaceChildren(new Option(placeholder, ""), ...choices.map(([value, name]) => new Option(name, value)));
  select.value = choices.some(([value]) => value === desired) ? desired : "";
}

function loadScript(cache, registrations, key, path) {
  if (!cache.has(key)) {
    cache.set(key, new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = path;
      script.onload = () => {
        if (registrations.has(key)) resolve(registrations.get(key));
        else reject(new Error("This edition file could not be read."));
      };
      script.onerror = () => {
        cache.delete(key);
        reject(new Error("This edition file could not be loaded."));
      };
      document.head.append(script);
    }));
  }
  return cache.get(key);
}

function provisionIndex(language) {
  if (!project.provisions[language]) return Promise.resolve(null);
  return loadScript(loading, indices, language, `provisions-${language}.js`);
}

window.registerProvisions = (language, index) => {
  for (const [level, items] of Object.entries(index)) {
    index[level] = items.map(([id, path, source, title, part, hasText, reader, page, end, features]) =>
      ({id, path, source, title, part, hasText, reader, page, end, features, kind:level, language}));
  }
  indices.set(language, index);
};

window.registerComparisonText = ([id, blocks, articles]) => textFiles.set(id, {blocks, articles});

const asOptions = list => list.map(value => [value, value]);
const pairs = ids => [...new Set(ids)].map(id => [id, records[id].title])
  .sort((a, b) => a[1].localeCompare(b[1]));
options(fields.party, asOptions([...new Set(Object.values(records).flatMap(r => r.parties))].sort()), "Any party");
options(fields.type, asOptions([...new Set(Object.values(records).map(r => r.type))].sort()), "All types");
fields.coverage.textContent = `${Object.keys(project.records).length} instruments in whole-agreement comparisons. ` +
  Object.entries(project.provisions).map(([lang, counts]) =>
    `${names.of(lang)}: ${counts.article.toLocaleString()} articles or sections, ${counts.paragraph.toLocaleString()} paragraphs`).join(" · ");

async function updateScope(wanted = {}) {
  const revision = ++controlRevision;
  const mode = fields.mode.value;
  const provision = mode !== "document";
  fields["unit-field"].hidden = fields["other-field"].hidden = fields["part-field"].hidden = !provision;
  const languages = Object.keys(provision ? project.provisions : project.coverage);
  options(fields.language, languages.map(lang => [lang, names.of(lang)]),
    provision ? "Choose a language" : "All languages", wanted.language || fields.language.value);
  if (provision && !fields.language.value) fields.language.value = languages.includes("en") ? "en" : languages[0] || "";
  const index = provision ? await provisionIndex(fields.language.value) : null;
  if (revision !== controlRevision) return null;
  const units = (index?.[mode] || []).filter(unit => fields.part.value === "all" || String(unit.part) === fields.part.value);
  const choices = pairs(provision ? units.map(unit => unit.id) : Object.keys(project.records));
  options(fields.agreement, choices, provision ? "Choose an agreement" : "Any agreement", wanted.agreement || fields.agreement.value);
  options(fields.target, choices, "All eligible agreements", wanted.target || fields.target.value);
  if (provision) {
    for (const [side, picker] of [["agreement", "unit"], ["target", "other"]]) {
      const relevant = units.filter(unit => unit.id === fields[side].value);
      options(fields[picker], relevant.map(unit => [unit.path, unit.title]), "All provisions", wanted[picker] || fields[picker].value);
      fields[picker].disabled = !relevant.length;
    }
  }
  return units;
}

function instrumentMatches(id) {
  const item = records[id];
  const year = Number(item.date?.slice(0,4));
  return (!fields.party.value || item.parties.includes(fields.party.value)) &&
    (!fields.type.value || item.type === fields.type.value) &&
    (!fields.from.value || year >= Number(fields.from.value)) &&
    (!fields.to.value || !!year && year <= Number(fields.to.value));
}

function documentMatches(minimum) {
  const left = fields.agreement.value, right = fields.target.value, language = fields.language.value;
  return project.pairs.filter(result => {
    if (result.score < minimum || (language && result.language !== language) ||
        (fields.texts.checked && !result.evidence.every(hit => hit.reader))) return false;
    return [[result.left, result.right], [result.right, result.left]].some(([a,b]) =>
      (!left || a === left) && (!right || b === right) && (left ? instrumentMatches(b) : instrumentMatches(a) && instrumentMatches(b)));
  }).map(result => ({...result, ...(left && result.right === left ?
    {left: result.right, right: result.left, evidence: [...result.evidence].reverse()} : {})}));
}

async function provisionMatches(units, minimum, current) {
  const anchor = fields.agreement.value, target = fields.target.value;
  const first = fields.unit.value, second = fields.other.value;
  if (!anchor) return null;
  const start = units.filter(unit => unit.id === anchor && (!first || unit.path === first) && (!fields.texts.checked || unit.hasText));
  const candidates = units.filter(unit => (target ? unit.id === target : unit.id !== anchor) &&
    (!second || unit.path === second) && instrumentMatches(unit.id) && (!fields.texts.checked || unit.hasText));
  const postings = new Map();
  candidates.forEach(({features}, row) => {
    for (let i = 0; i < features.length; i += 2) {
      const feature = features[i];
      if (!postings.has(feature)) postings.set(feature, []);
      postings.get(feature).push(row, features[i + 1]);
    }
  });
  const result = [];
  const scores = new Float64Array(candidates.length);
  let frameStart = performance.now();
  for (const query of start) {
    const touched = [];
    for (let i = 0; i < query.features.length; i += 2) {
      const hits = postings.get(query.features[i]) || [];
      const value = query.features[i + 1];
      for (let p = 0; p < hits.length; p += 2) {
        const row = hits[p];
        if (!scores[row]) touched.push(row);
        scores[row] += value * hits[p + 1];
      }
    }
    const nearest = [];
    const rows = first && second && minimum === 0 && candidates.length === 1 ? [0] : touched;
    for (const row of rows) {
      const score = Math.min(1, scores[row] / 1e6);
      if (score >= minimum && query.path !== candidates[row].path) {
        nearest.push({score, left:query.id, right:candidates[row].id, a:query, b:candidates[row]});
      }
    }
    for (const row of touched) scores[row] = 0;
    nearest.sort((a,b) => b.score - a.score);
    result.push(...nearest.slice(0, 4));
    if (performance.now() - frameStart > 18) {
      await new Promise(resolve => setTimeout(resolve, 0));
      if (current !== revision) return [];
      frameStart = performance.now();
    }
  }
  return result.sort((a,b) => b.score - a.score);
}

function comparisonUnits(result) {
  return result.a ? [result.a, result.b] : [result.left, result.right].map((id, i) => {
    const evidence = result.evidence[i];
    return {id, path:evidence.reader, reader:!!evidence.reader, hasText:!!evidence.reader,
      source:evidence.source, title:"Supporting passage", kind:"paragraph", language:result.language};
  });
}

function documentText(id) {
  return loadScript(textLoading, textFiles, id, `compare-text/${id}.js`);
}

async function readUnit(unit) {
  if (!unit.hasText) return null;
  const [path, anchor] = unit.path.split("#");
  const rendition = path.split("/").at(-1).replace(/\.html$/, "");
  const text = await documentText(rendition);
  const members = unit.kind === "article" ? text.articles[anchor] : [[rendition, [anchor]]];
  if (!members) throw new Error("The article could not be found in this edition.");
  const parts = await Promise.all(members.map(async ([id, anchors]) => {
    const edition = await documentText(id);
    return anchors.map(anchor => {
      const [kind, text, cells, source] = edition.blocks[anchor];
      return {kind, text, cells, source, path:`agreements/${id}.html#${anchor}`};
    });
  }));
  return parts.flat();
}

function pageRange(unit) {
  if (!unit.page) return "";
  return unit.end > unit.page ? `PDF pages ${unit.page}–${unit.end}` : `PDF page ${unit.page}`;
}

function addMarks(node, text, marks) {
  if (!marks) node.textContent = text;
  else for (const [tag, value] of marks) {
    if (tag) element(tag, value, node);
    else node.append(document.createTextNode(value));
  }
}

function renderBlocks(body, blocks, marks) {
  let table = null;
  for (const [index, block] of blocks.entries()) {
    if (block.kind === "tr" && block.cells) {
      if (!table) {
        const scroller = element("div", "", body);
        scroller.className = "comparison-table-scroll";
        table = element("tbody", "", element("table", "", scroller));
      }
      const row = element("tr", "", table);
      for (const cell of block.cells) element("td", cell, row);
      continue;
    }
    table = null;
    const blockNode = element(/^h[1-6]$/.test(block.kind) ? "h4" : "p", "", body);
    addMarks(blockNode, block.text, marks?.[index]);
  }
}

function comparisonSide(unit, index, state, into) {
  const section = element("section", "", into);
  section.className = "comparison-side";
  const header = element("header", "", section);
  element("p", index === 0 ? "First text" : "Second text", header).className = "comparison-side-label";
  link(records[unit.id].title, `records/${unit.id}.html`, element("h3", "", header));
  element("p", [unit.title, pageRange(unit)].filter(Boolean).join(" · "), header).className = "comparison-locator";
  const links = element("p", "", header);
  links.className = "comparison-sources";
  if (unit.reader) link("Open in reader", unit.path, links);
  link("Official or publisher source", unit.source, links);
  const body = element("article", "", section);
  body.className = "comparison-body";
  body.tabIndex = 0;
  body.lang = unit.language;
  body.setAttribute("aria-label", `Full text, ${records[unit.id].title}`);
  const marks = fields.diff.checked ? opened?.marks?.[index] : null;
  if (state?.blocks) {
    renderBlocks(body, state.blocks, marks);
  } else {
    element("p", state ? state.message : "Loading text…", body).className = "muted";
  }
}

function drawPanes(keepPosition = false) {
  if (!opened) return;
  const scroll = keepPosition ? [...fields.panes.querySelectorAll(".comparison-body")].map(body => body.scrollTop) : [];
  fields.panes.replaceChildren();
  opened.units.forEach((unit, i) => comparisonSide(unit, i, opened.sides?.[i], fields.panes));
  if (scroll.length) fields.panes.querySelectorAll(".comparison-body").forEach((body, i) => { body.scrollTop = scroll[i]; });
  fields.diff.disabled = !opened.marks;
  fields.key.hidden = !opened.marks || !fields.diff.checked;
}

function pairLink(result) {
  const common = {mode:fields.mode.value, language:fields.language.value || result.language || result.a?.language || "",
    agreement:result.left, target:result.right, cutoff:"0"};
  if (result.a) Object.assign(common, {unit:result.a.path, other:result.b.path});
  return "?" + new URLSearchParams(common);
}

// Whole agreements: line up every article (or, without articles, every paragraph) of the first text with its closest
// counterpart in the second, one-to-one, and mark the wording changes pair by pair.
const ALIGN_MIN = 0.08, ALIGN_PAGE = 12;
let aligned = null;

function dot(a, b) {
  let total = 0;
  for (let i = 0; i < a.features.length; i += 2) total += a.features[i + 1] * (b.weights.get(a.features[i]) || 0);
  return Math.min(1, total / 1e6);
}

async function alignTexts(result, current) {
  const index = await provisionIndex(result.language);
  if (!index || current !== workspaceRevision) return null;
  for (const level of ["article", "paragraph"]) {
    const pick = id => (index[level] || []).filter(unit => unit.id === id && unit.hasText && unit.part === 0);
    const left = pick(result.left), right = pick(result.right);
    if (level === "article" && (left.length < 2 || right.length < 2)) continue;
    if (!left.length || !right.length || left.length * right.length > 400000) return null;
    for (const unit of right) {
      unit.weights = new Map();
      for (let i = 0; i < unit.features.length; i += 2) unit.weights.set(unit.features[i], unit.features[i + 1]);
    }
    const scored = [];
    left.forEach((a, i) => right.forEach((b, j) => { const score = dot(a, b); if (score >= ALIGN_MIN) scored.push([score, i, j]); }));
    scored.sort((x, y) => y[0] - x[0]);
    const partner = new Map(), taken = new Set();
    for (const [score, i, j] of scored) {
      if (partner.has(i) || taken.has(j)) continue;
      partner.set(i, [j, score]);
      taken.add(j);
    }
    const rows = left.map((a, i) => partner.has(i) ? {a, b:right[partner.get(i)[0]], score:partner.get(i)[1]} : {a, b:null, score:0});
    const unmatched = right.filter((_, j) => !taken.has(j)).map(b => ({a:null, b, score:0}));
    return {level, rows:[...rows, ...unmatched], matched:partner.size, left:left.length, right:right.length};
  }
  return null;
}

function alignedSide(unit, blocks, marks, into) {
  const cell = element("div", "", into);
  cell.className = "aligned-cell" + (unit ? "" : " aligned-empty");
  if (!unit) { element("p", "No counterpart", cell).className = "muted"; return; }
  const head = element("p", "", cell);
  head.className = "aligned-locator";
  link(unit.title || "Provision", unit.path, head);
  if (blocks) renderBlocks(element("div", "", cell), blocks, fields.diff.checked ? marks : null);
  else element("p", "Loading…", cell).className = "muted";
}

async function drawAlignedRows(count) {
  const list = fields.panes.querySelector(".aligned-list");
  const more = fields.panes.querySelector(".aligned-more");
  const state = aligned;
  const batch = state.alignment.rows.slice(state.shown, state.shown + count);
  state.shown += batch.length;
  more.hidden = state.shown >= state.alignment.rows.length;
  more.textContent = `Show more (${state.alignment.rows.length - state.shown} left)`;
  for (const row of batch) {
    const item = element("li", "", list);
    item.className = "aligned-row";
    const score = element("p", row.a && row.b ? `${Math.round(100 * row.score)}%` : row.a ? "first only" : "second only", item);
    score.className = "aligned-score";
    const [blocksA, blocksB] = await Promise.all([row.a && readUnit(row.a), row.b && readUnit(row.b)].map(p => p ? p.catch(() => null) : null));
    if (state !== aligned) return;
    const marks = blocksA && blocksB ? wordingDiff.blocks(blocksA, blocksB) : [null, null];
    alignedSide(row.a, blocksA, marks[0], item);
    alignedSide(row.b, blocksB, marks[1], item);
  }
}

async function openAligned(result, current) {
  const alignment = await alignTexts(result, current);
  if (current !== workspaceRevision) return true;
  if (!alignment) return false;
  aligned = {alignment, shown:0};
  const noun = alignment.level === "article" ? "provisions" : "paragraphs";
  fields.comparison.textContent = `Full texts, ${alignment.level === "article" ? "article by article" : "paragraph by paragraph"}`;
  fields.panes.replaceChildren();
  fields.panes.className = "comparison-aligned";
  const head = element("div", "", fields.panes);
  head.className = "aligned-head";
  for (const [i, id] of [result.left, result.right].entries()) {
    const side = element("div", "", head);
    element("p", i ? "Second text" : "First text", side).className = "comparison-side-label";
    link(records[id].title, `records/${id}.html`, element("h3", "", side));
    element("p", `${(i ? alignment.right : alignment.left).toLocaleString()} ${noun}`, side).className = "comparison-locator";
  }
  element("p", `${alignment.matched} of ${alignment.left} ${noun} in the first text have a counterpart in the second (closest wording, one to one). ` +
    "Unmatched provisions are listed at the end.", fields.panes).className = "aligned-summary meta";
  element("ol", "", fields.panes).className = "aligned-list";
  const more = element("button", "Show more", fields.panes);
  more.type = "button";
  more.className = "aligned-more";
  more.dataset.autoload = "";
  more.addEventListener("click", () => { void drawAlignedRows(ALIGN_PAGE); });
  fields.diff.disabled = false;
  fields.key.hidden = !fields.diff.checked;
  await drawAlignedRows(ALIGN_PAGE);
  return true;
}

async function openComparison(index, focus = false) {
  const result = results[index];
  if (!result) return;
  aligned = null;
  fields.panes.className = "comparison-panes";
  const current = ++workspaceRevision;
  selected = index;
  for (const button of fields.list.querySelectorAll("button[data-match]")) {
    const active = Number(button.dataset.match) === index;
    button.setAttribute("aria-pressed", String(active));
    button.closest("tr").classList.toggle("chosen-pair", active);
  }
  fields.workspace.hidden = false;
  fields.comparison.textContent = result.a ?
    (result.a.kind === "article" ? "Article comparison" : "Paragraph comparison") : "Supporting passages";
  fields.score.textContent = `${(100*result.score).toFixed(1)}% similarity`;
  fields.terms.hidden = !result.terms?.length;
  fields.terms.textContent = result.terms?.length ? "Shared wording · " + result.terms.join(" · ") : "";
  fields.link.href = pairLink(result);
  opened = {units:comparisonUnits(result), sides:null, marks:null};
  drawPanes();
  if (focus) {
    fields.workspace.scrollIntoView({block:"start"});
    fields.comparison.focus({preventScroll:true});
  }
  if (!result.a && result.evidence.every(hit => hit.reader) && await openAligned(result, current)) return;
  if (current !== workspaceRevision) return;
  const sides = await Promise.all(opened.units.map(async unit => {
    try {
      const blocks = await readUnit(unit);
      return blocks ? {blocks} : {message:"Open the linked source to read the full text."};
    } catch (error) {
      return {message:error.message};
    }
  }));
  if (current !== workspaceRevision) return;
  opened.sides = sides;
  if (sides.every(side => side.blocks)) opened.marks = wordingDiff.blocks(sides[0].blocks, sides[1].blocks);
  drawPanes();
}

function render(status = "") {
  fields.list.replaceChildren();
  fields.count.value = status || `${results.length.toLocaleString()} ${results.length === 1 ? "match" : "matches"}`;
  fields.table.hidden = !results.length;
  if (!status && !results.length) fields.count.value = "No matches in this scope at the selected score.";
  for (const [index, result] of results.slice(0, visible).entries()) {
    const row = element("tr", "", fields.list);
    const units = comparisonUnits(result);
    for (const unit of units) {
      const cell = element("td", "", row);
      link(records[unit.id].title, `records/${unit.id}.html`, cell);
      const note = result.a ? unit.title : [records[unit.id].date, records[unit.id].type].filter(Boolean).join(" · ");
      if (note) element("p", note, cell);
    }
    const score = element("td", `${(100*result.score).toFixed(1)}%`, row);
    score.className = "score";
    if (result.language) element("p", names.of(result.language), score);
    const action = element("td", "", row);
    const button = element("button", "Compare", action);
    button.type = "button";
    button.dataset.match = index;
    button.setAttribute("aria-pressed", String(index === selected));
    if (index === selected) row.classList.add("chosen-pair");
    button.addEventListener("click", () => { void openComparison(index, true); });
  }
  fields.more.hidden = visible >= results.length;
}

async function compareScope(wanted, focus = false) {
  const current = ++revision;
  results = [];
  visible = pageSize;
  selected = -1;
  opened = null;
  workspaceRevision++;
  fields.workspace.hidden = true;
  render("Comparing wording…");
  try {
    const units = await updateScope(wanted);
    if (!units || current !== revision) return;
    const min = (Number(fields.cutoff.value) || 0) / 100;
    const mode = fields.mode.value;
    const found = mode === "document" ? documentMatches(min) : await provisionMatches(units, min, current);
    if (current !== revision) return;
    results = found || [];
    render(found ? "" : "Choose a first agreement to compare its provisions.");
    if (results.length) {
      // Keep the most relevant matches ranked in the table while opening an immediate two-text comparison where available.
      const displayable = results.slice(0, visible).findIndex(row => comparisonUnits(row).every(unit => unit.hasText));
      void openComparison(Math.max(displayable, 0), focus);
    } else {
      fields.scope.open = true;
    }
    const query = new URLSearchParams();
    for (const name of ["mode", "agreement", "target", "language", "unit", "other", "part", "party", "type", "from", "to", "cutoff"]) {
      if (mode === "document" && ["unit", "other", "part"].includes(name)) continue;
      if (fields[name].value) query.set(name, fields[name].value);
    }
    if (fields.texts.checked) query.set("texts", "1");
    try { history.replaceState(null, "", "?" + query); } catch {}
  } catch (error) {
    if (current === revision) render(error.message);
  }
}

fields.form.addEventListener("submit", event => { event.preventDefault(); void compareScope(undefined, true); });
for (const name of ["mode", "language", "agreement", "target", "part"]) {
  fields[name].addEventListener("change", () => {
    revision++;
    void updateScope().catch(error => render(error.message));
  });
}
fields.more.addEventListener("click", () => { visible += pageSize; render(); });
fields.diff.addEventListener("change", () => {
  if (!aligned) return drawPanes(true);
  const shown = aligned.shown;
  aligned.shown = 0;
  fields.panes.querySelector(".aligned-list").replaceChildren();
  fields.key.hidden = !fields.diff.checked;
  void drawAlignedRows(shown);
});

function useExample(example) {
  for (const name of ["agreement", "target", "unit", "other", "party", "type", "from", "to"]) {
    fields[name].value = "";
  }
  fields.mode.value = example.mode;
  fields.part.value = "all";
  fields.cutoff.value = example.cutoff;
  fields.texts.checked = false;
  fields.scope.open = false;
  void compareScope(example);
}

for (const [mode, scope] of Object.entries(project.examples)) {
  const button = element("button", mode === "article" ? "Two similar articles" : "Two similar paragraphs", fields.examples);
  button.type = "button";
  button.addEventListener("click", () => useExample(scope));
}

const initial = Object.fromEntries(new URLSearchParams(location.search));
if (!Object.keys(initial).length) {
  fields.mode.value = "document";
  fields.texts.checked = true;
  fields.scope.open = true;
  void compareScope({});
} else {
  for (const name of ["mode", "part", "party", "type", "from", "to", "cutoff"]) {
    if (initial[name]) fields[name].value = initial[name];
  }
  if (!["document", "article", "paragraph"].includes(fields.mode.value)) fields.mode.value = "document";
  if (!["all", "0", "1"].includes(fields.part.value)) fields.part.value = "all";
  fields.texts.checked = initial.texts === "1";
  fields.scope.open = !initial.other && !initial.target;
  void compareScope(initial);
}
