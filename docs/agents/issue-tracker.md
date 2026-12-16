# Issue tracker: GitHub

Issues for this repo live as GitHub issues on `ariesfish/sanguo`. Use the `gh` CLI for all operations.

## Conventions

- **Create an issue**: `gh issue create --title "..." --body "..."`. Use a heredoc for multi-line bodies.
- **Read an issue**: `gh issue view <number> --comments`, filtering comments by `jq` and also fetching labels.
- **List issues**: `gh issue list --state open --json number,title,body,labels,comments --jq '[.[] | {number, title, body, labels: [.labels[].name], comments: [.comments[].body]}]'` with appropriate `--label` and `--state` filters.
- **Comment on an issue**: `gh issue comment <number> --body "..."`
- **Apply / remove labels**: `gh issue edit <number> --add-label "..."` / `--remove-label "..."`
- **Close**: `gh issue close <number> --comment "..."`

Infer the repo from `git remote -v` (`https://github.com/ariesfish/sanguo.git`) — `gh` does this automatically when run inside a clone.

## Local process memory (`.dev/`)

Feature specs, content draft CSVs, and local slice index tables live under `.dev/feature-<slug>/` and are tracked in git (with `.dev/worktrees/` and `*.sqlite` ignored in `.gitignore`).

## When a skill says "publish to the issue tracker"

Create a GitHub issue on `ariesfish/sanguo`.

## When a skill says "fetch the relevant ticket"

Run `gh issue view <number> --comments`.
