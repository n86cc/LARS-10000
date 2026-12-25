# HANDOFF — LARS:10000 prod/test + CI/CD

Opdateret løbende. Ingen secrets i denne fil.

## Status (checkpoint 1, 2026-12-25 ~03:15 dansk tid)

Undersøgt, intet ændret endnu.

- Repo: `/workspace/projects/LARS-10000` (remote `origin` = github.com/n86cc/LARS-10000)
- `origin/main` = `8599ad0`, `origin/cloudflare` = `f4794b6` (produktionens kode)
- `git rev-list --left-right --count origin/main...origin/cloudflare` = `0  3` (cloudflare 3 foran, 0 bagud) — fast-forward mulig
- Lokalt udkast: branch `chore/prod-test-cicd`, commit `2473be9` (oven på `f4794b6`): `wrangler.jsonc` med prod `lars-10000`/`lars.n86.cc` + `env.test` `lars-10000-test`/`lars-test.n86.cc`, samt `.github/workflows/deploy-{test,prod}.yml` (udkast med gamle branchnavne `lars-test`/`cloudflare`)
- Lokale branches: `main` (2f42cc6, bagud), `cloudflare` (5eb835d, divergeret lokalt — bruges ikke), `dice-edges` (= f4794b6)
- Produktion: Worker `lars-10000` version `bfb48dbf-5524-4abe-a86e-261a22f61fd7` på `lars.n86.cc`
- `test.n86.cc` / Worker `test` (`a86f7d12…`) må ikke røres
- `CLOUDFLARE_API_TOKEN` er sat i box-miljøet. `gh` er logget ind som n86cc. bun 1.4.4, google-chrome findes.

## Plan

1. Testsuite `tests/` via `bun test` (regler + multiplayer/GameRoom)
2. Workflows: test-branch `test`, prod-branch `main`, deploy-jobs bundet til GitHub Environments
3. Fast-forward `main` til `f4794b6`, læg CI/CD ovenpå, opret `test`
4. Deploy `lars-10000-test`, verificér
5. Push `main` + `test`, slet `origin/cloudflare` (ingen force-push)
6. GitHub Environments `test` og `production`
7. Browsertest af produktion
