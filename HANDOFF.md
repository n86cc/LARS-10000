# HANDOFF — LARS:10000 prod/test + CI/CD

Ingen secrets i denne fil. Tider er dansk tid (UTC+1), medmindre andet står.

## Mål (Jesper, 2026-12-25)

- `main` = produktionsbranch (fast-forward fra `cloudflare` @ `f4794b6`). `cloudflare` omdøbes til `test`.
- Produktion: Worker `lars-10000` på https://lars.n86.cc
- Test: Worker `lars-10000-test` på https://lars-test.n86.cc, egen Durable Object-namespace
- Cloudflare Worker `test` / https://test.n86.cc er til andre eksperimenter og må ikke ændres
- Auto-deploy af test ved push til `test`. Produktion fra `main` efter grønne checks og Jespers godkendelse i GitHub Environment `production`
- Ingen force-push

## Gennemført

### Branches
- `origin/main` var `8599ad0`, `origin/cloudflare` var `f4794b6`. `git rev-list --left-right --count origin/main...origin/cloudflare` = `0  3`.
- Lokal `main` fast-forwardet til `f4794b6` (`git merge --ff-only origin/cloudflare`).
- CI/CD lagt ovenpå:
  - `2d29f01` udkast fra `chore/prod-test-cicd` (`2473be9`, cherry-pick): `wrangler.jsonc` prod + `env.test`, workflow-udkast
  - `64a39a6` testsuite, `"test": "bun test"`, workflows rettet til branch `test` og `main`, deploy-jobs bundet til environments
- Lokal branch `test` = `main`.

### Kode
- `wrangler.jsonc`: default `lars-10000` → `lars.n86.cc`; `env.test` `lars-10000-test` → `lars-test.n86.cc`. Begge har egen `GameRoom` (`v1`), assets og observability.
- `.github/workflows/deploy-test.yml`: `push` til `test`. Job `verify` (ingen environment, ingen secrets): `bun install --frozen-lockfile`, `bun run lint`, `bun run cf:typecheck`, `bun test`, `bun run build`. Job `deploy-test` `needs: verify`, `environment: test`, `bunx wrangler deploy --env test`.
- `.github/workflows/deploy-prod.yml`: `push` til `main`. Samme `verify`. Job `deploy-prod` `needs: verify`, `environment: production`, `bunx wrangler deploy --env=""`.
- `tests/game-rules.test.ts` og `tests/multiplayer-room.test.ts`. `tsconfig.json` ekskluderer `tests` (ellers typechecker frontend-`tsc` worker-koden via test-importen og fejler på Cloudflare-typer). Worker-typecheck kører stadig via `cf:typecheck`.

### Deployments (verificeret 2026-12-25 ca. 03:16)
| Worker | Domæne | Version | DO-namespace |
|---|---|---|---|
| `lars-10000` | lars.n86.cc | `bfb48dbf-5524-4abe-a86e-261a22f61fd7` (uændret) | `lars-10000_GameRoom` `5191f607e36f4a458a3e185766aabdbe` |
| `lars-10000-test` | lars-test.n86.cc | `5378b46c-36fd-41f8-9a98-db5bf8e006a3` (ny, 03:15) | `lars-10000-test_GameRoom` `a61d39b06f1c41aaaa44e6c363add70b` |
| `test` | test.n86.cc | `a86f7d12-7367-4d6f-b6e4-fc072776a224` (uændret, 2026-11-28) | `test_GameRoom` `5b9e79a7245c4490b20be69bf2584cac` |

- `lars-10000-test` deployet manuelt fra denne kode med `npx wrangler deploy --env test`.
- https://lars-test.n86.cc/api/health → `{"ok":true,"runtime":"cloudflare-workers"}`, `/` → HTTP/2 200, certifikat `*.n86.cc` (udløber 6. mar 2027).
- https://lars.n86.cc og https://test.n86.cc → HTTP 200, versioner uændrede.
- Miljøadskillelse: rum `3094` oprettet på lars-test.n86.cc. WebSocket-join dér: `FOUND status=LOBBY`. Samme kode på lars.n86.cc og test.n86.cc: `Rummet 3094 blev ikke fundet.`

### Tests
- `bun test`: 20 pass, 0 fail.
  - Regler: enkelt 1/5, døde terninger, 3 ens, fordobling 4/5/6 ens, fordobling af låst 3-ens, lille/stor/Cameron, 3 par, 2×3 ens kun på første kast, farkle-detektion, åbning 1000, efter åbning 350, farkle → nul-tur, slutrunde til 10.000 og vinder, kast med styret `Math.random`.
  - Multiplayer (`GameRoom` med stubbet `cloudflare:workers`): oprettelse + 409 ved dublet, join i ukendt rum, join, kun vært starter, start kræver 2 spillere, start → PLAYING, kun spilleren i tur kan rulle, rul/vælg/gem og turskifte, forkert spillers handling ignoreres, disconnect/reconnect, ny spiller afvist efter start, chat.
- `bun run lint`, `bun run cf:typecheck`, `bun run build`: ok.
- `wrangler deploy --dry-run` for `--env=""` og `--env test`: ok, ingen advarsler.
- Browsertest af produktion (headless Chrome): lars.n86.cc viser forsiden (titel "LARS:10000 — Farkle Special Edition", portræt, Mod Lars / Samme skærm / Online, Start spil) på desktop 1280×900 og mobil 390×844. På mobil ligger "Start spil" under folden og kræver scroll. Der blev ikke klikket "Start spil" igennem. lars-test.n86.cc viser samme forside på desktop.

### GitHub Environments (oprettet 2026-12-25 03:16)
- Repo `n86cc/LARS-10000` er offentligt (`private: false`), så environment-reviewers og branch-politikker virker.
- `test`: custom branch policy, kun branch `test`. Ingen reviewer.
- `production`: required reviewer `n86cc` (id 55663053), `prevent_self_review: false`, custom branch policy, kun branch `main`.
- Repository secrets: ingen.
- `can_admins_bypass` er `true` (GitHub-standard). En admin kan omgå review-gaten.

### Secret-isolation
- `verify`-jobs har intet `environment:` og ingen `secrets.`-reference, så de får ingen environment-secrets.
- `deploy-test` har kun `environment: test` og kan derfor kun læse secrets i environment `test`, ikke i `production`.
- `deploy-prod` har kun `environment: production`.
- Jesper har oprettet `CLOUDFLARE_ACCOUNT_ID` (samme konto) og `CLOUDFLARE_API_TOKEN` i hvert GitHub Environment. Hvert account-owned token er afgrænset til én Worker via Specified Workers → Editor. Test bruger `lars-10000-test`, production bruger `lars-10000`. Produktions-tokenet gælder 90 dage. Rotér det inden udløb med samme afgrænsning. Ingen brede DNS-, zone- eller kontorettigheder.
- GitHub bekræfter required reviewer `n86cc` for production. Admin-bypass er fortsat muligt.

## Push-status (2026-12-25 ca. 03:18)
- Push fra boxen blev afvist: gh-tokenet har kun scopes gist, read:org, repo og mangler `workflow`, som kræves for at pushe workflow-filer. Intet blev ændret på GitHub af det forsøg.
- Samme commits blev pushet via SSH fra 7780-omarchy (`~/dev/LARS-10000`, kun fetch af bundle til `refs/tmp/*`; arbejdskopien dér blev ikke ændret, lokal `main` står stadig på `8599ad0`).
- `origin/main` = `cd49257` (fast-forward fra `8599ad0`, indeholder `f4794b6`).
- `origin/test` = `cd49257` (ny branch).
- `origin/cloudflare` slettet efter at `main` og `test` var pushet. Ingen force-push.
- Denne HANDOFF-opdatering ligger i en senere commit på `main` og `test`; se git log.

### Første CI-kørsler (commit cd49257)
- test, run 51708226548: `verify` success (20 tests). `deploy-test` failure: `CLOUDFLARE_API_TOKEN` mangler i environment `test`. Forventet indtil secrets er oprettet. Den manuelle deploy af lars-10000-test er stadig live.
- produktion, run 51708226366: `verify` success. `deploy-prod` står som `waiting` på environment `production`, reviewer `n86cc`. Ikke godkendt. Produktion er stadig `bfb48dbf-5524-4abe-a86e-261a22f61fd7`.
- Advarsel i begge: actions/checkout@v4 bruger Node 20, som er deprecated og køres på Node 24. Ikke blokerende.

## Opdatering efter test-run [51708439125](https://github.com/n86cc/LARS-10000/actions/runs/51708439125)
- Udgangspunkt i cloud-kopien er `3da3e0f` på både main og test. Ifølge Jesper er testmiljøets account-ID og separate account-owned token oprettet som environment secrets (Specified Workers → lars-10000-test → Editor). Udvid ikke rettighederne.
- Ved genkørsel var verify grøn og testversion `15b66615-1833-459b-aded-ad721b7e77aa` aktiv, før trigger-trinnet fejlede på `domains/records` med 10084. Domænet er allerede tilknyttet manuelt.
- [Test-run 51713719954](https://github.com/n86cc/LARS-10000/actions/runs/51713719954) på `c7274e7` bestod verify og deploy-test. Version `696e043b-bd74-41fb-b432-5bc5ef1ad7aa` fik 100 % trafik. Testdomænet blev bevaret, forside og /api/health gav HTTP 200. Produktion og Worker `test` var uændrede.
- Produktionsrettelsen bygger på `c7274e7`. Begge miljøer angiver eksplicit `routes: []` og `workers_dev: false`. Domæner vedligeholdes manuelt. Wrangler 4.169.0 springer publishRoutes og publishCustomDomains over ved tomme lister. Test arver dermed heller ingen fremtidige produktionsruter. Se [workers.dev](https://developers.cloudflare.com/workers/wrangler/configuration/#workersdev). Kontrollér igen ved Wrangler-opgradering.

- Lokalt bestod begge typechecks, 20 tests, build og dry-run for begge miljøer. Produktions-tokenet er endnu ikke afprøvet live.

## Rollback
- Produktion til den nuværende version, når der findes en nyere:
  `npx wrangler rollback bfb48dbf-5524-4abe-a86e-261a22f61fd7 --name lars-10000`
- Testmiljø:
  `npx wrangler rollback 5378b46c-36fd-41f8-9a98-db5bf8e006a3 --name lars-10000-test`
- Alternativ: checkout det ønskede commit, `bun run build`, og `npx wrangler deploy --env=""` (prod) eller `npx wrangler deploy --env test`.
- Git: revert på `main`/`test` med en ny commit. Ingen force-push.
- Worker `test` / test.n86.cc indgår ikke i rollback.

## Resterende
1. Efter Jespers ja, push til test og kontrollér det nye workflow, domænet og /api/health.
2. Efter separat ja, merge den verificerede ændring til main. Tjek grønt verify og korrekt commit før Jespers production-review. Godkend ingen gamle kørsler.
3. Efter godkendt produktionsdeploy, verificér aktiv version, lars.n86.cc og /api/health samt uændret testmiljø og Worker `test`.
- Fuld klik-test i browser (start spil, online-rum) er ikke udført; forsiden er verificeret visuelt, og multiplayer er verificeret via WebSocket og unit-tests.
