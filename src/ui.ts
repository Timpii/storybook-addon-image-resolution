// Styled parts shared by the manager UI.
import type { CSSObject, StorybookTheme } from 'storybook/theming';
import { styled } from 'storybook/theming';
import type { RowStatus } from './panel-model.ts';

// The Theme type is not augmented with Storybook's theme under nodenext, so say it here.
// Component props come along for styles that depend on them. The same in all three addons.
export const themed =
  <P extends object = object>(fn: (theme: StorybookTheme, props: P) => CSSObject) =>
  ({ theme, ...props }: P & { theme?: unknown }) =>
    fn(theme as StorybookTheme, props as unknown as P);

/** Text for screen readers only (the same as in the sibling addons). */
const visuallyHidden: CSSObject = {
  border: 0,
  clipPath: 'inset(50%)',
  height: 1,
  margin: -1,
  overflow: 'hidden',
  padding: 0,
  position: 'absolute',
  whiteSpace: 'nowrap',
  width: 1,
};

/**
 * Storybook's `negativeText`, `warningText` and `positiveText` are made for light
 * backgrounds; on the dark theme they fall below 4.5:1 (found in the sibling addons).
 * Its plain colours read well there.
 */
function statusColor(theme: StorybookTheme, status: RowStatus): string {
  const dark = theme['base'] === 'dark';
  switch (status) {
    case 'error':
      return dark ? theme.color.negative : theme.color.negativeText;
    case 'warning':
      return dark ? theme.color.warning : theme.color.warningText;
    case 'pass':
      return dark ? theme.color.positive : theme.color.positiveText;
    default:
      return theme.barTextColor;
  }
}

// --- The results panel ---

/** The results panel. */
export const PanelWrapper = styled.div(
  themed((theme) => ({
    color: theme.color.defaultText,
    fontSize: theme.typography.size.s2,
    padding: 12,
  })),
);

export const Context = styled.p(
  themed((theme) => ({
    color: theme.barTextColor,
    margin: '0 0 12px',
  })),
);

export const Table = styled.table(
  themed((theme) => ({
    '.number': { fontVariantNumeric: 'tabular-nums', textAlign: 'right' },
    borderCollapse: 'collapse',
    th: { fontWeight: theme.typography.weight.bold },
    'th, td': {
      borderBottom: `1px solid ${theme.appBorderColor}`,
      padding: '6px 8px',
      textAlign: 'left',
      verticalAlign: 'top',
    },
    width: '100%',
  })),
);

/** Text for screen readers only, inside visible text. */
/** For screen readers only: a span, or `as="caption"` or `as="div"`. */
export const Hidden = styled.span(visuallyHidden);

/** The row's buttons, with gaps so each keeps its own 24 px target area. */
export const RowActions = styled.div({
  display: 'flex',
  flexWrap: 'wrap',
  gap: 8,
  marginTop: 4,
});

export const FilterBar = styled.div({
  alignItems: 'center',
  display: 'flex',
  flexWrap: 'wrap',
  gap: 6,
  marginBottom: 8,
});

export const Note = styled.p(
  themed((theme) => ({
    alignItems: 'center',
    color: theme.barTextColor,
    display: 'flex',
    flexWrap: 'wrap',
    gap: 8,
    margin: '0 0 8px',
  })),
);

export const DetailList = styled.dl(
  themed((theme) => ({
    dd: { margin: 0, overflowWrap: 'anywhere' },
    display: 'grid',
    dt: { color: theme.barTextColor },
    gap: '4px 16px',
    gridTemplateColumns: 'max-content 1fr',
    margin: 0,
  })),
);

export const Status = styled.span(
  themed<{ readonly status: RowStatus }>((theme, { status }) => ({
    color: statusColor(theme, status),
    fontWeight: status === 'error' || status === 'warning' ? 700 : 400,
    whiteSpace: 'nowrap',
  })),
);

// --- The settings popover ---

/** The settings popover. */
export const Wrapper = styled.div(
  themed((theme) => ({
    // A switch directly in the column keeps its own width.
    '& > button': { alignSelf: 'flex-start' },
    boxSizing: 'border-box',
    color: theme.color.defaultText,
    display: 'flex',
    flexDirection: 'column',
    fontSize: theme.typography.size.s2,
    gap: 10,
    maxWidth: '90vw',
    padding: 12,
    width: 300,
  })),
);

export const Heading = styled.h2(
  themed((theme) => ({
    fontSize: 'inherit',
    fontWeight: theme.typography.weight.bold,
    margin: 0,
  })),
);

export const Muted = styled.p(
  themed((theme) => ({
    color: theme.barTextColor,
    fontSize: theme.typography.size.s1,
    lineHeight: 1.4,
    margin: 0,
  })),
);

export const Fieldset = styled.fieldset({
  alignItems: 'center',
  border: 0,
  display: 'grid',
  gap: 6,
  // Fixed tracks, the same in both fieldsets, so long text wraps instead of widening.
  gridTemplateColumns: '8.5em 6em auto',
  margin: 0,
  minWidth: 0,
  padding: 0,
});

export const Legend = styled.legend(
  themed((theme) => ({
    fontWeight: theme.typography.weight.bold,
    marginBottom: 4,
    padding: 0,
  })),
);

/**
 * The unit after a field. Not Form.Input's `suffix`: its mask lies over the field, so
 * axe cannot judge the field's contrast, and its aria-describedby would hide any
 * aria-description (as in the sibling addons).
 */
export const Unit = styled.span(themed((theme) => ({ color: theme.barTextColor })));

export const ErrorText = styled.p(
  themed((theme) => ({
    color: theme['base'] === 'dark' ? theme.color.negative : theme.color.negativeText,
    fontSize: theme.typography.size.s1,
    gridColumn: '1 / -1',
    lineHeight: 1.4,
    margin: 0,
  })),
);

export const Actions = styled.div({ display: 'flex', flexWrap: 'wrap', gap: 8 });

export const RadioRow = styled.label({
  alignItems: 'center',
  cursor: 'pointer',
  display: 'flex',
  gap: 6,
});

export const Radios = styled.fieldset({
  border: 0,
  display: 'flex',
  flexWrap: 'wrap',
  gap: '4px 14px',
  margin: 0,
  minWidth: 0,
  padding: 0,
});

/** The toolbar button: Storybook's own highlighted look, as in the sibling addons. */
export function toolButtonStyles(theme: StorybookTheme): CSSObject {
  return {
    '&[data-active="true"]': {
      background: theme.background.hoverable,
      color: theme.color.secondary,
    },
  };
}
