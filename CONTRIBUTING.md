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

## Dependency pins

### Playwright stays at 1.65.1

`playwright` is pinned to 1.65.1, with `playwright-core: 1.65.1` in `overrides`,
and Dependabot ignores 1.66.0 and later. Do not lift this without reading the
failure below.

Playwright 1.66.1 ships a WebKit that copies every `<option>` of a `<select>`
into a `<selectedcontent>` element in the page DOM, ahead of the real options in
tree order. Storybook's `Select` renders an empty `<selectedcontent>`, so a
select in a built Storybook page ends up with a copy of each option in it. The
copies are ordinary `option` elements: they are not in `select.options`, they
carry the same `value`, and only the selected one is displayed.

`selectOptions` in `userEvent`, re-exported by `storybook/test`, builds its
candidate list with `select.querySelectorAll('option, [role="option"]')` and
takes the first match, so it finds a copy. Writing `.selected = true` to an
option that is not in the option list changes nothing, but `selectOptions`
dispatches `input` and `change` anyway, so listeners run against the old value.
That is what breaks `toHaveDisplayValue()` and any play function that selects an
option by label or value.

Storybook leaves out the `button` child of a select when it detects a test
runner, so the copies appear in a built Storybook page and not in the vitest
story tests. That is why a bump looks harmless until an e2e run fails. Nothing
in this addon renders a select today, so its suites pass at 1.66.1: the pin is
here to keep the WebKit build the same across the three addons and to stop the
first select in a story from failing on WebKit only.

WebKit build 2388, shipped in Playwright 1.65.1, does not copy. Build 2405,
shipped in 1.66.0, does not copy either; build 2413, shipped in 1.66.1, does.
WebKit made the copying stable on 2026-12-10, behind a flag named
`HTMLEnhancedSelectAlwaysCloneOptionsIntoSelectedContent`, while the spec change
for `<selectedcontent>`,
[whatwg/html#13410](https://github.com/whatwg/html/pull/13410), is still open.

To check whether the pin can go, run this in a real browser, not jsdom: a select
with a `<button><selectedcontent></selectedcontent></button>` child and two
options, then `await userEvent.setup().selectOptions(select, 'b')` and expect
`select.value` to be `'b'`. It fails in WebKit build 2413 and passes in 2405,
2388, current Chromium and current Firefox. Lifting the pin also means removing
`playwright-core` from `overrides` and the ignore in `.github/dependabot.yml`.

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
