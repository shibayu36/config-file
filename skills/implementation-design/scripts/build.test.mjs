import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("./build.mjs", import.meta.url));
let dir, rev;
const git = (...args) => execFileSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { encoding: "utf8" }).trim();

before(() => {
  dir = mkdtempSync(join(tmpdir(), "implementation-design-"));
  git("init", "-q");
  writeFileSync(join(dir, "a.ts"), "one\ntwo\nthree\n");
  git("add", "a.ts");
  git("commit", "-q", "-m", "a");
  rev = git("rev-parse", "HEAD");
});
after(() => rmSync(dir, { recursive: true, force: true }));

const build = (html) => {
  writeFileSync(join(dir, "in.html"), html);
  const { status, stderr } = spawnSync("node", [script, "in.html", "out.html"], { cwd: dir, encoding: "utf8" });
  return { status, stderr, out: status === 0 ? readFileSync(join(dir, "out.html"), "utf8") : "" };
};
const base = () => `<h1 id="top">設計</h1>
<div data-state="now" data-now="A" data-after="B" data-rev="${rev}">
<div class="map"><div class="layer"><b>層</b>
<button type="button" class="box" data-id="A" data-col="1"><strong>A</strong></button>
<button type="button" class="box" data-id="B" data-col="2" data-in="after" data-after="add"><strong>B</strong></button></div>
<ol class="arrows"><li data-in="after" data-from="A" data-to="B">値</li></ol></div>
<script type="text/plain" data-for="A" data-src="a.ts" data-lines="2-3" data-lead="a => b"></script>
<script type="text/plain" data-for="B" data-in="after" data-path="b.tsx">
return <main>提案</main>;
</script>
</div>`;
const buildWith = (from, to) => {
  assert.ok(base().includes(from));
  return build(base().replace(from, to));
};

test("git から指定した行を写し、属性の > や、コードの中の <main> も壊さない", () => {
  const { status, stderr, out } = build(base());
  assert.equal(status, 0, stderr);
  assert.match(out, /data-lead="a => b">\ntwo\nthree\n<\/script>/);
  assert.match(out, /<h1 id="top">設計<\/h1>/);
  assert.match(out, /return <main>提案<\/main>;/);
});

test("組み立て済みの HTML を渡しても、同じ HTML になる", () => {
  const first = build(base()).out;
  assert.equal(build(first).out, first);
});

for (const [name, from, to, error] of [
  ["ファイルに無い行", 'data-lines="2-3"', 'data-lines="2-9"', /行の範囲が正しくない/],
  ["図に無い箱への矢印", 'data-to="B"', 'data-to="X"', /data-to="X" の箱が無い/],
  ["片方の図にしか無い箱への、両方に出る矢印", '<li data-in="after"', "<li", /今の図に出ない/],
  ["同じ層の同じ列にある箱", 'data-col="2"', 'data-col="1"', /同じ層の同じ列にある/],
  ["今の図に出ない箱を、最初に開く指定", 'data-now="A"', 'data-now="B"', /図の data-now に/],
  ["コードの無い箱", 'data-for="A"', 'data-for="Z"', /箱 A: 今のコードが無い/],
  ["写した範囲の外に色を付ける指定", 'data-lines="2-3"', 'data-lines="2-3" data-bad="4"', /data-bad は、2〜3/],
  ["色を付ける行の、範囲での指定", 'data-lines="2-3"', 'data-lines="2-3" data-bad="2-3"', /data-bad は、2〜3/],
]) test(`${name}は、エラーで止まる`, () => {
  const { status, stderr } = buildWith(from, to);
  assert.equal(status, 1);
  assert.match(stderr, error);
});

for (const html of [
  '<img src="https://example.com/a.png">',
  "<img src='//example.com/a.png'>",
  '<img srcset="https://example.com/a.png 2x">',
  '<link rel="stylesheet" href="a.css">',
  '<svg><use xlink:href="https://example.com/a.svg#m"/></svg>',
  '<p style="background:url(//example.com/a.png)"></p>',
  "<style>@import 'https://example.com/a.css';</style>",
]) test(`外部を読み込む記述は、エラーで止まる: ${html}`, () => {
  assert.match(build(base() + html).stderr, /外部を読み込む記述は使えない/);
});

for (const html of [
  '<a href="https://example.com/">リンク</a>',
  '<img src="data:image/png;base64,AAAA">',
  '<svg><use href="#m"/><path marker-end="url(#m)" style="fill:url(#g)"/></svg>',
  "<code>@import</code><pre>background: url(https://example.com/a.png)</pre>",
]) test(`外部を読み込まない記述は、組み立てられる: ${html}`, () => {
  const { status, stderr } = build(base() + html);
  assert.equal(status, 0, stderr);
});
