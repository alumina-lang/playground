#!/bin/sh
# Build the playground from another commit of Alumina: the newest one of `master`, or what is given
# (a branch, a tag or a whole commit ID).
#
#   scripts/bump-alumina.sh [revision]
#
# The patches in patches/ are put on top of it, and those that it has already are dropped. Then
# versions.env, patches/ and ./alumina are changed. If a patch does not fit, nothing is.
set -eu
root=$(cd "$(dirname "$0")/.." && pwd)
. "$root/scripts/versions.env"
revision=${1:-master}
dir=$root/alumina

[ -e "$dir/Makefile" ] || "$root/scripts/alumina.sh"
cd "$dir"
if [ -n "$(git status --porcelain)" ]; then
    echo "there are changes in $dir that are not committed" >&2
    exit 1
fi

# (The old commit too: git needs what the patches were made from to see how to apply them.)
git fetch -q "$ALUMINA_REPO" "$ALUMINA_COMMIT"
git fetch -q "$ALUMINA_REPO" "$revision"
commit=$(git rev-parse FETCH_HEAD)

# What is in ./alumina must be in patches/ as well, or it would be lost.
work=$(mktemp -d)
trap 'git worktree remove --force "$work/alumina" 2>/dev/null || true; rm -rf "$work"' EXIT
mkdir "$work/current" "$work/new"
git format-patch -q --zero-commit --full-index --no-signature -o "$work/current" "$ALUMINA_COMMIT"
if ! diff -r -x README.md "$work/current" "$root/patches" >/dev/null; then
    echo "$dir and patches/ are not the same: scripts/export-patches.sh first" >&2
    exit 1
fi

# One commit of Alumina after another, so that a patch meets the commit that it was merged as, and is
# empty then. (After changes to the lines around it, git could not tell any more.)
commits=$commit
if git merge-base --is-ancestor "$ALUMINA_COMMIT" "$commit"; then
    commits=$(git rev-list --reverse --first-parent "$ALUMINA_COMMIT..$commit")
fi
git worktree add -q --detach "$work/alumina" HEAD
base=$ALUMINA_COMMIT
for next in $commits; do
    if [ "$(git -C "$work/alumina" rev-parse HEAD)" = "$base" ]; then
        # (There are no patches, or none any more.)
        git -C "$work/alumina" checkout -q --detach "$commit"
        break
    fi
    if ! git -C "$work/alumina" -c user.name=playground -c user.email=playground@localhost \
        rebase -q --empty=drop --onto "$next" "$base" >"$work/log" 2>&1; then
        grep -v '^hint' "$work/log" >&2
        echo >&2
        echo "A patch does not fit on $(git log -1 --format='%h (%s)' "$next")." >&2
        echo "If that has it in another form, remove the patch and ./alumina, and try again." >&2
        exit 1
    fi
    base=$next
done
git -C "$work/alumina" format-patch -q --zero-commit --full-index --no-signature -o "$work/new" "$commit"
git log --format='%s' "$ALUMINA_COMMIT..HEAD" | while read -r subject; do
    git -C "$work/alumina" log --format='%s' "$commit..HEAD" | grep -qxF "$subject" || echo "merged: $subject"
done
result=$(git -C "$work/alumina" rev-parse HEAD)

git checkout -q -B playground "$result"
rm -f "$root"/patches/*.patch
for patch in "$work"/new/*.patch; do
    [ -e "$patch" ] && cp "$patch" "$root/patches/"
done
sed "s/^ALUMINA_COMMIT=.*/ALUMINA_COMMIT=$commit/" "$root/scripts/versions.env" >"$work/versions.env"
cat "$work/versions.env" >"$root/scripts/versions.env"

echo "Alumina $(echo "$ALUMINA_COMMIT" | head -c 8) -> $(echo "$commit" | head -c 8), with $(ls "$work/new" | wc -l | tr -d ' ') patches"
echo "Now try it: scripts/dev.sh make BUILD=/build all test, and docker compose up --build"
