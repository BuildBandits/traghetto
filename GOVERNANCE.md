# Governance

Traghetto is an open-source project maintained by its original author. This document describes
who decides what, how decisions are made, and how the project is released.

## Maintainers

Traghetto currently has a single maintainer, listed in [MAINTAINERS.md](MAINTAINERS.md).

A maintainer's responsibilities:

- Review and merge pull requests.
- Triage issues.
- Cut releases and tag them.
- Steward the project's direction and roadmap.
- Enforce the [Code of Conduct](CODE_OF_CONDUCT.md).

## Decision process

The maintainer takes decisions in the open: in the relevant issue or pull request. Significant
architectural choices are recorded as an ADR in [`docs/adr/`](docs/adr/), with the context, the
decision and the consequences, so that the reasons stay readable later.

If more maintainers join, this section will define which changes need more than one approval.

## Proposing changes

1. **Small change or bug fix**: open a pull request directly. Reference the issue if one exists.
2. **Larger feature**: open an issue first. Outline the problem, the proposal and the
   alternatives considered. Once the maintainer agrees on the direction, send the pull request.
3. **Changes to how sync works** (what gets copied, updated or deleted): open an issue first, and
   expect an ADR. A sync change can touch people's real calendars.

Contribution mechanics (DCO, branching, checks) are in [CONTRIBUTING.md](CONTRIBUTING.md).

## Releases

- Versioning follows [Semantic Versioning](https://semver.org/). Before 1.0, a minor version may
  contain breaking changes; they are called out in the changelog.
- Releases are cut from `main` and tagged `vX.Y.Z`. A published release also publishes the
  container images (`X.Y.Z`, `X.Y`, `latest`).
- Each release has an entry in [CHANGELOG.md](CHANGELOG.md) (Keep a Changelog format).
- There is no fixed release cadence. Releases are cut when meaningful work has accumulated and
  `main` is stable.

## Commercial use

Traghetto is licensed under the GNU Affero General Public License v3.0 (see [LICENSE](LICENSE)).

- Anyone may self-host Traghetto, including inside a company, without contacting the maintainer.
- If you modify Traghetto and let others use it over a network, the AGPL requires you to offer
  them the source of your modified version.
- The maintainer may offer paid support, installation or hosting to third parties. These are not a
  condition for using the project.
- Use of the **Traghetto™** name and brand is governed separately by [TRADEMARK.md](TRADEMARK.md).
  The license does not grant trademark rights.

## Adding or removing maintainers

A new maintainer is added by agreement of the existing maintainers, typically after a sustained
track record of substantial contributions. The change is recorded by updating
[MAINTAINERS.md](MAINTAINERS.md) in a pull request.

A maintainer may step down at any time. Inactive maintainers (no review or commit activity for 12
months) may be moved to emeritus status by the remaining active maintainers.

## Changes to this document

Changes to `GOVERNANCE.md`, the licensing model or the trademark policy go through a pull request
with a clear description of the motivation.
