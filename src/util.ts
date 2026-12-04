// Small helpers shared by the settings, the messages, the panel and the popover.

/** A plain object (not null, not an array), as parameters and messages should be. */
export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** A number rounded to one decimal, without trailing zeros: `111.1`, `90`. */
export const oneDecimal = (value: number): string => `${Math.round(value * 10) / 10}`;

/** `1 error`, `2 errors`; `many` for irregular plurals. */
export const plural = (count: number, one: string, many = `${one}s`): string =>
  `${count} ${count === 1 ? one : many}`;
