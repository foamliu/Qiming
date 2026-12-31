#!/usr/bin/env bash
# Rewrite the 5 commits after 08a3ec3: their author/committer email was the work
# address, which GitHub attributes to the company account (XiaoduoAILab).
set -e
cd "$(dirname "$0")"

git filter-branch -f --env-filter '
if [ "$GIT_AUTHOR_EMAIL" = "liuyangfoam@xiaoduotech.com" ]; then
  GIT_AUTHOR_EMAIL=foamliu@yeah.net
fi
if [ "$GIT_COMMITTER_EMAIL" = "liuyangfoam@xiaoduotech.com" ]; then
  GIT_COMMITTER_EMAIL=foamliu@yeah.net
fi
' -- 08a3ec3..HEAD
