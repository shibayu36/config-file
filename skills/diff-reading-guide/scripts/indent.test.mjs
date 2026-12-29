// 使い方: node --test indent.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { mergeIndentChanges } from "./indent.mjs";

const rows = (type, code) => code.split("\n").map((line, i) => ({ type, code: line, [type === "del" ? "oldNo" : "newNo"]: i + 1 }));

// 行を "<記号> <変更前の行番号>|<変更後の行番号> <コード>" にする。塗る範囲は【】で示す。
function show(row) {
  let { code } = row;
  for (const [s, e] of [...row.ranges ?? []].reverse()) code = `${code.slice(0, s)}【${code.slice(s, e)}】${code.slice(e)}`;
  return `${{ ctx: " ", del: "-", add: "+" }[row.type]} ${row.oldNo ?? ""}|${row.newNo ?? ""} ${code}`;
}

function run(before, after) {
  let unit = 0;
  return mergeIndentChanges(rows("del", before), rows("add", after), () => ++unit)?.map(show) ?? null;
}

test("深くなった行は、変更後の行だけを出し、増えた空白を塗る", () => {
  assert.deepEqual(run("for x in xs:\n    save(x)\nnotify(xs)", "if ok:\n    for x in xs:\n        save(x)\n        notify(xs)"), [
    "+ |1 if ok:",
    "  1|2 【    】for x in xs:",
    "  2|3     【    】save(x)",
    "  3|4 【        】notify(xs)",
  ]);
});

test("浅くなった行は、削除の並びと追加の並びにし、消えた空白を塗る", () => {
  assert.deepEqual(run("if ok:\n    for x in xs:\n        save(x)", "for x in xs:\n    save(x)\ndone()"), [
    "- 1| if ok:",
    "- 2| 【    】for x in xs:",
    "- 3|     【    】save(x)",
    "+ |1 for x in xs:",
    "+ |2     save(x)",
    "+ |3 done()",
  ]);
});

test("タブとスペースの入れ替えは、両方の字下げを塗る", () => {
  assert.deepEqual(run("\tsave(x)", "    save(x)"), ["- 1| 【\t】save(x)", "+ |1 【    】save(x)"]);
});

test("行の途中の空白の違いは、字下げの変更とみなさない", () => {
  assert.equal(run('x = "a b"', 'x = "ab"'), null);
});
