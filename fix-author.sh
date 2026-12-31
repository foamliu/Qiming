#!/usr/bin/env bash
# Rewrite the commits after 08a3ec3 whose author email is the work address:
# GitHub attributes that address to the company account (XiaoduoAILab), not foamliu.
set -e
cd "$(dirname "$0")"

FILTER_BRANCH_SQUELCH_WARNING=1 git filter-branch -f --env-filter '
if [ "$GIT_AUTHOR_EMAIL" = "liuyangfoam@xiaoduotech.com" ]; then
  GIT_AUTHOR_EMAIL=foamliu@yeah.net
fi
if [ "$GIT_COMMITTER_EMAIL" = "liuyangfoam@xiaoduotech.com" ]; then
  GIT_COMMITTER_EMAIL=foamliu@yeah.net
fi
' -- 08a3ec3..HEAD
