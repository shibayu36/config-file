(() => {
  const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = (s) => s.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]);
  const inState = (el, state) => !el.dataset.in || el.dataset.in === state;

  // ---- コードの色付け ----
  const TOKEN = /(?<c>\/\/.*$|\/\*.*?\*\/)|(?<s>"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`)|\b(?<k>import|from|export|default|async|function|func|const|let|var|return|await|if|else|for|range|try|catch|throw|new|case|switch|break|type|interface|struct|class|extends|package|defer|go|as|true|false|null|nil|undefined)\b|(?<f>[A-Za-z_$][\w$]*)(?=\()/g;
  const color = (line) => {
    let out = "", at = 0;
    for (const m of line.matchAll(TOKEN)) {
      const kind = Object.keys(m.groups).find((k) => m.groups[k] !== undefined);
      out += esc(line.slice(at, m.index)) + `<span class="${kind}">${esc(m[0])}</span>`;
      at = m.index + m[0].length;
    }
    return (out + esc(line.slice(at))) || " ";
  };
  const linesOf = (text) => text.replace(/^\n|\n$/g, "").split("\n");
  const numbered = (text, first, marks) => linesOf(text).map((line, i) =>
    `<span class="l ${marks[first + i] ?? ""}"><span class="n">${first + i}</span>${color(line)}</span>`).join("");

  // ---- 図の配置 ----
  // 箱は「層（行）× 列」で置く。矢印は、箱の上下の辺から出し、横線を層の間（gap）に通す。
  // gap g は、上から g 番目の層（0 始まり）のすぐ上。最後の gap は、層が 1 つだけの図で使う。

  // left は層の名前を置く幅、tag は箱の右上のタグを避ける幅。design.css の .layer>b と .tag に合わせる
  const SIZE = { normal: { left: 136, w: 258, gap: 44, pad: 14, tag: 72 }, small: { left: 88, w: 112, gap: 28, pad: 12, tag: 0 } };
  const LEVEL_HEIGHT = 24, LINE_MARGIN = 26;
  const measure = document.createElement("canvas").getContext("2d");
  // design.css の .map text に合わせる。太さは、幅が最も広くなる 700 で測る
  measure.font = `700 12.5px system-ui,"Hiragino Sans","Noto Sans JP",sans-serif`;

  const center = (box) => box.x + box.w / 2;
  const gapOf = ({ box, side }) => box.row + (side === "bottom" ? 1 : 0);

  function placeEnds(arrows, size) {
    const bySide = new Map();
    for (const { from, to } of arrows) for (const end of [from, to]) {
      const key = `${end.box.id}:${end.side}`;
      if (!bySide.has(key)) bySide.set(key, []);
      bySide.get(key).push(end);
    }
    // 1 つの辺の矢印を、targetX に近い位置へ、間隔を空けて並べ、辺の中に収める
    const place = (ends, targetX) => {
      const { box, side } = ends[0];
      const lo = box.x + 18, hi = box.x + box.w - Math.max(18, side === "top" ? size.tag : 0);
      const wanted = ends.map((end) => ({ end, x: Math.min(hi, Math.max(lo, targetX(end.other))) }))
        .sort((p, q) => p.x - q.x || center(p.end.other.box) - center(q.end.other.box) || p.end.order - q.end.order);
      const step = Math.min(56, (hi - lo) / Math.max(1, wanted.length - 1));
      const xs = [];
      wanted.forEach(({ x }, i) => xs.push(i ? Math.max(x, xs[i - 1] + step) : x));
      const shift = wanted.reduce((sum, { x }, i) => sum + x - xs[i], 0) / wanted.length;
      const over = Math.max(0, xs.at(-1) + shift - hi), under = Math.max(0, lo - (xs[0] + shift));
      wanted.forEach(({ end }, i) => { end.x = xs[i] + shift - over + under; });
    };
    // 両端の x が揃うほど線はまっすぐになるが、相手の x もここで決まる。まず相手の箱の中央に寄せて仮に決め、
    // 次に相手の仮の x に寄せ直す。矢印が 1 本だけの辺は自由に動かせるので、最後に相手へ合わせる
    const sides = [...bySide.values()];
    for (const ends of sides) place(ends, (other) => center(other.box));
    for (const ends of sides) if (ends.length > 1) place(ends, (other) => other.x);
    for (const ends of sides) if (ends.length === 1) place(ends, (other) => other.x);
  }

  // 矢印ごとに通り道を決め、gap ごとの線分の一覧を返す。線分は、1 本の矢印が 1 つの gap を通る部分で、
  // left〜right が横線の範囲、ups と downs が横線から上と下へ伸びる縦線の x。left と right が同じなら縦線だけになる
  function route(arrows, boxes, rows, size, cols) {
    const gaps = Array.from({ length: rows + 1 }, () => []);
    const gutters = Array.from({ length: cols + 1 }, (_, k) => size.left - size.gap / 2 + k * (size.w + size.gap));
    const usedGutters = new Map();
    for (const { from, to } of arrows) {
      // 同じ層どうしの矢印は、下を通す。層が 2 つ以上ある図の最後の層だけは、図の下に余白を足さずに済むように上を通す
      if (from.box.row === to.box.row) from.side = to.side = from.box.row < rows - 1 || rows === 1 ? "bottom" : "top";
      else [from.side, to.side] = to.box.row > from.box.row ? ["bottom", "top"] : ["top", "bottom"];
    }
    placeEnds(arrows, size);
    for (const arrow of arrows) {
      const { from, to } = arrow;
      const addSegment = (gap, ups, downs) => {
        const xs = [...ups, ...downs];
        const segment = { arrow, gap, ups, downs, left: Math.min(...xs), right: Math.max(...xs) };
        gaps[gap].push(segment);
        return segment;
      };
      if (gapOf(from) === gapOf(to)) {
        const xsOn = (side) => [from, to].filter((end) => end.side === side).map((end) => end.x);
        arrow.viaX = to.x;
        arrow.segments = [addSegment(gapOf(from), xsOn("bottom"), xsOn("top"))];
      } else {
        const [upper, lower] = gapOf(from) < gapOf(to) ? [from, to] : [to, from];
        const top = gapOf(upper), bottom = gapOf(lower);
        // 間の層の箱に当たらなければ、矢印の端の x をそのまま通す。当たるなら、列の間か両端の列の外側のうち、遠回りが最も少ない所を通す
        const isFree = (x) => !boxes.some((b) => b.row >= top && b.row < bottom && x > b.x - 10 && x < b.x + b.w + 10);
        let viaX = [to.x, from.x].find(isFree);
        if (viaX === undefined) {
          const detour = (x) => Math.abs(x - from.x) + Math.abs(x - to.x);
          const gutter = gutters.reduce((p, q) => (detour(q) < detour(p) ? q : p));
          const n = usedGutters.get(gutter) ?? 0;
          usedGutters.set(gutter, n + 1);
          viaX = gutter + (n % 2 ? 1 : -1) * Math.ceil(n / 2) * 9;
        }
        arrow.viaX = viaX;
        const upperSegment = addSegment(top, [upper.x], [viaX]);
        for (let gap = top + 1; gap < bottom; gap++) addSegment(gap, [viaX], [viaX]);
        const lowerSegment = addSegment(bottom, [viaX], [lower.x]);
        arrow.segments = upper === from ? [upperSegment, lowerSegment] : [lowerSegment, upperSegment];
      }
      arrow.labelSegment = arrow.segments.reduce((p, q) => (q.right - q.left > p.right - p.left ? q : p));
    }
    return gaps;
  }

  // 配置の悪さの重み。spotOrder は、ほかが同じ時に labelSpots の先の候補を選ぶための小さな差
  const COST = { level: 2, spotOrder: 0.1, labelOutside: 60, labelHit: 8, crossing: 6 };
  const isFlat = (segment) => segment.right - segment.left < 1;
  const within = (x, left, right, margin = 0) => x > left + margin && x < right - margin;

  function labelSpots(segment) {
    const { left, right, labelWidth: w } = segment;
    if (!w) return [null];
    const after = left + 9, before = left - 9 - w;
    return isFlat(segment) ? [after, before] : [after, right - 9 - w, (left + right - w) / 2, right + 9, before];
  }

  // 横線とラベルの範囲が重なる線分のうち、一番下の段の 1 つ下
  function levelFor(segment, spot, placed) {
    if (isFlat(segment) && spot === null) return 0;
    const extent = (s, x) => x === null ? [s.left, s.right] : [Math.min(s.left, x), Math.max(s.right, x + s.labelWidth)];
    const [left, right] = extent(segment, spot);
    let level = 0;
    for (const [other, at] of placed) {
      if (isFlat(other) && at.spot === null) continue;
      const [otherLeft, otherRight] = extent(other, at.spot);
      if (left < otherRight + 8 && otherLeft < right + 8) level = Math.max(level, at.level + 1);
    }
    return level;
  }

  function labelCost(segment, spot, placed, segments, width) {
    if (spot === null) return 0;
    const end = spot + segment.labelWidth;
    let hits = 0;
    for (const other of segments) {
      if (other === segment && isFlat(segment)) continue;
      // まだ置いていない線分は下の段に来るので、上へ伸びる縦線がラベルに当たりうる
      const verticals = other === segment || !placed.has(other) ? other.ups : other.downs;
      hits += verticals.filter((x) => within(x, spot - 5, end + 5)).length;
    }
    return hits * COST.labelHit + (spot < 4 || end > width - 4 ? COST.labelOutside : 0);
  }

  function crossingCost(segments, placed) {
    let crossings = 0;
    for (const line of segments) for (const other of segments) {
      if (line === other || isFlat(line)) continue;
      const crosses = (x) => within(x, line.left, line.right, 1);
      const lineLevel = placed.get(line).level, otherLevel = placed.get(other).level;
      if (isFlat(other) || lineLevel < otherLevel) crossings += other.ups.filter(crosses).length;
      else if (lineLevel > otherLevel) crossings += other.downs.filter(crosses).length;
    }
    return crossings * COST.crossing;
  }

  function placeInOrder(order, segments, width) {
    const placed = new Map();
    let cost = 0;
    for (const segment of order) {
      let best = null;
      labelSpots(segment).forEach((spot, i) => {
        const level = levelFor(segment, spot, placed);
        const spotCost = level * COST.level + i * COST.spotOrder + labelCost(segment, spot, placed, segments, width);
        if (!best || spotCost < best.cost) best = { cost: spotCost, spot, level };
      });
      placed.set(segment, best);
      cost += best.cost;
    }
    return { order, placed, cost: cost + crossingCost(segments, placed) };
  }

  const permutations = (list) => list.length <= 1 ? [list] : permutations(list.slice(0, -1)).flatMap((p) => list.map((_, i) => [...p.slice(0, i), list.at(-1), ...p.slice(i)]));

  // 1 つの gap の中で、横線の段（0 が一番上）とラベルの位置を決め、使った段数を返す
  function solveGap(segments, width) {
    if (!segments.length) return 0;
    for (const segment of segments) {
      const { labelSegment, text } = segment.arrow;
      segment.labelWidth = labelSegment === segment && text ? measure.measureText(text).width + 4 : 0;
    }
    const cheapest = (orders, start = null) => orders.reduce((best, order) => {
      const tried = placeInOrder(order, segments, width);
      return !best || tried.cost < best.cost ? tried : best;
    }, start);
    let best;
    if (segments.length <= 5) best = cheapest(permutations(segments));
    else {
      // 並び順は本数の階乗で増えるので、書いた順から始め、2 本の入れ替えで良くなる間だけ進める
      let previous;
      best = placeInOrder(segments, segments, width);
      do {
        previous = best;
        const { order } = best;
        const swaps = order.flatMap((a, i) => order.slice(i + 1).map((b) => order.map((s) => (s === a ? b : s === b ? a : s))));
        best = cheapest(swaps, best);
      } while (best !== previous);
    }
    for (const [segment, { level, spot }] of best.placed) Object.assign(segment, { level, spot });
    return Math.max(...segments.map((segment) => segment.level)) + 1;
  }

  // ---- 図の組み立て ----
  const TAG = { bad: "課題", change: "変わる", add: "増える", gone: "消える" };

  function readBoxes(layers, size) {
    return layers.flatMap((layer, row) => $$(":scope > .box", layer).map((el) => {
      const col = Number(el.dataset.col ?? 1), span = Number(el.dataset.span ?? 1);
      return { el, row, id: el.dataset.id, lastCol: col + span - 1, x: size.left + (col - 1) * (size.w + size.gap), w: span * size.w + (span - 1) * size.gap };
    }));
  }

  function readArrows(map, boxes, state) {
    const byId = new Map(boxes.map((box) => [box.id, box]));
    return $$(":scope > .arrows > li", map).filter((li) => inState(li, state)).map((li, order) => {
      const from = { box: byId.get(li.dataset.from), order }, to = { box: byId.get(li.dataset.to), order };
      from.other = to;
      to.other = from;
      return { from, to, kind: li.dataset.is ?? "keep", text: li.textContent.trim() };
    });
  }

  function drawArrows(plans, top, rowH) {
    const lineY = ({ gap, level }) => top[gap - 1] + rowH[gap - 1] + LINE_MARGIN + LEVEL_HEIGHT * level;
    // ラベルは横線の上に載せる。横線の外に置く時は、線の高さに揃える
    const labelY = (segment) => {
      const { left, right, spot, labelWidth } = segment;
      if (isFlat(segment)) return lineY(segment) - 2;
      return lineY(segment) + (spot > right || spot + labelWidth < left ? 4 : -6);
    };
    const edgeY = ({ box, side }) => top[box.row] + (side === "bottom" ? rowH[box.row] : 0);
    const lines = [], labels = [];
    for (const { state, arrows } of plans) for (const { from, to, viaX, segments, labelSegment, kind, text } of arrows) {
      const first = segments[0], last = segments.at(-1);
      const dir = to.side === "top" ? 1 : -1, tip = edgeY(to) - dir;
      const points = [[from.x, edgeY(from)], [from.x, lineY(first)], [viaX, lineY(first)], [viaX, lineY(last)], [to.x, lineY(last)], [to.x, tip - dir * 8]];
      const attrs = `data-kind="${kind}"${state === "all" ? "" : ` data-in="${state}"`}`;
      lines.push(`<g ${attrs}><path d="M${points.map((p) => p.join(" ")).join("L")}"/><polygon points="${to.x},${tip} ${to.x - 6},${tip - dir * 11} ${to.x + 6},${tip - dir * 11}"/></g>`);
      if (labelSegment.spot !== null) labels.push(`<g ${attrs}><text x="${labelSegment.spot + 2}" y="${labelY(labelSegment)}">${esc(text)}</text></g>`);
    }
    // SVG は後の要素ほど手前に描くので、ラベルは線をすべて描いた後に置く
    return [...lines, ...labels].join("");
  }

  // 図を配置し、「今」と「変更後」を切り替える関数を返す
  function layout(map) {
    const size = map.classList.contains("small") ? SIZE.small : SIZE.normal;
    const layers = $$(":scope > .layer", map), rows = layers.length;
    const boxes = readBoxes(layers, size), cols = Math.max(...boxes.map((box) => box.lastCol));
    const width = size.left + cols * size.w + (cols - 1) * size.gap + 12;
    const figure = map.closest("[data-state]"), states = figure ? ["now", "after"] : ["all"];
    const setState = (state) => {
      if (figure) figure.dataset.state = state;
      for (const { el } of boxes) {
        const kind = el.dataset[state] ?? el.dataset.is ?? "keep";
        el.dataset.kind = kind;
        $(":scope > .tag", el)?.remove();
        if (TAG[kind]) el.insertAdjacentHTML("beforeend", `<span class="tag">${TAG[kind]}</span>`);
      }
    };

    // 切り替えても箱が動かないように、行の高さと段数は、今と変更後の大きい方に合わせる
    map.style.width = `${width}px`;
    for (const box of boxes) Object.assign(box.el.style, { left: `${box.x}px`, width: `${box.w}px` });
    const rowH = Array(rows).fill(0);
    for (const state of states) {
      setState(state);
      for (const box of boxes) rowH[box.row] = Math.max(rowH[box.row], box.el.offsetHeight);
    }
    const plans = states.map((state) => {
      const arrows = readArrows(map, boxes, state);
      const gaps = route(arrows, boxes.filter((box) => inState(box.el, state)), rows, size, cols);
      return { state, arrows, levels: gaps.map((segments) => solveGap(segments, width)) };
    });
    const levels = Array.from({ length: rows + 1 }, (_, gap) => Math.max(...plans.map((plan) => plan.levels[gap])));

    // 一番上の横線の上と、一番下の横線の下に、どちらも LINE_MARGIN 空ける
    const gapHeight = (gap) => levels[gap] ? 2 * LINE_MARGIN + LEVEL_HEIGHT * (levels[gap] - 1) : 2 * size.pad + 8;
    let y = size.pad;
    const top = rowH.map((h, row) => { const rowTop = y; y += h + gapHeight(row + 1); return rowTop; });
    const height = levels[rows] ? y : top.at(-1) + rowH.at(-1) + size.pad;
    map.style.height = `${height}px`;
    layers.forEach((layer, row) => Object.assign(layer.style, { top: `${top[row] - size.pad}px`, height: `${rowH[row] + 2 * size.pad}px` }));
    for (const box of boxes) Object.assign(box.el.style, { top: `${size.pad}px`, height: `${rowH[box.row]}px` });
    layers.at(-1).insertAdjacentHTML("afterend", `<svg width="${width}" height="${height}" aria-hidden="true">${drawArrows(plans, top, rowH)}</svg>`);
    setState(states[0]);
    return setState;
  }

  // ---- 今・変更後の切り替えと、横のコード ----
  const figure = $("[data-state]");
  if (figure) {
    const map = $(".map", figure), setState = layout(map);
    const codes = $$("script[data-for]", figure);
    const findCode = (state, id) => codes.find((code) => code.dataset.for === id && inState(code, state));
    const panel = document.createElement("section");
    panel.className = "panel";
    panel.setAttribute("aria-live", "polite");
    $(".stage", figure).append(panel);
    const firstBox = { now: figure.dataset.now, after: figure.dataset.after };
    let picked = null;

    const show = (state, id) => {
      setState(state);
      for (const button of $$("[data-to-state]", figure)) button.setAttribute("aria-pressed", String(button.dataset.toState === state));
      for (const box of $$(".box", map)) box.setAttribute("aria-pressed", String(box.dataset.id === id));
      const code = findCode(state, id), { src, path, lead, lines } = code.dataset;
      const marks = {};
      for (const kind of ["bad", "add"]) for (const line of (code.dataset[kind] ?? "").split(",")) marks[line.trim()] = kind;
      panel.innerHTML = `
        <header>
          <h4>${esc($(`.box[data-id="${id}"] strong`, map).textContent)}</h4>
          <div class="path">${esc(src ?? path)}${src ? "" : "（提案・未実装）"}</div>
          <p class="lead">${esc(lead ?? "")}</p>
        </header>
        <pre>${numbered(code.textContent, parseInt(lines ?? "1", 10), marks)}</pre>`;
    };
    for (const button of $$("[data-to-state]", figure)) button.addEventListener("click", () => {
      const state = button.dataset.toState;
      show(state, picked && findCode(state, picked) ? picked : firstBox[state]);
    });
    for (const box of $$(".box", map)) box.addEventListener("click", () => {
      picked = box.dataset.id;
      show(figure.dataset.state, picked);
    });
    show("now", firstBox.now);
  }
  for (const map of $$(".map")) if (!map.closest("[data-state]")) layout(map);

  // ---- 本文のコード ----
  const DIFF_KIND = { "+": "add", "-": "bad" };
  for (const pre of $$("pre.code, pre.diff")) {
    const isDiff = pre.classList.contains("diff");
    pre.innerHTML = linesOf(pre.textContent).map((line) => isDiff
      ? `<span class="l ${DIFF_KIND[line[0]] ?? ""}">${esc(line[0] ?? "")}${color(line.slice(1))}</span>`
      : `<span class="l">${color(line)}</span>`).join("");
  }
})();
