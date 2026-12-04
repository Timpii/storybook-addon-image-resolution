import React from 'react';

/** A picture and a full-height up/down arrow. Follows the theme through currentColor. */
export const ImageResolutionIcon = () => (
  <svg
    aria-hidden="true"
    fill="none"
    focusable="false"
    height="14"
    stroke="currentColor"
    strokeLinecap="round"
    strokeLinejoin="round"
    strokeWidth="1"
    viewBox="0 0 14 14"
    width="14"
    xmlns="http://www.w3.org/2000/svg"
  >
    <rect height="10.5" rx="1" width="8" x="0.5" y="2.5" />
    <path d="M0.5 11L3.25 8.25L5.5 10.5L6.75 9.25L8.5 11" />
    <circle cx="5.75" cy="5.5" r="1" />
    <path d="M11.5 1V13M10 2.5L11.5 1L13 2.5M10 11.5L11.5 13L13 11.5" />
  </svg>
);
