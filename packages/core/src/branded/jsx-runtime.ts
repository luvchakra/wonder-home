import * as React from "react/jsx-runtime";

import { brandedProps } from "./jsx";

/**
 * The app's JSX runtime (`jsxImportSource` in tsconfig): React's own, with
 * the product's name in an element's words replaced by the one saved in
 * Platform admin → Branding. Why here: `brand/identity.ts`.
 */
export { Fragment } from "react/jsx-runtime";
export type { JSX } from "react/jsx-runtime";

export const jsx: typeof React.jsx = (type, props, key) => React.jsx(type, brandedProps(props), key);
export const jsxs: typeof React.jsxs = (type, props, key) => React.jsxs(type, brandedProps(props), key);
