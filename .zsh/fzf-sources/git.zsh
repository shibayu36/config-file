function fzf-git-recent-branches () {
    local selected_branch=$(git for-each-ref --format='%(refname)' --sort=-committerdate refs/heads | \
        perl -pne 's{^refs/heads/}{}' | \
        fzf)
    if [ -n "$selected_branch" ]; then
        BUFFER="git checkout ${selected_branch}"
        zle accept-line
    fi
    zle clear-screen
}
zle -N fzf-git-recent-branches

function fzf-git-recent-all-branches () {
    local selected_branch=$(git for-each-ref --format='%(refname)' --sort=-committerdate refs/heads refs/remotes | \
        perl -pne 's{^refs/(heads|remotes)/}{}' | \
        fzf)
    if [ -n "$selected_branch" ]; then
        BUFFER="git checkout -t ${selected_branch}"
        zle accept-line
    fi
    zle clear-screen
}
zle -N fzf-git-recent-all-branches

# open PRを全件取得すると大きなリポジトリでは十数秒かかるため、前回の一覧をキャッシュしてすぐ表示する。
# 裏では自分のopen PRと全件を同時に取得し、取れた順にfzfの一覧を差し替える。
# 自分のPRは数件なのですぐ取れ、キャッシュに無い新しい自分のPRもすぐ選べる。
# 取得はfzfの外で始める。fzfのreload内で始めると、fzfを閉じたときに打ち切られるため。
# キャッシュに書くのは全件の取得だけにして、書き込みが競合しないようにしている。
# 各行の末尾にはタブ区切りで更新日時を持たせ、更新順の並べ替えに使う。fzfには表示しない。
function fzf-git-recent-pull-requests () {
    local remote_url=$(git remote get-url origin 2>/dev/null)
    if [ -z "$remote_url" ]; then
        zle -M "origin remote not found"
        return
    fi
    local cache_dir=~/.cache/gh-pr-list
    local cache="$cache_dir/${remote_url//[\/:]/_}"
    mkdir -p "$cache_dir"
    local dir=$(mktemp -d)
    local sock="$dir/fzf.sock"
    local template='{{range .}}{{printf "%.0f (%s) %s\t%s\n" .number .author.login .title .updatedAt}}{{end}}'

    (
        gh pr list --author @me --json number,title,author,updatedAt --template "$template" > "$dir/mine" \
            && [ ! -e "$dir/all-done" ] \
            && { cat "$dir/mine" "$cache" 2>/dev/null; } | awk '!seen[$1]++' | sort -t $'\t' -k2,2r > "$dir/merged" \
            && curl -s --unix-socket "$sock" http://localhost -d "reload(cat ${(q)dir}/merged)"
    ) >/dev/null 2>&1 &!
    (
        gh pr list --json number,title,author,updatedAt --template "$template" --limit 10000 > "$cache.$$" \
            && sort -t $'\t' -k2,2r -o "$cache.$$" "$cache.$$" \
            && mv "$cache.$$" "$cache" \
            && touch "$dir/all-done" \
            && curl -s --unix-socket "$sock" http://localhost -d "reload(cat ${(q)cache})" \
            || rm -f "$cache.$$"
    ) >/dev/null 2>&1 &!

    local selected_pr_number=$(cat "$cache" 2>/dev/null | \
        fzf --listen="$sock" --no-sort --delimiter='\t' --with-nth=1 | \
        awk '{ print $1 }')
    command rm -rf "$dir"
    if [ -n "$selected_pr_number" ]; then
        BUFFER="gh pr checkout ${selected_pr_number}"
        zle accept-line
    fi
    zle clear-screen
}
zle -N fzf-git-recent-pull-requests
