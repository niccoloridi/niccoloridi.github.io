"use strict";

const byId = id => document.getElementById(id);
const metadata = byId("reader-data");

function revealLinkedDetails() {
  const details = byId(location.hash.slice(1))?.closest("details");
  if (details) details.open = true;
}
window.addEventListener("hashchange", revealLinkedDetails);
revealLinkedDetails();

if (metadata) {
  const data = JSON.parse(metadata.textContent);
  const passageIndex = new Map(data.passages.map(p => [p.anchor, p]));
  const continuations = new Map(data.passages.flatMap(p => (p.aliases || []).map(alias => [alias, p.anchor])));
  const articles = data.articles || {};
  const articleTitles = new Map(Object.entries(articles).filter(([, article]) => article.titleAnchor)
    .map(([anchor, article]) => [article.titleAnchor, anchor]));
  const transcript = byId("transcript");
  const scan = byId("scan-image");
  const overlay = byId("overlay");
  const pageSelect = byId("pdf-page");
  const sourceSelect = byId("pdf-variant");
  const sectionSelect = byId("section-jump");
  const sections = data.contents.map(item => ({...item, element:byId(item.anchor)}));
  const archive = data.variants;
  const clearButton = byId("clear-selection");
  const sourceLink = byId("passage-source");
  const compareLink = byId("compare-passage");
  const citationButton = byId("copy-citation");
  const linkButton = byId("copy-link");

  let variant = 0, page = archive[0].pages[0], selected = null, following = true;
  let activeElements = [], activeAnchors = new Set(), matches = [], matchIndex = -1;
  let positions = new Map(), currentSection = -1, lastFollowed = null, jumpScroll = null;

  for (const [i, source] of archive.entries()) {
    const option = new Option(source.label, String(i));
    sourceSelect.append(option);
  }
  sourceSelect.hidden = archive.length <= 1;

  if (sectionSelect) {
    sectionSelect.replaceChildren(new Option("Go to article or section", ""),
      ...sections.map(section => new Option(section.label, section.anchor)));
    sectionSelect.addEventListener("change", () => {
      if (sectionSelect.value) select(sectionSelect.value, {scroll:true});
    });
    byId("previous-section").onclick = () => select(sections[currentSection - 1].anchor, {scroll:true});
    byId("next-section").onclick = () => select(sections[currentSection + 1].anchor, {scroll:true});
    updateSection(-1);
  }

  function updateSection(index) {
    if (!sectionSelect) return;
    currentSection = index;
    sectionSelect.value = sections[index]?.anchor || "";
    byId("previous-section").disabled = index <= 0;
    byId("next-section").disabled = index >= sections.length - 1;
  }

  function boxesFor(passage) {
    return variant === 0 ? passage.boxes : passage.official_boxes || [];
  }

  function indexPositions() {
    positions = new Map();
    for (const passage of data.passages) {
      if (passage.container) continue;
      for (const hit of boxesFor(passage)) {
        if (!positions.has(hit.page)) positions.set(hit.page, []);
        positions.get(hit.page).push([passage.anchor, hit.bbox]);
      }
    }
  }

  function redrawBoxes() {
    overlay.replaceChildren();
    for (const [anchor, box] of positions.get(page) || []) {
      const current = activeAnchors.has(anchor);
      const rect = document.createElementNS("http://www.w3.org/2000/svg", "rect");
      rect.setAttribute("class", current ? "current" : "secondary");
      rect.setAttribute("x", box[0]);
      rect.setAttribute("y", box[1]);
      rect.setAttribute("width", Math.max(0, box[2] - box[0]));
      rect.setAttribute("height", Math.max(0, box[3] - box[1]));
      rect.dataset.target = anchor;
      overlay.append(rect);
    }
    const container = selected && passageIndex.get(selected);
    if (container?.container) {
      for (const box of boxesFor(container).filter(b => b.page === page)) {
        const rect = document.createElementNS("http://www.w3.org/2000/svg", "rect");
        for (const [name, value] of Object.entries({x:box.bbox[0], y:box.bbox[1], width:box.bbox[2]-box.bbox[0], height:box.bbox[3]-box.bbox[1]})) {
          rect.setAttribute(name, value);
        }
        rect.style.pointerEvents = "none";
        overlay.prepend(rect);
      }
    }
  }

  function turnPage(next) {
    const source = archive[variant];
    if (!source.pages.includes(next)) return;
    if (page !== next || scan.dataset.variant !== String(variant) || !scan.getAttribute("src")) {
      scan.src = `${source.folder}/${next}.${source.imageExt || "jpg"}`;
      scan.dataset.variant = String(variant);
    }
    page = next;
    pageSelect.value = String(next);
    byId("previous-page").disabled = page === source.pages[0];
    byId("next-page").disabled = page === source.pages.at(-1);
    byId("pdf-link").href = `${source.path}#page=${page}`;
    byId("pdf-download").href = source.path;
    scan.alt = `${source.label}, PDF page ${page}`;
    redrawBoxes();
  }

  function revealOnScan(p) {
    const hit = boxesFor(p).find(b => b.page === page) || boxesFor(p)[0];
    if (!hit) {
      if (p.anchor === selected) byId("selection-label").textContent += " · alignment unavailable for this PDF";
      redrawBoxes();
      return;
    }
    turnPage(hit.page);
    const scroll = byId("scan-scroll");
    const scrollToBox = () => { scroll.scrollTop = Math.max(0, scan.clientHeight * hit.bbox[1] - scroll.clientHeight / 3); };
    if (scan.complete) scrollToBox();
    else scan.addEventListener("load", scrollToBox, {once:true});
  }

  const tagUnits = new Map();
  for (const unit of data.tags?.units || []) for (const member of unit.anchors) tagUnits.set(member, unit);
  function showTags(anchor) {
    const box = byId("passage-tags");
    if (!box) return;
    const unit = tagUnits.get(anchor);
    box.hidden = !unit;
    if (!unit) return;
    const chip = (text, href) => {
      const element = document.createElement(href ? "a" : "span");
      element.className = "chip";
      element.textContent = text;
      if (href) element.href = href;
      return element;
    };
    const label = document.createElement("span");
    label.className = "machine";
    label.title = "Assigned automatically; not reviewed by an editor";
    label.textContent = `machine tags · ${data.tags.model}`;
    const chips = document.createElement("div");
    chips.className = "chips";
    chips.append(...unit.topics.map(([id, text]) => chip(text, `../topics.html#${id}`)));
    if (unit.obligation) chips.append(chip(unit.obligation));
    for (const mineral of unit.minerals) chips.append(chip(mineral));
    const gloss = document.createElement("p");
    gloss.textContent = unit.gloss || "";
    box.replaceChildren(label, chips, ...(unit.gloss && data.language !== "en" ? [gloss] : []));
  }

  function select(anchor, {scroll=false, pin=true, setHash=true} = {}) {
    const continuationPage = continuations.has(anchor) ? Number(anchor.match(/^p(\d+)-/)?.[1]) : 0;
    anchor = continuations.get(anchor) || anchor;
    const p = passageIndex.get(anchor);
    const el = byId(anchor);
    if (!p || !el) return;
    if (pin) {
      selected = anchor;
      if (setHash && location.hash !== "#" + anchor) history.replaceState(null, "", "#" + anchor);
      for (const element of activeElements) element.classList.remove("active");
      activeAnchors = new Set(articles[anchor]?.members || [anchor]);
      activeElements = [...activeAnchors].map(byId).filter(Boolean);
      for (const element of activeElements) element.classList.add("active");
      byId("selection-label").textContent = [data.agreementId, articles[anchor]?.label || p.section, p.anchor].filter(Boolean).join(" · ");
      showTags(anchor);
      sourceLink.href = p.source;
      sourceLink.hidden = false;
      if (compareLink) {
        const mode = articles[anchor] ? "article" : p.mode;
        compareLink.hidden = !mode || !["en", "es", "fr", "pt", "de", "it"].includes(data.language);
        const scope = new URLSearchParams({mode,
          language:data.language, agreement:data.agreementId, unit:`agreements/${data.documentId}.html#${anchor}`});
        compareLink.href = "../similarity.html?" + scope;
      }
      if (clearButton) clearButton.hidden = false;
      citationButton.disabled = false;
      linkButton.disabled = false;
    }
    if (scroll) {
      el.scrollIntoView({block:"start"});
      jumpScroll = window.scrollY;
      const index = sections.findIndex(section => section.anchor === anchor);
      if (index >= 0) updateSection(index);
    }
    if (continuationPage) turnPage(continuationPage);
    if (following || pin) revealOnScan(p);
  }

  function setVariant(index) {
    variant = index;
    indexPositions();
    const source = archive[index];
    pageSelect.replaceChildren(...source.pages.map(n => new Option(String(n), String(n))));
    byId("facsimile-label").textContent = source.label;
    turnPage(source.pages[0]);
    if (selected) select(selected, {setHash:false});
  }

  function activeFromScroll() {
    if (jumpScroll !== null && Math.abs(window.scrollY - jumpScroll) <= 2) return;
    jumpScroll = null;
    const point = Math.min(window.innerHeight - 30, window.innerWidth <= 640 ? byId("facsimile").getBoundingClientRect().bottom + 25 : 180);
    updateSection(sections.findLastIndex(section => section.element.getBoundingClientRect().top <= point));
    if (!following || selected) return;
    let anchor = document.elementsFromPoint(transcript.getBoundingClientRect().left + 25, point)
      .map(e => e.closest("[data-passage]")?.id).find(Boolean);
    if (!anchor && window.innerWidth > 640) {
      anchor = document.elementsFromPoint(transcript.getBoundingClientRect().left + 100, point)
        .map(e => e.closest("[data-passage]")?.id).find(Boolean);
    }
    if (anchor && anchor !== lastFollowed) {
      lastFollowed = anchor;
      select(anchor, {pin:false});
    }
  }

  function activatePassage(event) {
    const el = event.target.closest("[data-passage]");
    if (!el || event.target.closest("a, button, input") || String(window.getSelection()).trim()) return;
    select(articleTitles.get(el.id) || el.id);
    copyCitation();
  }
  transcript.addEventListener("click", activatePassage);
  transcript.addEventListener("keydown", event => {
    if (event.key === "Enter" && event.target.matches("[data-passage]")) activatePassage(event);
  });
  overlay.addEventListener("click", e => {
    const anchor = e.target.dataset.target;
    if (anchor) {
      select(articleTitles.get(anchor) || anchor,{scroll:true});
      copyCitation();
    }
  });
  window.addEventListener("hashchange", () => select(location.hash.slice(1),{scroll:true,setHash:false}));
  let frame = 0;
  window.addEventListener("scroll", () => {
    if (!frame) frame = requestAnimationFrame(() => { frame = 0; activeFromScroll(); });
  }, {passive:true});
  sourceSelect.addEventListener("change", () => setVariant(Number(sourceSelect.value)));
  pageSelect.addEventListener("change", () => { following=false; byId("follow-pdf").checked=false; turnPage(Number(pageSelect.value)); });
  byId("previous-page").onclick = () => shiftPage(-1);
  byId("next-page").onclick = () => shiftPage(1);
  function shiftPage(delta) {
    following=false;
    byId("follow-pdf").checked=false;
    const pages = archive[variant].pages;
    turnPage(pages[pages.indexOf(page)+delta]);
  }
  function clearSelection() {
    selected = null;
    lastFollowed = null;
    jumpScroll = null;
    for (const element of activeElements) element.classList.remove("active");
    activeElements = [];
    activeAnchors.clear();
    if (location.hash) history.replaceState(null, "", location.href.split("#")[0]);
    byId("selection-label").textContent = "Select a passage to cite it";
    citationButton.disabled = true;
    linkButton.disabled = true;
    if (clearButton) clearButton.hidden = true;
    sourceLink.hidden = true;
    if (compareLink) compareLink.hidden = true;
    byId("copy-status").textContent = "";
    redrawBoxes();
    activeFromScroll();
  }
  clearButton?.addEventListener("click", clearSelection);
  byId("follow-pdf").addEventListener("change", (e) => {
    following = e.target.checked;
    if (following && !selected) activeFromScroll();
  });

  async function copy(value) {
    try {
      await navigator.clipboard.writeText(value);
      byId("copy-status").textContent = "Copied to clipboard";
    } catch {
      const area = document.createElement("textarea");
      area.value = value;
      area.setAttribute("readonly", "");
      area.style.position = "fixed";
      area.style.opacity = "0";
      document.body.append(area);
      area.select();
      let success = false;
      try { success = document.execCommand("copy"); } catch {}
      area.remove();
      byId("copy-status").textContent = success ? "Copied to clipboard" : value;
    }
  }
  const permalink = () => `${location.origin === "https://niccoloridi.com" && data.canonical || location.href.split("#")[0]}#${selected}`;
  linkButton.onclick = () => { if (selected) void copy(permalink()); };
  function copyCitation() {
    const p = passageIndex.get(selected);
    if (!p) return;
    const article = articles[selected];
    const end = article?.end || p.pdf_page_end;
    const locator = end > p.pdf_page ? `source PDF pp. ${p.pdf_page}–${end}` : p.pdf_page && `source PDF p. ${p.pdf_page}`;
    const work = [data.title, data.date && `(${data.date})`, data.reference].filter(Boolean).join(" ");
    const passageId = `${data.documentId || data.agreementId}-${p.anchor}`;
    const pinpoint = [article ? [article.label, article.title].filter(Boolean).join(" · ") : p.section,
      !article && p.marker ? `paragraph ${p.marker}` : "", locator]
      .filter(Boolean).join(", ");
    const part = !article && data.partTitle ? `${data.partTitle}, ` : "";
    void copy(`${work}${pinpoint ? `, ${part}${pinpoint}` : ""}. DLIMA ${data.agreementId}, ${article ? "article" : "passage"} ${passageId}. ${permalink()}\nSource: ${p.source}`);
  }
  citationButton.onclick = copyCitation;

  const fold = text => text.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase();
  function unmark() {
    for (const mark of transcript.querySelectorAll("mark.hit")) mark.replaceWith(...mark.childNodes);
    transcript.normalize();
  }
  function markTerm(element, term) {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    for (const node of nodes) {
      const folded = fold(node.nodeValue);
      if (folded.length !== node.nodeValue.length) continue;
      let index = folded.indexOf(term), cursor = node;
      while (index >= 0 && cursor) {
        const tail = cursor.splitText(index);
        cursor = tail.splitText(term.length);
        const mark = document.createElement("mark");
        mark.className = "hit";
        tail.replaceWith(mark);
        mark.append(tail);
        const rest = fold(cursor.nodeValue);
        index = rest.indexOf(term);
      }
    }
  }
  function updateSearch() {
    const term = fold(byId("document-search").value.trim());
    for (const match of matches) byId(match.anchor)?.classList.remove("match");
    unmark();
    matches = term ? data.passages.filter(p => !p.container && fold(byId(p.anchor)?.textContent || "").includes(term)) : [];
    for (const match of matches) {
      const element = byId(match.anchor);
      element?.classList.add("match");
      if (element && !element.querySelector("[data-passage]")) markTerm(element, term);
    }
    matchIndex=-1;
    byId("search-status").textContent = term ? `${matches.length} matches` : "";
    byId("next-match").disabled = !matches.length;
  }
  byId("document-search").addEventListener("input", updateSearch);
  byId("next-match").onclick = () => {
    if (!matches.length) return;
    matchIndex=(matchIndex+1)%matches.length;
    select(matches[matchIndex].anchor,{scroll:true});
    byId("search-status").textContent=`${matchIndex+1} of ${matches.length}`;
  };

  sourceSelect.value = String(data.preferredVariant || 0);
  setVariant(Number(sourceSelect.value));
  const findTerm = new URLSearchParams(location.search).get("find");
  if (findTerm) {
    byId("document-search").value = findTerm;
    updateSearch();
    if (!location.hash && matches.length) byId("next-match").click();
  }

  const initialAnchor = location.hash.slice(1);
  if (initialAnchor) {
    select(initialAnchor,{scroll:true,setHash:false});
    window.addEventListener("load", () => {
      if (location.hash === "#" + initialAnchor) select(initialAnchor,{scroll:true,setHash:false});
    }, {once:true});
  }
}

