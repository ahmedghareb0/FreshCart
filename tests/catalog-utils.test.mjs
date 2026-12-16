import assert from 'node:assert/strict'
import test from 'node:test'
import {
  isCatalogId,
  parsePositiveInteger,
} from '../src/utils/catalog.ts'

test('accepts only positive safe integers for URL pagination values', () => {
  assert.equal(parsePositiveInteger('3', 1), 3)
  assert.equal(parsePositiveInteger('0', 12), 12)
  assert.equal(parsePositiveInteger('-2', 12), 12)
  assert.equal(parsePositiveInteger('1.5', 12), 12)
  assert.equal(parsePositiveInteger('1e2', 12), 12)
  assert.equal(parsePositiveInteger(' 3 ', 12), 12)
  assert.equal(parsePositiveInteger('not-a-number', 12), 12)
  assert.equal(parsePositiveInteger('9007199254740992', 12), 12)
  assert.equal(parsePositiveInteger(null, 12), 12)
})

test('validates product, category, and brand route IDs as Mongo IDs', () => {
  assert.equal(isCatalogId('6428ebc6dc1175abc65ca0b9'), true)
  assert.equal(isCatalogId('6428EBC6DC1175ABC65CA0B9'), true)
  assert.equal(isCatalogId(undefined), false)
  assert.equal(isCatalogId(''), false)
  assert.equal(isCatalogId('not-an-id'), false)
  assert.equal(isCatalogId('6428ebc6dc1175abc65ca0b'), false)
})
