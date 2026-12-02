"use strict";

const form = document.getElementById("catalog-filters");
const results = document.getElementById("catalogue");
const sort = document.getElementById("catalog-sort");
const more = document.getElementById("catalog-more");
const nextPage = document.getElementById("catalog-next");
const types = [...form.querySelectorAll('input[name="type"]')];
const fields = [...form.elements].filter(control => control.name && control.name !== "type");
const normalize = text => text.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase();
const collator = new Intl.Collator(undefined, {sensitivity:"base"});
const pageSize = 24;
const rows = [...results.children].map(element => ({
  element,
  ...element.dataset,
  search: normalize(element.dataset.search),
  year: Number(element.dataset.date.slice(0, 4)),
  tags: Object.fromEntries(["party", "region", "source", "topic"].map(key => [key, (element.dataset[key] || "").split("|")]))
}));

let shown = pageSize, matching = [];

function applyURL() {
  const params = new URLSearchParams(location.search);
  for (const field of fields) {
    field.value = params.get(field.name) || "";
    if (field.tagName === "SELECT" && field.selectedIndex < 0) field.selectedIndex = 0;
  }
  for (const type of types) type.checked = params.getAll("type").includes(type.value);
  sort.value = params.get("sort") || "new";
  if (sort.selectedIndex < 0) sort.selectedIndex = 0;
}

function saveURL() {
  const params = new URLSearchParams();
  for (const field of fields) if (field.value.trim()) params.set(field.name, field.value.trim());
  for (const type of types) if (type.checked) params.append("type", type.value);
  if (sort.value !== "new") params.set("sort", sort.value);
  const query = params.toString();
  const destination = location.pathname + (query ? "?" + query : "") + location.hash;
  if (destination !== location.pathname + location.search + location.hash) history.replaceState(null, "", destination);
}

function render() {
  const criteria = Object.fromEntries(fields.map(field => [field.name, field.value]));
  const wanted = new Set(types.filter(type => type.checked).map(type => type.value));
  const words = normalize(criteria.q.trim()).split(/\s+/).filter(Boolean);
  const from = Number(criteria.from);
  const to = Number(criteria.to);
  const active = Object.entries(criteria).filter(([key, value]) => key !== "q" && value).length + wanted.size;
  document.getElementById("catalog-active").textContent = active ? ` · ${active} active` : "";
  const conditional = rows.filter(row => {
    if (!words.every(word => row.search.includes(word))) return false;
    if ((from || to) && (!row.year || (from && row.year < from) || (to && row.year > to))) return false;
    if (["party", "region", "source", "topic"].some(key => criteria[key] && !row.tags[key].includes(criteria[key]))) return false;
    if (["status", "scope"].some(key => criteria[key] && row[key] !== criteria[key])) return false;
    const access = criteria.availability;
    if (access === "edition" || access === "pdf") return row[access] === "True";
    return !access || row.availability === access;
  });
  const facets = new Map();
  for (const row of conditional) facets.set(row.type, (facets.get(row.type) || 0) + 1);
  for (const type of types) type.closest("label").querySelector("output").textContent = facets.get(type.value) || 0;
  matching = conditional.filter(row => !wanted.size || wanted.has(row.type));
  const direction = sort.value === "old" ? 1 : -1;
  matching.sort((a, b) => {
    if (sort.value !== "title") {
      if (Boolean(a.date) !== Boolean(b.date)) return a.date ? -1 : 1;
      if (a.date !== b.date) return direction * a.date.localeCompare(b.date);
    }
    return collator.compare(a.title, b.title);
  });
  shown = pageSize;
  results.replaceChildren(...matching.slice(0, shown).map(row => row.element));
  document.getElementById("catalog-empty").hidden = matching.length > 0;
  document.getElementById("catalog-count").value = `${matching.length} of ${rows.length} instruments`;
  updateMore();
  saveURL();
  fill();
}

// Infinite scroll: append the next batch when the sentinel nears the viewport; the button is the keyboard and no-observer fallback.
function updateMore() {
  more.hidden = shown >= matching.length;
  nextPage.textContent = `Show more instruments (${matching.length - shown} left)`;
}

function loadMore() {
  if (shown >= matching.length) return;
  results.append(...matching.slice(shown, shown + pageSize).map(row => row.element));
  shown += pageSize;
  updateMore();
  fill();
}

// The observer only reports changes, so keep loading while the sentinel is still within reach (tall screens, short batches).
let filling = 0;
function fill() {
  clearTimeout(filling);
  filling = setTimeout(() => {
    if (!more.hidden && more.getBoundingClientRect().top < innerHeight + 600) loadMore();
  }, 30);
}

form.addEventListener("submit", event => event.preventDefault());
form.addEventListener("input", render);
form.addEventListener("reset", () => {
  queueMicrotask(render);
});
sort.addEventListener("change", render);
nextPage.addEventListener("click", loadMore);
addEventListener("scroll", fill, {passive: true});
addEventListener("resize", fill);
window.addEventListener("popstate", () => { applyURL(); render(); });
if (window.matchMedia("(max-width: 700px)").matches) {
  form.querySelector(".filter-panel").open = false;
}
applyURL();
render();
