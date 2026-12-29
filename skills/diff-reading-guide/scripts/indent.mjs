// 字下げで意味が変わりうる言語（Python・YAML など）の、字下げだけが変わった行の見せ方を決める。
// 深くなった行は、変更後の行を1行で出し、増えた空白を塗る。変更後の位置に出るので、今の構造を読み違えない。
// 浅くなった行は、消えた空白を変更後の行には塗れないので、GitHub の普通の diff と同じ削除と追加の行で出す。

const indentOf = (code) => code.slice(0, code.length - code.trimStart().length);

// 削除と追加の行を、key が同じ行の組（same）と、その間の残りに分け、順に並べて返す。
export function alignLines(dels, adds, key) {
  const x = dels.map(key);
  const y = adds.map(key);
  const dp = Array.from({ length: x.length + 1 }, () => new Uint16Array(y.length + 1));
  for (let i = x.length - 1; i >= 0; i--) {
    for (let j = y.length - 1; j >= 0; j--) {
      dp[i][j] = x[i] === y[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const segments = [];
  const rest = () => {
    if (!segments.length || segments.at(-1).same) segments.push({ same: false, dels: [], adds: [] });
    return segments.at(-1);
  };
  let i = 0;
  let j = 0;
  while (i < x.length && j < y.length) {
    if (x[i] === y[j]) segments.push({ same: true, dels: [dels[i++]], adds: [adds[j++]] });
    else if (dp[i + 1][j] >= dp[i][j + 1]) rest().dels.push(dels[i++]);
    else rest().adds.push(adds[j++]);
  }
  if (i < x.length) rest().dels.push(...dels.slice(i));
  if (j < y.length) rest().adds.push(...adds.slice(j));
  return segments;
}

// 連続する削除の行 dels と追加の行 adds を、表示する行の配列にして返す。字下げだけが変わった行が無ければ null を返す。
// 深くなった行は、塗る範囲（ranges）と変更前の行（left）を持つ "ctx" にする。
// 続けて浅くなった行は、同じ unit を持つ "del" の並びと "add" の並びにする。両者は上から順に対応する。
export function mergeIndentChanges(dels, adds, newUnit) {
  const segments = alignLines(dels, adds, (r) => r.code.trim());
  if (!segments.some((s) => s.same)) return null;
  const fresh = (r) => ({ ...r, ranges: undefined });
  const out = [];
  let shallower = [];
  const flush = () => {
    if (shallower.length === 0) return;
    const unit = newUnit();
    out.push(...shallower.map(([d]) => ({ ...d, unit })), ...shallower.map(([, a]) => ({ ...a, unit })));
    shallower = [];
  };
  for (const s of segments) {
    if (!s.same) {
      flush();
      out.push(...s.dels.map(fresh), ...s.adds.map(fresh));
      continue;
    }
    const [d] = s.dels;
    const [a] = s.adds;
    const [from, to] = [indentOf(d.code), indentOf(a.code)];
    if (to.startsWith(from)) {
      flush();
      const ranges = to.length > from.length ? [[from.length, to.length]] : undefined;
      out.push({ ...fresh(a), type: "ctx", note: a.note ?? d.note, oldNo: d.oldNo, ranges, left: fresh(d) });
      continue;
    }
    // タブとスペースの入れ替えのように、片方がもう片方の続きでない時は、両方の字下げを塗る。
    const shortened = from.startsWith(to);
    shallower.push([
      { ...d, ranges: [[shortened ? to.length : 0, from.length]] },
      { ...a, ranges: shortened || to === "" ? [] : [[0, to.length]] },
    ]);
  }
  flush();
  return out;
}
