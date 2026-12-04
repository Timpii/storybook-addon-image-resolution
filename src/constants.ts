export const ADDON_ID = 'storybook-addon-image-resolution';
export const GLOBAL_KEY = 'imageResolution';
export const PARAM_KEY = 'imageResolution';

/** Preview to manager: a {@link ReportMessage}. */
export const REPORT_EVENT = `${ADDON_ID}/report`;
/** Manager to preview: send the latest {@link ReportMessage} again. */
export const REQUEST_REPORT_EVENT = `${ADDON_ID}/request-report`;
/** Manager to preview: a {@link SelectMessage}. */
export const SELECT_EVENT = `${ADDON_ID}/select`;
