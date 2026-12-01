# QA dependency security backports

## After the Expo removal

The Expo app and its dependency graph have been retired. The locked production dependency tree
has no `node-forge`, `decode-uri-component`, or `braces`. The remaining
`braces@3.0.3` copy is confined to Vinext's build tooling through
`vite-plugin-dynamic-import`, `fast-glob`, and `micromatch`.

With those production paths gone, the repository removed the `braces` and
`node-forge` source overrides, the vendored `decode-uri-component` patch, and the
scripts that verified those patches. The seven temporary audit exceptions for
Expo's `brace-expansion` and `undici` paths were retired.

The `quality` job still runs `node scripts/ci/audit-production.mjs`, which checks
`npm audit --omit=dev` and blocks high or critical findings without a documented,
unexpired exception. The current exception list is empty.

## October 2026 backport record

The following records the controls used while the Expo app was active.

The QA stack upgraded published vulnerable dependencies first. As of 2026-10-15,
`braces@3.0.3` and `node-forge@1.4.0` had no patched npm releases. Their Expo
transitive paths were included in the production audit.

Two immutable source archives were pinned by root npm overrides and lock integrity:

- `braces`: FSDevelop/braces commit `28d440b5dd449dbf1fe6f3506cf94ecca4d02660`,
  proposed in <https://github.com/micromatch/braces/pull/72> (closed, unmerged).
  Bounds parser and recursive AST processing to 100 levels and rejects cyclic
  parent links. It also includes upstream master fixes since 3.0.3 for unpaired
  quotes and set expansion; compare against the 3.0.3 tag when reviewing.
- `node-forge`: Krysthyan/forge commit `ceba34402e329f0365134f23fe19898756527d65`,
  proposed in <https://github.com/digitalbazaar/forge/pull/1152> (open, unmerged).
  Requires the nested DigestAlgorithm to contain exactly the OID plus optional
  NULL, rejecting unconsumed children. Relative to 1.4.0, only RSA validation,
  its regression, the changelog and prerelease package version change.

These contributor patches were unmerged when adopted. The repository verified
the pinned sources and kept the existing audit exception expiry dates.

`scripts/ci/security-backports.json` recorded source archive integrity and security
file hashes. The production audit verified every locked installed copy, the root
override, integrity and hashes, then executed depth and RSA parsing regressions.
Only the exact advisory source/package pair with this affirmative proof was
accepted as patched. An unknown advisory, missing copy, registry substitution,
changed file or failed probe blocked CI. Raw npm audit still reported braces at
version 3.0.3. The audit output listed verified backports separately from registry
counts.

Before patching, all four braces depth probes and both nested DigestAlgorithm
probes failed against the installed registry packages. They passed against the
pinned sources, which also preserved ordinary brace expansion and valid RSA
signatures with and without AlgorithmIdentifier NULL parameters.
