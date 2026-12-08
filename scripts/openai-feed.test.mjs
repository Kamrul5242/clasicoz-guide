import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { gunzipSync } from 'node:zlib';
import { buildOpenAIProductFeed, openAIProductRows } from './openai-feed.mjs';

const { products } = JSON.parse(readFileSync(new URL('../data/products.json', import.meta.url)));
const live = products.filter(p => p.active === true && !p.stealthy);

test('gzip snapshot represents every public design and style', () => {
  const { rows, compressed } = buildOpenAIProductFeed(products);
  assert.deepEqual(gunzipSync(compressed).toString('utf8').trimEnd().split('\n').map(JSON.parse), rows);
  assert.equal(new Set(rows.map(row => row.item_id)).size, rows.length);
  assert.equal(new Set(rows.map(row => new URL(row.url).pathname)).size, live.length);
  assert.equal(new Set(rows.map(row => row.group_id)).size, live.flatMap(p => p.products).length);
  assert.equal(rows.length, live.flatMap(p => p.products)
    .flatMap(t => t.sizePrices.filter(([, surcharge]) => surcharge === 0)).length);
  for (const row of rows) {
    assert.deepEqual(row.target_countries, ['US']);
    assert.equal(row.store_country, 'US');
    assert.equal(row.availability, 'unknown');
    assert.match(row.price, /^\d+\.\d{2} USD$/);
    assert.equal(row.is_eligible_search, true);
    assert.equal(row.is_ads_eligible, false);
    assert.equal(row.is_eligible_checkout, false);
  }
});

test('bad public inputs fail closed rather than publish a misleading partial snapshot', () => {
  assert.throws(() => openAIProductRows([]), /empty/);
  assert.throws(() => openAIProductRows([{ ...live[0], products: [] }]), /No product styles/);
  assert.throws(() => openAIProductRows([{ ...live[0], products: [{
    ...live[0].products[0],
    sizePrices: [['2XL', 350]],
  }] }]), /No documented base-price options/);
  assert.deepEqual(openAIProductRows([live[0], { ...live[1], stealthy: true },
    { ...live[2], active: false }]), openAIProductRows([live[0]]));
});
