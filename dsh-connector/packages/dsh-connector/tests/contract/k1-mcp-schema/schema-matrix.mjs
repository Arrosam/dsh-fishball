import assert from 'node:assert/strict'

/** Reuse one compiled schema per contract; each fixture describes a distinct input partition. */
export function assertSchemaMatrix(validate, { accepted, refused }) {
  for (const [expected, fixtures] of [[true, accepted], [false, refused]]) {
    for (const [label, value] of fixtures) assert.equal(validate(value), expected, label + ': ' + JSON.stringify(value))
  }
}
