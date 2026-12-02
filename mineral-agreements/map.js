"use strict";

const mapData = JSON.parse(document.getElementById("map-data").textContent);
const mapUI = Object.fromEntries(["party", "type", "from", "to", "reset", "ties", "points", "preview", "heading", "count", "partners", "list", "more"]
  .map(name => [name, document.getElementById(`map-${name}`)]));
const mapParties = [...new Set(mapData.rows.flatMap(row => row.parties))].sort((a, b) => a.localeCompare(b));
const countries = [...document.querySelectorAll(".countries [data-party]")];
const svgNS = "http://www.w3.org/2000/svg";
let pinned = "", partner = "", hovered = "", visible = 16, filtered = [];

for (const [select, choices, placeholder] of [[mapUI.party, mapParties, "Choose a party"],
  [mapUI.type, [...new Set(mapData.rows.map(row => row.type))].sort(), "All types"]]) {
  select.add(new Option(placeholder, ""));
  for (const value of choices) select.add(new Option(value, value));
}

function mapElement(tag, text, into) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (into) into.append(node);
  return node;
}

function partnersFor(party) {
  const counts = new Map();
  for (const row of filtered) {
    if (!row.parties.includes(party)) continue;
    for (const other of row.parties) {
      if (other !== party) counts.set(other, (counts.get(other) || 0) + 1);
    }
  }
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

function choose(party, other = "") {
  pinned = party;
  partner = other;
  mapUI.party.value = party;
  visible = 16;
  updateMap();
}

function getPath(from, to) {
  const [x0, y0] = from;
  let [x1, y1] = to;
  if (x1 - x0 > 540) x1 -= 1080;
  if (x0 - x1 > 540) x1 += 1080;
  const lift = Math.min(60, Math.hypot(x1-x0, y1-y0) * .17);
  return [-1080, 0, 1080].map(shift => `M${x0 + shift},${y0} Q${(x0+x1)/2+shift},${Math.max(3, (y0+y1)/2-lift)} ${x1+shift},${y1}`).join(" ");
}

function showTies() {
  const current = hovered || pinned;
  const related = new Map(partnersFor(current));
  for (const path of countries) {
    const name = path.dataset.party;
    path.classList.toggle("map-current", name === current);
    path.classList.toggle("map-partner", related.has(name));
    path.setAttribute("aria-pressed", String(name === pinned || name === partner));
  }
  mapUI.ties.replaceChildren();
  const origin = mapData.centres[current];
  if (origin) for (const [other, count] of related) {
    if (!mapData.centres[other]) continue;
    const line = document.createElementNS(svgNS, "path");
    line.setAttribute("d", getPath(origin, mapData.centres[other]));
    line.style.setProperty("--weight", String(1.05+Math.min(3, Math.log2(count+1) * .5)));
    line.classList.toggle("selected-tie", other === partner && current === pinned);
    const title = document.createElementNS(svgNS, "title");
    title.textContent = `${current} and ${other} · ${count} instruments`;
    line.append(title);
    line.addEventListener("click", () => choose(current, other));
    mapUI.ties.append(line);
  }
  const note = current ? `${current} · ${related.size} named co-parties` : "Select a party or hover over the map.";
  mapUI.preview.value = note;
}

function preview(party) {
  if (hovered === party) return;
  hovered = party;
  showTies();
}

function connect(node, party) {
  node.addEventListener("pointerenter", () => preview(party));
  node.addEventListener("pointerleave", event => {
    if (!mapUI.ties.contains(event.relatedTarget)) preview("");
  });
  node.addEventListener("focus", () => preview(party));
  node.addEventListener("blur", () => preview(""));
  node.addEventListener("click", () => choose(party));
  node.addEventListener("keydown", event => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      choose(party);
    }
  });
}

mapUI.ties.addEventListener("pointerleave", () => preview(""));
for (const path of countries) connect(path, path.dataset.party);
for (const [party, [x, y]] of Object.entries(mapData.centres)) {
  const dot = document.createElementNS(svgNS, "circle");
  dot.setAttribute("cx", x);
  dot.setAttribute("cy", y);
  dot.setAttribute("r", "3.3");
  dot.setAttribute("aria-hidden", "true");
  connect(dot, party);
  mapUI.points.append(dot);
}

function updateMap() {
  const from = Number(mapUI.from.value), to = Number(mapUI.to.value), type = mapUI.type.value;
  filtered = mapData.rows.filter(row => {
    const year = Number(row.date?.slice(0, 4));
    return (!type || row.type === type) && (!from || year >= from) && (!to || (year && year <= to));
  });
  showTies();
  const selection = filtered.filter(row => (!pinned || row.parties.includes(pinned)) && (!partner || row.parties.includes(partner)));
  mapUI.heading.textContent = partner ? `${pinned} and ${partner}` : pinned || "Agreements";
  mapUI.count.value = `${selection.length} ${selection.length === 1 ? "instrument" : "instruments"}`;
  mapUI.partners.replaceChildren();
  const related = partnersFor(pinned);
  if (related.length) {
    const label = mapElement("label", "Filter by co-party", mapUI.partners);
    const select = mapElement("select", "", label);
    select.add(new Option("All co-parties", ""));
    for (const [name, count] of related) select.add(new Option(`${name} (${count})`, name));
    select.value = partner;
    select.addEventListener("change", () => choose(pinned, select.value));
  }
  mapUI.list.replaceChildren();
  for (const row of selection.slice().reverse().slice(0, visible)) {
    const item = mapElement("li", "", mapUI.list);
    const link = mapElement("a", row.title, item);
    link.href = `records/${row.id}.html`;
    mapElement("p", [row.date, row.type, row.parties.join(" · ")].filter(Boolean).join(" · "), item).className = "meta";
  }
  if (!selection.length) mapElement("li", "No agreements match the current selection.", mapUI.list);
  mapUI.more.hidden = visible >= selection.length;
}

mapUI.party.addEventListener("change", () => choose(mapUI.party.value));
for (const control of [mapUI.type, mapUI.from, mapUI.to]) control.addEventListener("change", () => { visible = 16; partner = ""; updateMap(); });
mapUI.more.addEventListener("click", () => { visible += 16; updateMap(); });
mapUI.reset.addEventListener("click", () => {
  for (const control of [mapUI.type, mapUI.from, mapUI.to]) control.value = "";
  choose("");
});
const initial = new URLSearchParams(location.search).get("party");
choose(mapParties.includes(initial) ? initial : "");
