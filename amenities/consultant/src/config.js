import Schema from '@deepseek-ai/schemastery'
import { MODEL_SETTING } from './constants.js'

/**
 * One volatile field, as Watchdog's `model`: DSH's settings service serves and writes only volatile
 * fields. Sub-fields are optional so an absent `model` parses; completeness is checked by modelOf.
 * `loose` (as core's own settings) reads any stored value the schema refuses as unset instead of
 * failing the row's Config parse, which would stop the row from loading. That covers the previous
 * design's `model: "provider/model"` string (a route from the main DSH's catalog, not this one):
 * the owner picks the model again. The retired target and limit fields are ignored by the object.
 */
export const Config = Schema.object({
  [MODEL_SETTING.field]: Schema.object(Object.fromEntries(MODEL_SETTING.keys.map((key) => [key, Schema.string()])))
    .default({}).loose().description(MODEL_SETTING.description).volatile(),
})

/** Volatile DSH settings are live references; read the current value at each ask. */
export const readModel = (config) => {
  const value = config?.[MODEL_SETTING.field]
  return typeof value?.get === 'function' ? value.get() : value
}
