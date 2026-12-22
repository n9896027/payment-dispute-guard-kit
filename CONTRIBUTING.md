# Contributing

Keep changes small and reproducible with the Node.js standard library. Use invented test data and English documentation. Include a failing example and an independently calculated expected result for a behavior change. Describe which deliveries changed and why. Do not include real provider data.

1. Review [the fixture contract](scenarios/README.md). Keep the five families balanced. Changes to the catalog size require explicit inventory, dashboard and test updates.
2. Edit the files in `dashboard/` to change the page. Rebuild with `node scripts/build.mjs`. The build verifies every fixture before writing.
3. Run the checks below from the repository root. Confirm positive pass counts and no skips. Run the optional browser check when the page changes.
4. Update affected evidence and refresh the checksum list last. Explain differences in measured timings separately from logic changes.

```sh
node bin/dispute-guard.mjs verify --json > evidence/verify.json
node bin/dispute-guard.mjs replay 01-open --json > evidence/replay.json
node bin/dispute-guard.mjs bench --rounds 1000 --json > evidence/bench.json
node scripts/negative.mjs > evidence/negative.json
node --test --test-reporter=spec tests/*.test.mjs > evidence/tests.txt
node scripts/build.mjs --check
```

## Browser evidence

The optional harness requires an existing Playwright installation with its matching Chromium. If installed outside the project, set `NODE_PATH` to the directory containing Playwright. Run `node scripts/browser.mjs` from the root. No download occurs. The harness reserves one session under `.tmp/`, checks a loopback load, then tests the actual file with networking offline at 375 × 812 and 1440 × 900. It checks controls, filters, order, every receipt, net value, console errors and screenshot pixels. It closes its own browser and listener on exit. The small viewport emulates layout only.

## Integrity

Stage the intended public files first. Exclude local reports and scratch directories. Regenerate the list from tracked paths and verify it before committing.

```sh
git ls-files -z -- ':!SHA256SUMS' | xargs -0 shasum -a 256 > SHA256SUMS
shasum -a 256 -c SHA256SUMS
git diff --cached --check
```

For help, describe the platform and Node.js version with the smallest synthetic reproduction. Follow [SECURITY.md](SECURITY.md) for sensitive reports.
