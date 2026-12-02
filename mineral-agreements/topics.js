"use strict";
/* Topics browser over topics/data.json (machine-assigned provision tags). */
(() => {
  const $ = id => document.getElementById(id);
  const grid = $("topic-grid"), detail = $("topic-detail");
  if (!grid) return;
  const mineralSelect = $("topic-mineral"), obligationSelect = $("topic-obligation"), textInput = $("topic-text"), readable = $("topic-readable");
  const esc = text => String(text).replace(/[&<>"]/g, char => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;"}[char]));
  const fold = text => text.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase();
  let data, labels, current = "", limit = 40;

  function filtered() {
    const mineral = mineralSelect.value, obligation = obligationSelect.value, words = fold(textInput.value.trim()).split(/\s+/).filter(Boolean);
    return data.provisions.filter(row => {
      if (mineral && !row[5].includes(mineral)) return false;
      if (obligation && row[4] !== obligation) return false;
      if (readable.checked && !row[1]) return false;
      if (words.length) {
        const haystack = row.haystack || (row.haystack = fold(`${data.agreements[row[0]][1]} ${row[2]} ${row[6]}`));
        if (!words.every(word => haystack.includes(word))) return false;
      }
      return true;
    });
  }

  function drawGrid(rows) {
    const counts = new Map(), agreements = new Map();
    for (const row of rows) for (const topic of row[3]) {
      counts.set(topic, (counts.get(topic) || 0) + 1);
      if (!agreements.has(topic)) agreements.set(topic, new Set());
      agreements.get(topic).add(row[0]);
    }
    const max = Math.max(1, ...counts.values());
    grid.replaceChildren(...data.vocabulary.map(topic => {
      const link = document.createElement("a");
      const count = counts.get(topic.id) || 0;
      link.href = "#" + topic.id;
      link.className = "topic-card";
      link.title = topic.description;
      if (topic.id === current) link.setAttribute("aria-current", "true");
      if (!count) link.classList.add("empty");
      link.innerHTML = `<span class="topic-name">${esc(topic.label)}</span>`
        + `<span class="topic-meter" style="--w:${count / max * 100}%"></span>`
        + `<span class="topic-count">${count.toLocaleString()} provisions · ${agreements.get(topic.id)?.size || 0} agreements</span>`;
      return link;
    }));
  }

  function drawDetail(rows) {
    if (!current || !labels.has(current)) {
      detail.innerHTML = `<p class="meta">Choose a topic to list its provisions. ${rows.length.toLocaleString()} provisions match the filters.</p>`;
      return;
    }
    const topic = data.vocabulary.find(v => v.id === current);
    const hits = rows.filter(row => row[3].includes(current));
    const groups = new Map();
    for (const row of hits) {
      if (!groups.has(row[0])) groups.set(row[0], []);
      groups.get(row[0]).push(row);
    }
    const together = new Map();
    for (const row of hits) for (const other of row[3]) if (other !== current) together.set(other, (together.get(other) || 0) + 1);
    const strengths = new Map();
    for (const row of hits) if (row[4]) strengths.set(row[4], (strengths.get(row[4]) || 0) + 1);
    const ordered = [...groups.entries()].sort((a, b) => b[1].length - a[1].length);
    const related = [...together.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6)
      .map(([id, n]) => `<a class="chip" href="#${esc(id)}">${esc(labels.get(id) || id)} <span class="meta">${n}</span></a>`).join("");
    const mix = [...strengths.entries()].sort((a, b) => b[1] - a[1])
      .map(([id, n]) => `<span class="chip">${esc(data.obligations[id] || id)} <span class="meta">${n}</span></span>`).join("");
    const groupsHtml = ordered.slice(0, limit).map(([index, items]) => {
      const [agreementId, title, year] = data.agreements[index];
      const provisions = items.map(row => {
        const minerals = row[5].length ? `<span class="meta">${esc(row[5].join(", "))}</span>` : "";
        const where = esc(row[2] || "Untitled section");
        const target = row[1] ? `<a href="${esc(row[1])}">${where}</a>` : `<span>${where}</span>`;
        return `<li><div class="provision-head">${target}${row[4] ? `<span class="strength" data-strength="${esc(row[4])}">${esc(row[4])}</span>` : ""}${minerals}</div>`
          + (row[6] ? `<p>${esc(row[6])}</p>` : "") + "</li>";
      }).join("");
      return `<article class="topic-group"><h3><a href="records/${esc(agreementId)}.html">${esc(title)}</a> <span class="meta">${esc(year)}</span></h3>`
        + `<p class="meta">${items.length} ${items.length === 1 ? "provision" : "provisions"}</p><ol class="topic-provisions">${provisions}</ol></article>`;
    }).join("");
    detail.innerHTML = `<header class="topic-head"><p class="eyebrow">Topic</p><h2>${esc(topic.label)}</h2><p>${esc(topic.description)}</p>`
      + `<p class="meta">${hits.length.toLocaleString()} provisions in ${groups.size} agreements match the filters.</p>`
      + (mix ? `<div class="chips" aria-label="Commitment strength">${mix}</div>` : "")
      + (related ? `<p class="meta">Often tagged with</p><div class="chips">${related}</div>` : "") + "</header>"
      + groupsHtml
      + (ordered.length > limit ? `<button type="button" id="topic-more" data-autoload>Show ${ordered.length - limit} more agreements</button>` : "");
    $("topic-more")?.addEventListener("click", () => { limit += 40; drawDetail(rows); });
  }

  function update({scroll = false} = {}) {
    current = decodeURIComponent(location.hash.slice(1));
    const rows = filtered();
    drawGrid(rows);
    drawDetail(rows);
    if (scroll && current && innerWidth < 900) detail.scrollIntoView({behavior: "smooth", block: "start"});
  }

  fetch("topics/data.json").then(response => response.json()).then(payload => {
    data = payload;
    labels = new Map(data.vocabulary.map(v => [v.id, v.label]));
    const minerals = new Map();
    for (const row of data.provisions) for (const mineral of row[5]) minerals.set(mineral, (minerals.get(mineral) || 0) + 1);
    mineralSelect.append(...[...minerals.entries()].sort((a, b) => b[1] - a[1]).filter(([, n]) => n >= 3)
      .map(([mineral, n]) => new Option(`${mineral} (${n})`, mineral)));
    obligationSelect.append(...Object.entries(data.obligations).map(([id, label]) => new Option(label, id)));
    for (const control of [mineralSelect, obligationSelect, readable]) control.addEventListener("change", () => { limit = 40; update(); });
    let timer;
    textInput.addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(() => { limit = 40; update(); }, 200); });
    window.addEventListener("hashchange", () => { limit = 40; update({scroll: true}); });
    update();
  }).catch(() => { detail.innerHTML = '<p class="meta">The topic data could not be loaded.</p>'; });
})();
