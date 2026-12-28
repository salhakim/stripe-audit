# Running stripe-audit in CI

Fail a build on a billing misconfiguration the same way a lint error fails it.
Store a [read-only restricted key](../README.md#restricted-read-only-key) as an
encrypted Actions secret, for example `STRIPE_AUDIT_KEY`.

Most accounts already have findings, so start with a [baseline](baseline.md):
accept today's findings, then fail only on new ones.

## The GitHub Action

The published Action runs the CLI, adds the Markdown report to the job summary,
and on pull requests keeps one comment up to date with the score.

```yaml
# .github/workflows/stripe-audit.yml
on: [pull_request, workflow_dispatch]
permissions:
  contents: read
  pull-requests: write   # without it the PR comment is silently skipped
concurrency:             # one run per ref, so two pushes can't each create a comment
  group: stripe-audit-${{ github.ref }}
  cancel-in-progress: true
jobs:
  audit:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v5
      - uses: salhakim/stripe-audit@v0
        with:
          api-key: ${{ secrets.STRIPE_AUDIT_KEY }}
          fail-on: high
```

A commented copy is in [`examples/github-action.yml`](../examples/github-action.yml).

**Inputs**

| Input | Default | Description |
|---|---|---|
| `api-key` | *(required)* | The restricted, read-only key. Passed to the CLI in the `STRIPE_SECRET_KEY` environment variable, never on the command line. |
| `fail-on` | `high` | Fail when a finding is at or above this severity: `critical`, `high`, `medium`, `low`, or `none` to never fail. |
| `baseline` | *(none)* | A committed baseline file. When set, it replaces the `fail-on` gate: the job fails only on findings that are new against the baseline. |
| `deep` | `false` | Also audit subscriptions, meters, coupons and undelivered webhook events. The key needs the extra permissions. |
| `working-directory` | `.` | Where to run, so a config file and `.stripeauditignore` there are picked up. |
| `version` | `latest` | The stripe-audit version to run. Pin it for reproducible builds. |

**Outputs:** `score` (0–100) and `grade` (A–F), for later steps or a badge.

## Any CI system

The CLI needs only Node 22 or later:

```bash
# Fail on findings at or above high:
STRIPE_SECRET_KEY="$STRIPE_AUDIT_KEY" npx stripe-audit --fail-on high

# Or fail only on findings new against a committed baseline:
STRIPE_SECRET_KEY="$STRIPE_AUDIT_KEY" npx stripe-audit --baseline .stripe-audit-baseline.json
```

Add `--markdown-file report.md` to get the report as Markdown from the same audit (on
GitHub, append that file to `$GITHUB_STEP_SUMMARY`), or `--output json` to process it.
[`examples/ci-recipe.yml`](../examples/ci-recipe.yml) is a complete GitHub
workflow without the Action. Exit codes are in [output.md](output.md#exit-codes).

## Related

- [Baseline](baseline.md): accept today's findings, fail on new ones.
- [Configuration](configuration.md): suppress findings and tune rules.
- [Output and exit codes](output.md).
