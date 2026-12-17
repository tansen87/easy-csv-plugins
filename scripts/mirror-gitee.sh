#!/usr/bin/env bash
# Mirror this repository's code to Gitee: push HEAD to `main` and any tag Gitee
# does not have yet. Release assets are mirrored separately by sync-gitee.mjs.
#
# Environment:
#   GITEE_TOKEN  required — Gitee personal access token (projects scope)
#   GITEE_REPO   default tansen87/easy-csv-plugins
#   GITEE_USER   default oauth2 (Gitee accepts a token as the password)
set -euo pipefail

: "${GITEE_TOKEN:?GITEE_TOKEN is required}"
repo="${GITEE_REPO:-tansen87/easy-csv-plugins}"
user="${GITEE_USER:-oauth2}"
remote="https://${user}:${GITEE_TOKEN}@gitee.com/${repo}.git"

# Keep the token out of logs even if git echoes the remote URL.
mask() { sed -e "s|${GITEE_TOKEN}|***|g"; }

echo "mirror-gitee: pushing HEAD -> gitee ${repo} main"
git push "$remote" HEAD:refs/heads/main 2>&1 | mask

# Tags Gitee already has are left alone: they are immutable release
# identifiers, and re-pushing an identical tag changes nothing. Only missing
# ones are sent, in a single push.
have="$(git ls-remote --tags "$remote" | awk '{print $2}')"
missing=()
while IFS= read -r tag; do
  [ -z "$tag" ] && continue
  grep -qx "refs/tags/$tag" <<<"$have" || missing+=("refs/tags/$tag:refs/tags/$tag")
done < <(git tag)

if [ "${#missing[@]}" -gt 0 ]; then
  echo "mirror-gitee: pushing ${#missing[@]} tag(s): ${missing[*]}"
  git push "$remote" "${missing[@]}" 2>&1 | mask
else
  echo "mirror-gitee: tags already up to date"
fi