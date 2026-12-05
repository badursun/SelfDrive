# Bundled skills

These skills are third-party work, bundled unchanged except where the SelfDrive user edits them in the UI.

Exception: `project-planning/` and `admin-ui/` are SelfDrive's own (Apache-2.0, like the rest of this repository).
Each skill folder keeps its own license file. Sources (pinned to the commit they were copied from):

| Skills | Source | Commit | License |
|---|---|---|---|
| security-best-practices, security-threat-model | https://github.com/openai/skills (`skills/.curated/`) | 49f948faa9258a0c61caceaf225e179651397431 | Apache-2.0 (LICENSE.txt in each folder) |
| nodejs-backend-patterns, go-concurrency-patterns | https://github.com/wshobson/agents (`plugins/*/skills/`) | e66c24f24d475dff3d34cc3042038b4003ced44e | MIT |
| differential-review, variant-analysis, supply-chain-risk-auditor, sharp-edges, semgrep, codeql, sarif-parsing, property-based-testing | https://github.com/trailofbits/skills (`plugins/*/skills/`) © Trail of Bits | 149d7b21f4067765b82e67029730b42d228ef4b4 | CC BY-SA 4.0 — changes to these files must stay under CC BY-SA 4.0 with attribution |
| verification-before-completion, test-driven-development, systematic-debugging | https://github.com/obra/superpowers (`skills/`) © Jesse Vincent | 22f0b463e7a5e579904dd6211a520321035526f7 | MIT |

`catalog.json` is SelfDrive's own index: Turkish summaries and the per-role usage rules SelfDrive puts in agents' prompts.
