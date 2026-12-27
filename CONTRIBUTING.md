# Contributing to Headways

Thank you for helping improve Headways. This guide covers the normal contribution path. Detailed architecture and local setup notes are in [the contributor docs](apps/docs/content/docs/contributing/development.mdx).

## Before you start

- Search existing issues and pull requests before opening a new one.
- For security problems, follow [SECURITY.md](SECURITY.md) instead of opening a public issue.
- Read [AGENTS.md](AGENTS.md) and [CONVENTIONS.md](CONVENTIONS.md) for repository conventions.
- By participating, you agree to follow [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).

## Development flow

1. Fork the repository or create a branch in the project repository.
2. Make the smallest focused change that solves the issue.
3. Add or update tests for the behavior you change.
4. Run the relevant checks from the root:

   ```bash
   pnpm test
   pnpm type-check
   pnpm lint
   ```

5. Keep commits atomic and descriptive.
6. Open a pull request with the problem, the change, and the checks you ran.

Do not commit directly to `main`. Maintainers review and merge pull requests; authors do not merge their own pull requests.

## What a pull request should include

- A clear description of the user-visible or operator-visible change.
- The compatibility and migration impact.
- The validation commands you ran.
- Any remaining transition debt or follow-up work.

Changes that add an extension, adapter, or organization-owned table must follow the
published extension and database boundaries. Do not add private implementation
imports, private endpoints, or secret values to the core tree.

## License

By contributing, you agree that your contributions are licensed under the
repository's [LICENSE](LICENSE). Do not submit code you cannot license this way.
