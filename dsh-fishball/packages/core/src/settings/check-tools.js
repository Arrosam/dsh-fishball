/**
 * The owner's list of connected tools for watch checks (settings `checkTools`): how core reads it, and the owner-only route that tells
 * the settings page which connected tools there are now, so that names are picked and never typed.
 */
import { HTTP, jsonResponse, RouteRegistrationHelper } from '../http/routes.js'
import { CHECK_SESSION } from '../manager/check-constants.js'

const connected = (name) => typeof name === 'string' && name.startsWith(CHECK_SESSION.connectedPrefix)
/** The names in the stored value; anything else in it gives a check nothing. */
export const checkToolsOf = (value) => (Array.isArray(value) ? value.filter(connected) : [])

/** @returns {() => Promise<void>} withdraws the route */
export const registerCheckToolRoutes = (ctx) => new RouteRegistrationHelper(ctx.connection.fetch).install([{
  path: CHECK_SESSION.route, methods: [HTTP.get],
  fetch: async () => jsonResponse(HTTP.ok, { tools: ctx.tools.getAll().map(({ name }) => name).filter(connected).sort() }),
}])
