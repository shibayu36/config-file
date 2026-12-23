// 使い方: node --test reflow.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { createHighlighter, THEME } from "../vendor/highlight.mjs";
import { lineKey, reflow } from "./reflow.mjs";

const highlighter = await createHighlighter();

function rows(type, no, code, lang) {
  const tokens = highlighter.codeToTokens(code, { lang, theme: THEME }).tokens;
  return code.split("\n").map((line, i) => ({ type, code: line, tokens: tokens[i], [type === "del" ? "oldNo" : "newNo"]: no + i }));
}

// 行を "<記号> <変更前の行番号>|<変更後の行番号> <コード>" にする。塗る範囲は【】、元の改行は ↵ で示す。
function show(row) {
  const marks = [
    ...(row.ranges ?? []).flatMap(([s, e]) => [[s, 1, "【"], [e, 0, "】"]]),
    ...(row.breaks ?? []).map((b) => [b, 2, "↵"]),
  ].sort((a, b) => b[0] - a[0] || b[1] - a[1]);
  let code = row.code;
  for (const [at, , mark] of marks) code = code.slice(0, at) + mark + code.slice(at);
  const oldNo = row.oldNoEnd ? `${row.oldNo}-${row.oldNoEnd}` : row.oldNo ?? "";
  return `${{ ctx: " ", del: "-", add: "+" }[row.type]} ${oldNo}|${row.newNo ?? ""} ${code}`;
}

function run(before, after, lang = "typescript") {
  let unit = 0;
  const out = reflow(rows("del", 1, before, lang), rows("add", 1, after, lang), lang, () => ++unit);
  return out && out.map(show);
}

test("改行と本当の変更が混ざった行は、変更前を変更後の改行位置に並べ直して、変わった単語だけを塗る", () => {
  assert.deepEqual(run(
    `const { ticketRow, closeFailed } = await db.transaction(
  async (tx) => {`,
    "const ticketRow = await db.transaction(async (tx) => {",
  ), [
    "- 1-2| const 【{】 ticketRow【, closeFailed }】 = await db.transaction(↵async (tx) => {",
    "+ |1 const ticketRow = await db.transaction(async (tx) => {",
  ]);
});

test("閉じ括弧の改行と末尾カンマだけの違いは、変更の無い行にする", () => {
  assert.deepEqual(run(
    `    return { ticketRow: updated, closeFailed };
  },
);`,
    `  return updated;
});`,
  ), [
    "- 1|   return 【{ ticketRow:】 updated【, closeFailed }】;",
    "+ |1   return updated;",
    "  2-3|2 });",
  ]);
});

test("改行だけが変わった塊は、すべて変更の無い行にする", () => {
  assert.deepEqual(run(
    "export const find = async (tx: Tx, ticketId: string) => {",
    `export const find = async (
  tx: Tx,
  ticketId: string,
) => {`,
  ), ["  1|1 export const find = async (", "  |2   tx: Tx,", "  |3   ticketId: string,", "  |4 ) => {"]);
});

test("引数を足して行が分かれた時は、足した行だけを追加にする", () => {
  assert.deepEqual(run(
    "await notify({ ticketId, message: build(ticket) });",
    `await notify({
  ticketId,
  message: build(ticket),
  channel: "slack",
});`,
  ), ["  1|1 await notify({", "  |2   ticketId,", "  |3   message: build(ticket),", '+ |4   channel: "slack",', "  |5 });"]);
});

test("足した行の中に似た記号があっても、閉じ括弧の行は対応させる", () => {
  assert.deepEqual(run(
    "{ ticketId, userId: user.id },",
    `{
  ticketId,
  userId: user.id,
  ...(groupIds.length > 0 ? { groupIds: [...groupIds] } : {}),
},`,
  ), ["  1|1 {", "  |2   ticketId,", "  |3   userId: user.id,", "+ |4   ...(groupIds.length > 0 ? { groupIds: [...groupIds] } : {}),", "  |5 },"]);
});

test("配列に文字列を足して行が分かれた時は、足した行だけを追加にする", () => {
  assert.deepEqual(run(
    'expect(labels).toEqual(["やり直す", "太字", "斜体"]);',
    `expect(labels).toEqual([
  "やり直す",
  "標準",
  "太字",
  "斜体",
]);`,
  ), ["  1|1 expect(labels).toEqual([", '  |2   "やり直す",', '+ |3   "標準",', '  |4   "太字",', '  |5   "斜体",', "  |6 ]);"]);
});

test("まとめられた行の間で消えた行は、まとめた行の中に塗って出す", () => {
  assert.deepEqual(run(
    `await notify({
  ticketId,
  channel,
  message,
});`,
    "await notify({ ticketId, message });",
  ), ["- 1-5| await notify({↵ticketId,【↵channel,】↵message,↵});", "+ |1 await notify({ ticketId, message });"]);
});

test("改行の入れ替えが無い塊は並べ直さない", () => {
  assert.equal(run("const a = load(x);\nconst b = 1;", "const a = load(y);\nconst b = 1;"), null);
});

test("一致が少ない塊は並べ直さない", () => {
  assert.equal(run("const total = items.reduce((sum, item) => sum + item.price, 0);", "for (const row of rows) {\n  print(row);\n}"), null);
});

test("改行で意味が変わる return の後は並べ直さない", () => {
  assert.equal(run("return buildMessage(ticket);", "return\nbuildMessage(ticket);"), null);
  assert.equal(run("return buildMessage(ticket)", "return\nbuildMessage(ticket)", "go"), null);
});

test("Python と YAML は並べ直さない", () => {
  assert.equal(run("notify(ticket, message)", "notify(\n    ticket,\n    message,\n)", "python"), null);
  assert.equal(run("key: [aaa, bbb]", "key:\n  [aaa, bbb]", "yaml"), null);
});

test("文字列の中の空白の違いは塗る", () => {
  assert.deepEqual(run('notify(ticket, "hello world");', 'notify(\n  ticket,\n  "hello  world",\n);'), [
    "  1|1 notify(",
    "  |2   ticket,",
    '- |   "hello【 】world"',
    '+ |3   "hello【  】world",',
    "  |4 );",
  ]);
  const key = (code) => lineKey(rows("del", 1, code, "typescript")[0], "typescript");
  assert.notEqual(key('f("a b")'), key('f("ab")'));
  assert.equal(key('  f( "a b" )'), key('f("a b")'));
});

test("テンプレートリテラルの中の改行は、整形とみなさない", () => {
  const out = run("query(tx, `select id\nfrom tickets`);", "query(\n  tx,\n  `select id from tickets`,\n);");
  assert.ok(out === null || out.some((l) => l.startsWith("-")));
});

test("Go で引数を1行ずつに分けた塊は、変更の無い行にする", () => {
  assert.deepEqual(run("func Find(ctx context.Context, id string) error {", "func Find(\n\tctx context.Context,\n\tid string,\n) error {", "go"),
    ["  1|1 func Find(", "  |2 \tctx context.Context,", "  |3 \tid string,", "  |4 ) error {"]);
});
