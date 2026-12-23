// 使い方: node --test github-link.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { blobUrl, focusLines, githubRepoUrl } from "./github-link.mjs";

const ctx = (oldNo, newNo) => ({ type: "ctx", oldNo, newNo });
const add = (newNo) => ({ type: "add", newNo });
const del = (oldNo) => ({ type: "del", oldNo });

test("PR と remote のURLから、GitHub のリポジトリのURLを取り出す", () => {
  for (const url of [
    "https://github.com/org/my.repo/pull/12",
    "https://github.com/org/my.repo.git",
    "https://github.com/org/my.repo",
    "https://user@github.com/org/my.repo.git",
    "git@github.com:org/my.repo.git",
    "ssh://git@github.com/org/my.repo.git",
  ]) assert.equal(githubRepoUrl(url), "https://github.com/org/my.repo", url);
});

test("GitHub でないURLは null にする", () => {
  for (const url of ["", "git@gitlab.com:org/repo.git", "https://example.com/github.com/org/repo", "https://github.com.example.com/org/repo"]) {
    assert.equal(githubRepoUrl(url), null, url);
  }
});

test("最初に変わったひとかたまりの行を選ぶ", () => {
  assert.deepEqual(focusLines([ctx(68, 68), del(69), add(69), { type: "note" }, add(70), ctx(70, 71), add(72)], "newNo"), [69, 70]);
});

test("削除だけなら、変更後のファイルで残った隣の行を選ぶ", () => {
  assert.deepEqual(focusLines([ctx(1, 1), del(2), ctx(3, 2)], "newNo"), [2, 2]);
  assert.deepEqual(focusLines([ctx(1, 1), del(2)], "newNo"), [1, 1]);
  assert.equal(focusLines([del(2)], "newNo"), null);
});

test("変更の無いコードは、最初に見せた行を選ぶ", () => {
  assert.deepEqual(focusLines([{ type: "ctx", newNo: 5 }, { type: "ctx", newNo: 6 }, { type: "ctx", newNo: 20 }], "newNo"), [5, 5]);
});

test("パスの記号はエスケープし、行の範囲を付ける", () => {
  assert.equal(blobUrl("https://github.com/o/r", "abc", "app/[id]/a b#.ts", [3, 5]), "https://github.com/o/r/blob/abc/app/%5Bid%5D/a%20b%23.ts?plain=1#L3-L5");
  assert.equal(blobUrl("https://github.com/o/r", "abc", "a.ts", [3, 3]), "https://github.com/o/r/blob/abc/a.ts?plain=1#L3");
  assert.equal(blobUrl("https://github.com/o/r", "abc", "a.ts", null), "https://github.com/o/r/blob/abc/a.ts?plain=1");
});
