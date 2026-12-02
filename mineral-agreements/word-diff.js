"use strict";

const wordingDiff = (() => {
  const maxCells = 750_000;

  function commonPairs(left, right) {
    const n = left.length, m = right.length;
    let start = 0, end = 0;
    while (start < n && start < m && left[start] === right[start]) start++;
    while (end < n-start && end < m-start && left[n-1-end] === right[m-1-end]) end++;
    const pairs = Array.from({length:start}, (_, i) => [i,i]);
    const height = n - start - end + 1, width = m - start - end + 1;
    if (height * width <= maxCells) {
      const lengths = new Uint32Array(height * width);
      for (let i = height - 2; i >= 0; i--) {
        for (let j = width - 2; j >= 0; j--) {
          lengths[i*width+j] = left[start+i] === right[start+j]
            ? lengths[(i+1)*width+j+1] + 1
            : Math.max(lengths[(i+1)*width+j], lengths[i*width+j+1]);
        }
      }
      let i = 0, j = 0;
      while (i < height-1 && j < width-1) {
        if (left[start+i] === right[start+j]) pairs.push([start+i++, start+j++]);
        else if (lengths[(i+1)*width+j] >= lengths[i*width+j+1]) i++;
        else j++;
      }
    }
    for (let i = end; i > 0; i--) pairs.push([n-i,m-i]);
    return pairs;
  }

  function tokens(text) {
    return text.match(/[\p{L}\p{M}\p{N}]+\s*|[^\s]\s*|\s+/gu) || [];
  }

  function wordMarks(left, right) {
    const a = tokens(left), b = tokens(right);
    const marks = [[], []];
    let l = 0, r = 0;
    for (const [i,j] of [...commonPairs(a,b), [a.length,b.length]]) {
      if (i > l) marks[0].push(["del", a.slice(l,i).join("")]);
      if (j > r) marks[1].push(["ins", b.slice(r,j).join("")]);
      if (i < a.length) {
        const previous = marks[0].at(-1);
        const previousRight = marks[1].at(-1);
        if (previous?.[0] === "" && previousRight?.[0] === "") {
          previous[1] += a[i];
          previousRight[1] += b[j];
        } else {
          marks[0].push(["",a[i]]);
          marks[1].push(["",b[j]]);
        }
      }
      l = i+1;
      r = j+1;
    }
    return marks;
  }

  function blockKey(block) {
    return block.kind + ":" + block.text.replace(/\s+/g," ").trim();
  }

  function blocks(left, right) {
    const marks = [[], []];
    const pairs = commonPairs(left.map(blockKey), right.map(blockKey));
    let l = 0, r = 0;
    for (const [i,j] of [...pairs, [left.length,right.length]]) {
      while (l < i && r < j) {
        const [before, after] = wordMarks(left[l].text, right[r].text);
        marks[0][l++] = before;
        marks[1][r++] = after;
      }
      while (l < i) { marks[0][l] = [["del", left[l].text]]; l++; }
      while (r < j) { marks[1][r] = [["ins", right[r].text]]; r++; }
      l = i+1;
      r = j+1;
    }
    return marks;
  }

  return {blocks};
})();
