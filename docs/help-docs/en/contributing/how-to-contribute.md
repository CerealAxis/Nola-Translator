---
description: "Choose a task, fork the repository, preview locally, and verify your changes before opening a pull request."
---

# Contributing

Read the [writing guide](./writing-guidelines) for docs. For code, follow the repository’s AGENTS.md and design guidelines.

## Choose a task

| Change | Include |
| --- | --- |
| Documentation fix | Affected section, verified behavior, and source |
| Tutorial or screenshot | Reader task, steps, and image source |
| Bug fix | Minimal reproduction, error, and expected behavior |
| Model support | Official model card, license, format, capabilities, and engine compatibility |
| Feature or architecture | Use case, behavior changes, and verification plan |

Search existing issues and pull requests. Fix typos and broken links directly. For new entry points, structural, protocol, or record changes, discuss the scope in [Issues](https://github.com/CerealAxis/Nola-Translator/issues). Keep each branch focused.

## Set up

Docs require Git, Node.js 24, npm 11, and a Markdown editor. Check your tools in PowerShell.

```powershell
git --version
node --version
npm --version
```

For GitHub SSH access, see [GitHub’s SSH key guide](https://docs.github.com/en/authentication/connecting-to-github-with-ssh/adding-a-new-ssh-key-to-your-github-account). Verify the connection.

```powershell
ssh -T git@github.com
```

## Fork

Fork the [repository](https://github.com/CerealAxis/Nola-Translator) on GitHub, then clone your fork.

```powershell
git clone https://github.com/YOUR_USERNAME/Nola-Translator.git
cd Nola-Translator
git remote add upstream https://github.com/CerealAxis/Nola-Translator.git
git remote -v
```

Verify that origin is your fork and upstream is the project.

## Preview

Run these commands from the repository root. Open the preview URL printed in the terminal. The page usually reloads after a docs edit. For Electron or work that needs Python, models, or a GPU, see [Development setup](../developers/development-setup).

```powershell
npm ci
npm --prefix docs ci
npm run docs:dev
```

## Edit

Place help pages under `docs/help-docs/` in the appropriate locale. The design system lives under `docs/design-system/`.

| Topic | Folder |
| --- | --- |
| Getting started | `getting-started/` |
| Feature guides | `features/` |
| Troubleshooting and feedback | `troubleshooting/` |
| Contributing and writing | `contributing/` |
| Developer guides | `developers/` |
| Terms and privacy | `legal/` |

Use descriptive lowercase filenames with hyphens, one H1 per page, and steps in the order users perform them. Save screenshots under docs/public/docs-image/{locale}/{category}/{article}/ and link via /docs-image/. Check index links, sidebar groups, and anchors after moving or adding a page.

## Verify and commit

```powershell
git diff --check
git diff --stat
git diff
git status --porcelain -uall
```

Stage only task files. Keep credentials, logs, models, caches, build output, and IDE settings out. Use an English imperative commit description with a lowercase opening and no period. Common types include feat, fix, docs, style, refactor, perf, test, build, ci, and chore. Mark breaking changes with ! and explain the impact.

```text
docs(en): document audio setup and verification
```

## Pull request

```powershell
git push -u origin codex/docs-audio-setup
```

Open the pull request from your fork. Have your commits [GPG-signed](../developers/gpg-signing).

## Review

Update the same branch after addressing feedback. Check the worktree before merging or rebasing upstream. Coordinate before force-pushing a shared branch and resolve conflicts case by case. Update the PR title, description, and screenshots when the scope changes.

## Help

Ask in [Issues](https://github.com/CerealAxis/Nola-Translator/issues) or on the pull request.
