/**
 * Additions core makes to a tool's declared parameter schema. One copy, shared by the bridge's start
 * arguments and guard argument (bridge/index.js) and the task role's own task id (task-tools.js).
 */

/** `schema` with `properties` added; a listed property of the same name is replaced by core's own. */
export const withProperties = (schema, properties) => ({ ...schema, properties: { ...schema?.properties, ...properties } })

/** `schema` with `properties` added (as `withProperties`) and `required` joined to its listed `required` names. */
export function withRequired(schema, properties, required) {
  const listed = Array.isArray(schema?.required) ? schema.required : []
  return { ...withProperties(schema, properties), required: [...new Set([...listed, ...required])] }
}

/** `schema` without the property `name`, at its top level and in the objects its own properties hold. */
export function withoutProperty(schema, name) {
  if (name === undefined || schema?.properties === undefined) return schema
  const { [name]: _dropped, ...kept } = schema.properties
  return {
    ...schema, properties: Object.fromEntries(Object.entries(kept).map(([key, value]) => [key, withoutProperty(value, name)])),
    ...(Array.isArray(schema.required) ? { required: schema.required.filter((key) => key !== name) } : {}),
  }
}
