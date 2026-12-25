import * as React from "react/jsx-dev-runtime";

import { brandedProps } from "./jsx";

/** The same as `jsx-runtime.ts`, for `next dev` and the tests. */
export { Fragment } from "react/jsx-dev-runtime";
export type { JSX } from "react/jsx-dev-runtime";

export const jsxDEV: typeof React.jsxDEV = (type, props, key, isStatic, source, self) => React.jsxDEV(type, brandedProps(props), key, isStatic, source, self);
