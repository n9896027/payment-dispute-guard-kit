# Safety and reporting

This source preview models synthetic charge histories. It has no production support or hosted service. Keep customer records, merchant identifiers, secrets and live payloads out of inputs, screenshots, issues and logs. Use an invented minimal fixture for reports. Share sensitive findings privately with the distributor of your copy. No public reporting service has been established for this preview.

## Boundaries

- The CLI reads regular JSON files up to 1 MiB and accepts at most 1,000 events per stream. Only pass files you control. Parsing uses standard JSON semantics, including last-value handling for repeated object keys. The simulator cannot authenticate a sender or validate a signed payload.
- The engine stops on changed identities, structural errors and impossible charge associations. A refused business command has a visible receipt. Treat aborted replays as inconclusive. Never use a simulator exit code to issue money.
- The generated dashboard includes every built-in event. Its script reads embedded text, uses DOM text nodes and requires no network access. Rebuild only from reviewed synthetic inputs. Anyone changing the code, fixture and oracle together can change the result. The checksum list checks file integrity relative to a trusted copy. It provides no publisher authentication.
- The optional browser check starts an ephemeral loopback listener, then loads the file offline. Tests create temporary disposable copies under the repository. Neither is needed to use the dashboard.

## Outside the lab

A real integration would need its own authenticated ingress, provider-specific event mapping, authoritative reconciliation, persistent deduplication, atomic balance enforcement and handling of concurrent external outcomes. This kit exercises none of those production paths. No live settlement or account action is possible. If a regression is suspected, retain the failing synthetic stream, revert to a reviewed source snapshot and repeat verification before relying on the example.
