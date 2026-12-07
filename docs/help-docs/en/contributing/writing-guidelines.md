---
description: "Use interface terminology, clear navigation and steps, useful callouts, and screenshots in Nola help pages."
---

# Writing guide

Use this guide for the desktop app, browser extension, runtimes, and developer pages. Explain exceptions in the pull request.

## Before writing

Search the docs and open pull requests. Expand an existing page if it covers the same task. Use a reviewed page as a starting point and update its title, links, examples, and images. Cover Nola and its components. Link to official sources for general subjects such as training models or choosing a GPU.

## Voice

Address the reader directly. Use plain, factual language. Name the app, menu, or behavior and leave out personal judgments and claims such as “the best” or “recently improved.”

## Audience

For users, explain what they can do, where to click, and how to check the result. For advanced users, add exact paths, units, configuration, or API behavior where needed. Introduce specialized terms on first use.

## Terms

Use names shown in the matching app locale. Keep product names such as Nola Translator and identifiers such as CUDA intact. Define acronyms, use consistent units, and match the labels in any screenshot.

## English style

Use sentence case for headings and one space between sentences. Use locale-appropriate punctuation. Preserve the spelling and punctuation of commands, URLs, account IDs, and file paths. Put literal values and code in code spans. For mixed Chinese and English copy, follow the Chinese source guide’s spacing and punctuation rules.

## Page structure

Use one H1 and nest H2 and H3 in order. Prefer short labels such as **Install**, **Start**, and **Restore**. A tutorial needs a short purpose statement, ordered actions, verification where useful, and relevant troubleshooting. A policy should define covered terms and requirements. API pages should show the API, types, behavior, and an example.

Use Linkcard grids for chapter indexes. Copy the destination title and describe the task the page covers. Put procedural numbered lists inside a div with class **doc-steps**. During review, leave a named screenshot placeholder where the image will go.

## Paragraphs and lists

Use one idea per paragraph, bullets for peers, and numbered lists for ordered steps. Lead each step with a verb and name the relevant control. Break long lists into sections.

## Callouts

| Alert | Use |
| --- | --- |
| NOTE | Context or a limitation readers need |
| TIP | An optional shortcut or helpful method |
| IMPORTANT | Information required to complete the task |
| WARNING | A likely failure or incorrect operation |
| CAUTION | A negative consequence of an action |

Use GitHub-style blockquotes with an alert marker on the first line. Use a VitePress details block for supplementary material readers can skip. Keep essential actions in the procedure.

## Code

Specify a language for fenced blocks, such as powershell, bash, json, or text. Name the shell and working directory when they matter. Keep unrelated output out of commands users need to copy.

## Screenshots

Capture the actual app at the point where an image helps. Use descriptive filenames and alt text, and explain the action in text too. Save images in docs/public/docs-image/{locale}/{category}/{article}/ and reference them via /docs-image/. Keep a copy for each language.

## Links

Link to related pages using relative paths. Use descriptive link text such as **Install the browser extension**. For external facts and downloads, prefer stable official sources and link to the specific page.

## Examples

Use small, realistic examples. Include relevant inputs and expected output. Use placeholders for secrets and personal data.

## Versions

Give an affected version or date when behavior changes across releases. Prefer instructions that will remain valid and label temporary information.

## Maintenance

Fix obvious errors in the sections you touch, keep unrelated formatting out of the diff, and check links and images when moving a page.

## References

For Simplified Chinese typesetting and mixed-script text, see [the Chinese writing guide](../../zh-CN/contributing/writing-guidelines) and its references to GB/T 15834-2011 and CY/T 154-2017.
