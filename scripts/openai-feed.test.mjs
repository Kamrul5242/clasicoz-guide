import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { gunzipSync } from 'node:zlib';
import { buildOpenAIProductFeed, openAIProductRows } from './openai-feed.mjs';

const { products } = JSON.parse(readFileSync(new URL('../data/products.json', import.meta.url)));
const live = products.filter(p => p.active === true && !p.stealthy);
const excludedSlugs = ['dark-moon', 'vintage-christmas-stamp-tee', 'love-of-a-nurse'];
const feedEligible = live.filter(p => !excludedSlugs.includes(p.path));

test('gzip snapshot represents every feed-eligible public design and style', () => {
  const { rows, compressed } = buildOpenAIProductFeed(products);
  assert.deepEqual(gunzipSync(compressed).toString('utf8').trimEnd().split('\n').map(JSON.parse), rows);
  assert.equal(new Set(rows.map(row => row.item_id)).size, rows.length);
  assert.equal(new Set(rows.map(row => new URL(row.url).pathname)).size, feedEligible.length);
  assert.equal(new Set(rows.map(row => row.group_id)).size, feedEligible.flatMap(p => p.products).length);
  assert.equal(rows.length, feedEligible.flatMap(p => p.products)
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

test('omits every variant of the three exact storefront campaigns only', () => {
  const rows = openAIProductRows(products);
  const paths = new Set(rows.map(row => new URL(row.url).pathname.slice(1)));
  for (const slug of excludedSlugs) {
    assert.equal(paths.has(slug), false, `found excluded campaign: ${slug}`);
  }

  const template = feedEligible[0];
  const blocked = excludedSlugs.map((slug, i) => ({
    ...template, campaignId: String(900000 + i), path: ` /${slug.toUpperCase()}/ `,
  }));
  const allowed = excludedSlugs.map((slug, i) => ({
    ...template, campaignId: String(800000 + i), path: `${slug}-different-design`,
  }));
  assert.ok(openAIProductRows(allowed).length > 0);
  assert.deepEqual(openAIProductRows([...blocked, ...allowed]), openAIProductRows(allowed));
});
