#!/bin/sh
# Update the pinned Alumina commit to the latest `master`, or to the given branch, tag, or full
# commit ID.
#
#   scripts/bump-alumina.sh [revision]
#
# This rebases the patches in patches/, drops those that have been merged, and updates versions.env,
# patches/, and ./alumina. If a patch does not apply, nothing is changed.
set -eu
root=$(cd "$(dirname "$0")/.." && pwd)
. "$root/scripts/versions.env"
revision=${1:-master}
dir=$root/alumina

[ -e "$dir/Makefile" ] || "$root/scripts/alumina.sh"
cd "$dir"
if [ -n "$(git status --porcelain)" ]; then
    echo "$dir has uncommitted changes" >&2
    exit 1
fi

# Also fetch the old commit, which git needs as the merge base for rebasing the patches.
git fetch -q "$ALUMINA_REPO" "$ALUMINA_COMMIT"
git fetch -q "$ALUMINA_REPO" "$revision"
commit=$(git rev-parse FETCH_HEAD)

# Make sure that all local commits in ./alumina are exported, because they would be lost otherwise.
work=$(mktemp -d)
trap 'git worktree remove --force "$work/alumina" 2>/dev/null || true; rm -rf "$work"' EXIT
mkdir "$work/current" "$work/new"
git format-patch -q --zero-commit --full-index --no-signature -o "$work/current" "$ALUMINA_COMMIT"
if ! diff -r -x README.md "$work/current" "$root/patches" >/dev/null; then
    echo "$dir and patches/ differ: run scripts/export-patches.sh first" >&2
    exit 1
fi

# Rebase onto each upstream commit in turn. When a patch reaches the commit that it was merged in,
# it becomes empty and is dropped. Rebasing directly onto the latest commit could cause a conflict
# instead if the same lines were changed again later.
commits=$commit
if git merge-base --is-ancestor "$ALUMINA_COMMIT" "$commit"; then
    commits=$(git rev-list --reverse --first-parent "$ALUMINA_COMMIT..$commit")
fi
git worktree add -q --detach "$work/alumina" HEAD
base=$ALUMINA_COMMIT
for next in $commits; do
    if [ "$(git -C "$work/alumina" rev-parse HEAD)" = "$base" ]; then
        # There are no patches left to rebase.
        git -C "$work/alumina" checkout -q --detach "$commit"
        break
    fi
    if ! git -C "$work/alumina" -c user.name=playground -c user.email=playground@localhost \
        rebase -q --empty=drop --onto "$next" "$base" >"$work/log" 2>&1; then
        grep -v '^hint' "$work/log" >&2
        echo >&2
        echo "A patch does not apply to $(git log -1 --format='%h (%s)' "$next")." >&2
        echo "If this commit contains a modified version of the patch, remove the patch and ./alumina, and try again." >&2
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
echo "Next, run: scripts/dev.sh make BUILD=/build all test"
