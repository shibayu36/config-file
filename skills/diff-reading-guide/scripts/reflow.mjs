// 改行の入れ替えを含む変更の塊について、変更前のコードを変更後の改行位置に合わせて並べ直す。
// 塊全体を単語と記号の列にして比べるので、formatter が行を分けたりまとめたりしただけの部分は変更の無い行になる。

// 改行と字下げが意味を持つ言語（Python・YAML）は、並べ直すと意味の違いが隠れるので含めない。
const REFLOW_LANGS = new Set(["go", "typescript", "tsx", "javascript", "json", "sql", "proto"]);
const TRAILING_COMMA_LANGS = new Set(["go", "typescript", "tsx", "javascript"]);

// 改行を挟むかどうかで文の区切りが変わる単語。
const BREAK_SENSITIVE_AFTER = {
  go: new Set(["return", "break", "continue", "goto", "fallthrough"]),
  js: new Set(["return", "throw", "break", "continue", "yield", "async"]),
};

// github-light で文字列とコメントに付く色。コードと分けて単語に区切る。
const STRING_COLOR = "#032F62";
const COMMENT_COLOR = "#6A737D";

const TOKEN = /"(?:[^"\\]|\\.)*"|[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー]|[\p{L}\p{N}_$]+|===|!==|\*\*=|&&=|\|\|=|\?\?=|\.\.\.|=>|==|!=|<=|>=|&&|\|\||\?\?|\?\.|\+\+|--|\+=|-=|\*=|\/=|%=|&=|\|=|\^=|\*\*|<<|<-|:=|->|::|\s+|./gu;
const TEXT_TOKEN = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー]|[\p{L}\p{N}_$]+|\s+|./gu;
const BLANK_LINE = "\n";
const CONTINUED_STRING = "\n\n";

const MAX_CELLS = 10_000_000;

const isWord = (t) => /[\p{L}\p{N}_$]/u.test(t.text);
const wordChars = (toks) => toks.reduce((n, t) => n + (isWord(t) ? t.text.length : 0), 0);

// 半分以上の単語が一致するか、片側の単語がほぼすべてもう片側に残っていれば、似ているとみなす。
function isSimilar(olds, news) {
  const common = wordChars(olds.filter((t) => t.match));
  const [short, long] = [wordChars(olds), wordChars(news)].sort((a, b) => a - b);
  return common >= 0.5 * long || (common >= 0.9 * short && long <= 4 * short);
}

// 行の中身を、連続する同じ種類（コード・文字列・コメント）の区間に分ける。
function regions(row) {
  const out = [];
  let pos = 0;
  for (const t of row.tokens ?? [{ content: row.code }]) {
    const color = t.color?.toUpperCase();
    const kind = color === STRING_COLOR ? "string" : color === COMMENT_COLOR ? "comment" : "code";
    const end = Math.min(pos + t.content.length, row.code.length);
    if (end > pos) {
      if (out.at(-1)?.kind === kind) out.at(-1).end = end;
      else out.push({ kind, start: pos, end });
    }
    pos += t.content.length;
  }
  return out;
}

// rows を、比べる単位の列にする。空白は捨てるが、文字列の中の空白は意味を持つので、字下げのほかは残す。
function lex(rows, lang) {
  const out = [];
  let prevEndsInString = false;
  rows.forEach((row, r) => {
    const parts = regions(row);
    if (prevEndsInString && parts[0]?.kind === "string") out.push({ text: CONTINUED_STRING, row: r, start: 0, end: 0 });
    prevEndsInString = parts.at(-1)?.kind === "string";
    if (row.code.trim() === "") {
      out.push({ text: BLANK_LINE, row: r, start: 0, end: 0 });
      return;
    }
    const indent = row.code.length - row.code.trimStart().length;
    for (const { kind, start, end } of parts) {
      const from = Math.max(start, indent);
      if (from >= end) continue;
      for (const m of row.code.slice(from, end).matchAll(kind === "code" ? TOKEN : TEXT_TOKEN)) {
        if (kind !== "string" && m[0].trim() === "") continue;
        out.push({ text: m[0], row: r, start: from + m.index, end: from + m.index + m[0].length, code: kind === "code", comment: kind === "comment" });
      }
    }
  });
  return TRAILING_COMMA_LANGS.has(lang) ? withTrailingCommas(out) : out;
}

// 閉じ括弧の前に末尾カンマが無ければ、表示しないカンマ（virtual）を補い、末尾カンマの有無を差にしない。
function withTrailingCommas(toks) {
  const out = [];
  for (const t of toks) {
    const prev = out.at(-1);
    if (t.code && /^[)\]}]$/.test(t.text) && prev && !/^[,;([{\n]/.test(prev.text)) {
      out.push({ text: ",", row: prev.row, start: prev.end, end: prev.end, virtual: true });
    }
    out.push(t);
  }
  return out;
}

// 対応付けの点数。記号は偶然一致しやすいので、単語の一致と、前の要素から続く一致を重く見る。
// 補ったカンマは、本物のカンマや括弧の対応を崩さないよう最も軽くする。
const WORD_SCORE = 6;
const SYMBOL_SCORE = 2;
const VIRTUAL_SCORE = 1;
const RUN_BONUS = 4;

// a と b を順番を保って対応付け、点数の合計が最も高くなる相手を各要素の match に入れる。大きすぎれば false を返す。
function matchTokens(a, b) {
  const w = b.length + 1;
  const cells = (a.length + 1) * w;
  if (cells > MAX_CELLS) return false;
  // best は a[i..] と b[j..] の最高点、paired は a[i] と b[j] を対応させた時の最高点（対応させられなければ 0）。
  const best = new Uint32Array(cells);
  const paired = new Uint32Array(cells);
  const continues = (at) => paired[at] > 0 && paired[at] + RUN_BONUS >= best[at];
  for (let i = a.length - 1; i >= 0; i--) {
    const score = isWord(a[i]) ? WORD_SCORE : SYMBOL_SCORE;
    for (let j = b.length - 1; j >= 0; j--) {
      const at = i * w + j;
      const next = at + w + 1;
      if (a[i].text === b[j].text) paired[at] = (a[i].virtual || b[j].virtual ? VIRTUAL_SCORE : score) + (continues(next) ? paired[next] + RUN_BONUS : best[next]);
      best[at] = Math.max(paired[at], best[at + w], best[at + 1]);
    }
  }
  let inRun = false;
  for (let i = 0, j = 0; i < a.length && j < b.length;) {
    const at = i * w + j;
    if (paired[at] > 0 && (inRun ? continues(at) : paired[at] === best[at])) {
      a[i++].match = b[j];
      b[j].match = a[i - 1];
      j++;
      inRun = true;
      continue;
    }
    inRun = false;
    if (best[at + w] >= best[at + 1]) i++;
    else j++;
  }
  return true;
}

function byRow(toks, count) {
  const out = Array.from({ length: count }, () => []);
  for (const t of toks) out[t.row].push(t);
  return out;
}

// 片側にしか無い要素の並びを、同じ要素が続く範囲で前にずらし、行の先頭から始まるようにする。
// 例えば配列に "b", の行を足した時に、前の行の終わりの記号ではなく、足した行がそのまま変更になる。
function alignGapsToLines(toks) {
  const startsLine = (i) => i === 0 || toks[i - 1].row !== toks[i].row;
  for (let start = 0; start < toks.length; start++) {
    if (toks[start].match) continue;
    let end = start;
    while (end < toks.length && !toks[end].match) end++;
    let shift = 0;
    while (!startsLine(start - shift) && toks[start - shift - 1].match && toks[start - shift - 1].text === toks[end - shift - 1].text) shift++;
    if (shift > 0 && startsLine(start - shift)) {
      for (let k = 1; k <= shift; k++) {
        const from = toks[start - k];
        const to = toks[end - k];
        to.match = from.match;
        to.match.match = to;
        from.match = undefined;
      }
    }
    start = end;
  }
}

function unmatch(t) {
  t.match.match = undefined;
  t.match = undefined;
}

// 単語のある行で記号しか一致していなければ、偶然の一致なので外す。
function dropWeakMatches(rowsOfTokens) {
  for (const toks of rowsOfTokens) {
    if (!toks.some(isWord) || toks.some((t) => t.match && isWord(t))) continue;
    for (const t of toks) {
      if (t.match) unmatch(t);
    }
  }
}

// コメントだけの行は途中でちぎらず、最も多く一致した行だけと対応させる。
function keepCommentsWhole(oldRows) {
  for (const toks of oldRows) {
    if (toks.length === 0 || !toks.every((t) => t.comment)) continue;
    const chars = new Map();
    for (const t of toks) if (t.match) chars.set(t.match.row, (chars.get(t.match.row) ?? 0) + wordChars([t]));
    const [main] = [...chars].sort((x, y) => y[1] - x[1])[0] ?? [];
    for (const t of toks) if (t.match && t.match.row !== main) unmatch(t);
  }
}

// 改行の有無で意味が変わりうる箇所か。prev と next は隣り合う要素。
function isBreakSensitive(prev, next, lang) {
  if (lang === "go") return BREAK_SENSITIVE_AFTER.go.has(prev.text);
  if (!["typescript", "tsx", "javascript"].includes(lang)) return false;
  if (BREAK_SENSITIVE_AFTER.js.has(prev.text) || /^(\+\+|--)$/.test(next.text)) return true;
  // JSX では、タグや {} と文字の間の空白は表示されるが、改行は表示されない。
  return lang === "tsx" && ((/^[>}]$/.test(prev.text) && isWord(next)) || (isWord(prev) && /^[<{]$/.test(next.text)));
}

// 両側で隣り合う要素の間の改行を比べる。改行の入れ替えが無いか、意味が変わりうる入れ替えがあれば false を返す。
function hasOnlySafeRewraps(oldToks, newToks, lang) {
  const real = oldToks.filter((t) => !t.virtual);
  const newNext = new Map();
  let prevNew = null;
  for (const t of newToks) {
    if (t.virtual) continue;
    if (prevNew) newNext.set(prevNew, t);
    prevNew = t;
  }
  let rewrapped = false;
  for (let i = 0; i + 1 < real.length; i++) {
    const [p, n] = [real[i], real[i + 1]];
    if (!p.match) continue;
    let q = newNext.get(p.match);
    // 末尾カンマだけが挟まる時も、隣り合うとみなす。
    if (q?.text === "," && q.match?.virtual) q = newNext.get(q);
    let m = n;
    if (n.text === "," && n.match?.virtual) m = real[i + 2];
    if (!m || !q || m.match !== q) continue;
    if ((p.row !== m.row) === (p.match.row !== q.row)) continue;
    if (isBreakSensitive(p, m, lang)) return false;
    rewrapped = true;
  }
  return rewrapped;
}

// 変更前の各要素を、変更後のどの行に置くかを決める。
// 一致した要素の無い行は、変更後の行には混ぜず、消えた行としてそのまま残す（row の代わりに null を入れる）。
function placeOldTokens(oldRows, oldToks) {
  const place = new Map();
  for (const toks of oldRows) {
    let at = null;
    for (const t of toks) {
      if (t.match) at = t.match.row;
      place.set(t, at);
    }
    const first = toks.find((t) => t.match);
    if (first) for (const t of toks) {
      if (t === first) break;
      place.set(t, first.match.row);
    }
  }
  // 前後が同じ行に入るなら、間にある消えた行もその行に入れる。
  const nextPlace = new Array(oldToks.length).fill(null);
  for (let i = oldToks.length - 1, at = null; i >= 0; i--) {
    at = place.get(oldToks[i]) ?? at;
    nextPlace[i] = at;
  }
  let prev = null;
  oldToks.forEach((t, i) => {
    const p = place.get(t);
    if (p !== null) prev = p;
    else if (prev !== null && prev === nextPlace[i]) place.set(t, prev);
  });
  return place;
}

// 行の色分けから、[start, end) の範囲を切り出す。
function sliceTokens(row, start, end) {
  const out = [];
  let pos = 0;
  for (const t of row.tokens ?? [{ content: row.code }]) {
    const s = Math.max(start, pos);
    const e = Math.min(end, pos + t.content.length);
    if (e > s) out.push({ ...t, content: t.content.slice(s - pos, e - pos) });
    pos += t.content.length;
  }
  return out;
}

const mergeRanges = (ranges) => ranges.reduce((out, [s, e]) => {
  if (out.at(-1)?.[1] === s) out.at(-1)[1] = e;
  else out.push([s, e]);
  return out;
}, []);

// 変わった要素の範囲を返す。変わった要素が続く時は、間の空白も含める。
function changedRanges(toks, code) {
  const out = [];
  let prev = null;
  for (const t of toks) {
    if (t.virtual) continue;
    if (!t.match) {
      const joined = prev && !prev.match && code.slice(prev.at + prev.len, t.at).trim() === "";
      out.push([joined ? prev.at + prev.len : t.at, t.at + t.len]);
    }
    prev = t;
  }
  return mergeRanges(out.filter(([s, e]) => e > s));
}

// 変更前の要素を1行に並べた行を作る。元の改行の位置は breaks に入れる。
function joinOldTokens(toks, dels, indent) {
  let code = indent;
  const tokens = [{ content: indent }];
  const breaks = [];
  const placed = [];
  let prev = null;
  for (const t of toks) {
    if (t.virtual) continue;
    let start = t.start;
    if (prev && prev.row === t.row) start = prev.end;
    else if (prev) breaks.push(code.length);
    tokens.push(...sliceTokens(dels[t.row], start, t.end));
    code += dels[t.row].code.slice(start, t.end);
    placed.push({ match: t.match, at: code.length - (t.end - t.start), len: t.end - t.start });
    prev = t;
  }
  return { code, tokens, breaks, ranges: changedRanges(placed, code) };
}

// 空白だけが違う行どうしで同じになる値を返す。文字列の中の空白は、並べ直せる言語なら違いとして残す。
export function lineKey(row, lang) {
  if (!REFLOW_LANGS.has(lang)) return row.code.replace(/\s+/g, "");
  return lex([row], lang).filter((t) => !t.virtual).map((t) => t.text).join("\0");
}

const joinNotes = (notes) => [...new Set(notes.filter(Boolean))].join(" ") || null;

// 連続する削除の行 dels と追加の行 adds を、並べ直した行の配列にして返す。並べ直さない方がよい時は null を返す。
// 行には code・tokens（色分け）・行番号が要る。返す行は次のとおり。
// - 改行の位置だけが違う行: "ctx"。変更前の複数の行にまたがれば oldNoEnd を持つ
// - 変わった行: "del" と "add" の組。組の行は同じ unit を持ち、塗る範囲（ranges）が付いている
// - 片側にしか無い行: 元の "del" か "add" の行
export function reflow(dels, adds, lang, newUnit) {
  if (!REFLOW_LANGS.has(lang) || dels.length === 0 || adds.length === 0) return null;
  const oldToks = lex(dels, lang);
  const newToks = lex(adds, lang);
  if (!matchTokens(oldToks, newToks)) return null;
  const oldRows = byRow(oldToks, dels.length);
  const newRows = byRow(newToks, adds.length);
  alignGapsToLines(oldToks);
  alignGapsToLines(newToks);
  keepCommentsWhole(oldRows);
  dropWeakMatches(newRows);
  dropWeakMatches(oldRows);

  // 似ていない塊は書き直しなので、並べ直さない。
  if (!isSimilar(oldToks, newToks)) return null;
  if (!hasOnlySafeRewraps(oldToks, newToks, lang)) return null;

  const place = placeOldTokens(oldRows, oldToks);
  const placedOn = Array.from({ length: adds.length }, () => []);
  const goneBefore = Array.from({ length: adds.length + 1 }, () => []);
  let next = 0;
  for (const t of oldToks) {
    const at = place.get(t);
    if (at === null) {
      if (goneBefore[next].at(-1) !== t.row) goneBefore[next].push(t.row);
    } else if (!t.virtual) {
      placedOn[at].push(t);
      next = at + 1;
    }
  }

  const lastPlace = new Map();
  for (const t of oldToks) if (place.get(t) !== null) lastPlace.set(t.row, place.get(t));
  const numbered = new Set();
  const out = [];
  adds.forEach((add, r) => {
    for (const g of goneBefore[r]) out.push({ ...dels[g], ranges: undefined });
    const olds = placedOn[r];
    if (olds.length === 0) {
      out.push({ ...add, ranges: undefined });
      return;
    }
    const oldRowIds = [...new Set(olds.map((t) => t.row))];
    const fresh = oldRowIds.filter((id) => !numbered.has(id));
    fresh.forEach((id) => numbered.add(id));
    const oldNo = dels[fresh[0]]?.oldNo;
    const oldNoEnd = fresh.length > 1 ? dels[fresh.at(-1)].oldNo : undefined;
    const oldNote = joinNotes(oldRowIds.filter((id) => lastPlace.get(id) === r).map((id) => dels[id].note));

    const changed = [...olds, ...newRows[r]].some((t) => !t.match && !t.virtual);
    if (!changed) {
      const whole = oldRowIds.length === 1 && olds.length === oldRows[oldRowIds[0]].filter((t) => !t.virtual).length;
      const left = whole ? { ...dels[oldRowIds[0]], ranges: undefined } : { ...add, type: "del", note: oldNote, ranges: undefined, oldNo, oldNoEnd };
      out.push({ ...add, type: "ctx", ranges: undefined, note: joinNotes([oldNote, add.note]), oldNo, oldNoEnd, left });
      return;
    }
    const unit = newUnit();
    const indent = add.code.slice(0, add.code.length - add.code.trimStart().length);
    const del = joinOldTokens(olds, dels, indent);
    const similar = isSimilar(olds, newRows[r]);
    const addRanges = changedRanges(newRows[r].map((t) => ({ match: t.match, virtual: t.virtual, at: t.start, len: t.end - t.start })), add.code);
    out.push({ type: "del", ...del, ranges: similar ? del.ranges : [], note: oldNote, oldNo, oldNoEnd, unit });
    out.push({ ...add, ranges: similar ? addRanges : [], unit });
  });
  for (const g of goneBefore[adds.length]) out.push({ ...dels[g], ranges: undefined });
  // 変更の行が減らないなら、並べ直しても読みやすくならない。
  return out.filter((r) => r.type !== "ctx").length < dels.length + adds.length ? out : null;
}
