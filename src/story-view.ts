// When a toolbar tool shows: in story view, but not on an addon's tab. Storybook 10
// passes the open tab to `match` as `tabId`, and its own zoom tool hides there.
// Storybook 11 dropped `tabId` from `match` and from its types, so it is read without
// relying on either version's types.

export function inStoryView(options: Readonly<{ viewMode?: string }>): boolean {
  return options.viewMode === 'story' && !('tabId' in options && options.tabId);
}
