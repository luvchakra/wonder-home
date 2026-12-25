import { runtimeEnv, type Env } from "../platform/settings/runtime-env";
import type { ConnectorType } from "./registry";

/**
 * Whether signing in to a school's website is offered at all (HOME-18).
 *
 * Off unless staff turn it on in Platform admin → Integrations → School
 * portals: it has only ever read practice sites, never a real school. Off
 * hides it and starts nothing new; what a household saved is left as it is, so
 * turning it on brings everything back.
 */
export function schoolPortalOffered(env: Env = runtimeEnv()): boolean {
  return env.WONDERHOME_SCHOOL_PORTAL?.trim() === "on";
}

/** Whether households may see and use a connector type: the website reader follows the school portal's switch. */
export function connectorOffered(type: ConnectorType, env: Env = runtimeEnv()): boolean {
  return !type.capabilities.includes("portal-fetch") || schoolPortalOffered(env);
}
