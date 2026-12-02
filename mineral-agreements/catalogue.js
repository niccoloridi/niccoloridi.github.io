"use strict";

const form = document.getElementById("catalog-filters");
const results = document.getElementById("catalogue");
const sort = document.getElementById("catalog-sort");
const toolbar = document.querySelector(".catalog-toolbar");
const pageControls = document.getElementById("catalog-pages");
const previousPage = document.getElementById("catalog-prev");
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

let page = 1;

function applyURL() {
  const params = new URLSearchParams(location.search);
  for (const field of fields) {
    field.value = params.get(field.name) || "";
    if (field.tagName === "SELECT" && field.selectedIndex < 0) field.selectedIndex = 0;
  }
  for (const type of types) type.checked = params.getAll("type").includes(type.value);
  sort.value = params.get("sort") || "new";
  if (sort.selectedIndex < 0) sort.selectedIndex = 0;
  page = Math.max(1, Number.parseInt(params.get("page"), 10) || 1);
}

function saveURL() {
  const params = new URLSearchParams();
  for (const field of fields) if (field.value.trim()) params.set(field.name, field.value.trim());
  for (const type of types) if (type.checked) params.append("type", type.value);
  if (sort.value !== "new") params.set("sort", sort.value);
  if (page !== 1) params.set("page", String(page));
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
  const matching = conditional.filter(row => !wanted.size || wanted.has(row.type));
  const direction = sort.value === "old" ? 1 : -1;
  matching.sort((a, b) => {
    if (sort.value !== "title") {
      if (Boolean(a.date) !== Boolean(b.date)) return a.date ? -1 : 1;
      if (a.date !== b.date) return direction * a.date.localeCompare(b.date);
    }
    return collator.compare(a.title, b.title);
  });
  const total = Math.max(1, Math.ceil(matching.length / pageSize));
  page = Math.min(page, total);
  const first = (page - 1) * pageSize;
  const visible = matching.slice(first, first + pageSize);
  results.replaceChildren(...visible.map(row => row.element));
  document.getElementById("catalog-empty").hidden = matching.length > 0;
  document.getElementById("catalog-count").value = `${matching.length} of ${rows.length} instruments`;
  document.getElementById("catalog-page").textContent = `Page ${page} of ${total}`;
  pageControls.hidden = total < 2;
  previousPage.disabled = page === 1;
  nextPage.disabled = page === total;
  saveURL();
}

function goTo(offset) {
  page += offset;
  render();
  toolbar.scrollIntoView({block:"start"});
  const count = document.getElementById("catalog-count");
  count.tabIndex = -1;
  count.focus({preventScroll:true});
}

form.addEventListener("submit", event => event.preventDefault());
form.addEventListener("input", () => { page = 1; render(); });
form.addEventListener("reset", () => {
  queueMicrotask(() => { page = 1; render(); });
});
sort.addEventListener("change", () => { page = 1; render(); });
previousPage.addEventListener("click", () => goTo(-1));
nextPage.addEventListener("click", () => goTo(1));
window.addEventListener("popstate", () => { applyURL(); render(); });
if (window.matchMedia("(max-width: 700px)").matches) {
  form.querySelector(".filter-panel").open = false;
}
applyURL();
render();
