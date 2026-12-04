# Contributing

This addon has one maintainer. To keep it manageable:

- **Bugs:** use the bug report form, with a reproduction you ran yourself.
- **Ideas:** use the idea form. The maintainer decides what goes in.
- **Pull requests** are by invitation only (collaborators), so ask in an issue
  first.
- **AI tools:** using them is fine, but you answer for what you post. Issues or
  reports written by an AI tool and not checked by the person who posts them are
  closed without a reply, as are ones that don't fill in the form.
- **Security problems:** only through private vulnerability reporting, see
  [SECURITY.md](SECURITY.md).

## Development

See _Development_ in the [README](README.md): `npm run check` runs everything CI
runs.

## Releases

1. Bump `version` in `package.json` and add its section to `CHANGELOG.md`, in
   one commit on `main`.
2. Tag it signed: `git tag -s v<version> -m v<version>`, and push the tag.
3. The release workflow checks the tag, runs CI, waits for approval in the `npm`
   environment, stages the version on npm with provenance, and creates a draft
   GitHub release from the changelog section.
4. Approve the staged version on npm with two-factor authentication:
   `npm stage list`, then `npm stage approve <stage-id>` (or the **Staged
   Packages** tab in the npm account settings). Only then is it public. Then
   publish the draft release on GitHub.
