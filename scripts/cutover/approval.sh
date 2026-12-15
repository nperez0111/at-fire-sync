#!/usr/bin/env bash
set -euo pipefail

# Reproducible by the independent approver with the original CI artifact.
[[ $GITHUB_REF == refs/heads/main || $GITHUB_REF =~ ^refs/tags/v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$ ]]
for number in "$CI_RUN" "$CI_ATTEMPT" "$GITHUB_RUN_ID" "$GITHUB_RUN_ATTEMPT"; do
  [[ $number =~ ^[1-9][0-9]*$ ]]
done
[[ $INVENTORY =~ ^[a-f0-9]{64}$ && $DIGEST =~ ^sha256:[a-f0-9]{64}$ ]]
jq -se '
  length == 1 and (.[0] |
    .image == ("ghcr.io/" + env.GITHUB_REPOSITORY) and .digest == env.DIGEST and
    .sha == env.GITHUB_SHA and .ref == env.GITHUB_REF and
    .run == env.CI_RUN and .attempt == env.CI_ATTEMPT and
    ([.converter,.sha] | all(test("^[a-f0-9]{40}$"))) and
    (.codec | test("^[a-f0-9]{64}$")) and
    ([.amd64,.arm64] | all(test("^sha256:[a-f0-9]{64}$"))))
' candidate.json >/dev/null

jq -cS '. + {inventory:env.INVENTORY, promotion:env.GITHUB_RUN_ID,
             promotion_attempt:env.GITHUB_RUN_ATTEMPT}' candidate.json |
  sha256sum | cut -d' ' -f1
