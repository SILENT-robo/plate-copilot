/**
 * Runs 25 real Indian hostel student food requests through the real:
 *   - productsDb (data/products.sqlite.gz)
 *   - offClient (Open Food Facts remote fallback, 3s timeout, 8 calls/min)
 *   - real Gemini (gemini-3.1-flash-lite) when configured
 *
 * Prints an honest summary table (never hides failures).
 * If no Gemini API key/Vertex project is configured, prints a clear notice and exits 0.
 *
 * Usage: node server/scripts/try-foods.mjs
 */

import { isGeminiConfigured, loadConfig } from '../src/config.js';
import { getDefaultDishCatalog } from '../src/dishes.js';
import { createGenAIClient } from '../src/gemini.js';
import { createOffClient } from '../src/offClient.js';
import { openProductsDb } from '../src/productsDb.js';
import { createProductResolver } from '../src/productsRoute.js';

const REQUESTS = [
  { query: 'biscuits', quantity: 3, unit: 'pieces' },
  { query: 'Parle-G', quantity: 3, unit: 'pieces' },
  { query: 'Good Day biscuits', quantity: 2, unit: 'pieces' },
  { query: 'Oreo biscuits', quantity: 3, unit: 'pieces' },
  { query: 'Bourbon biscuits', quantity: 2, unit: 'pieces' },
  { query: 'Marie Gold', quantity: 4, unit: 'pieces' },
  { query: 'Maggi', quantity: 1, unit: 'packet' },
  { query: 'Yippee noodles', quantity: 1, unit: 'packet' },
  { query: 'chips', quantity: 1, unit: 'packet' },
  { query: 'Lay\'s Classic Salted', quantity: 1, unit: 'packet' },
  { query: 'Kurkure Masala Munch', quantity: 1, unit: 'packet' },
  { query: 'Aloo Bhujia', quantity: 1, unit: 'handful' },
  { query: 'Dairy Milk', quantity: 1, unit: 'bar' },
  { query: 'KitKat', quantity: 1, unit: 'bar' },
  { query: 'Coca-Cola', quantity: 1, unit: 'bottle' },
  { query: 'Amul Taaza milk', quantity: 1, unit: 'glass' },
  { query: 'YogaBar protein bar', quantity: 1, unit: 'bar' },
  { query: 'whey protein', quantity: 1, unit: 'scoop' },
  { query: 'peanut chikki', quantity: 1, unit: 'bar' },
  { query: 'Britannia rusk', quantity: 2, unit: 'pieces' },
  { query: 'Amul vanilla ice cream cup', quantity: 1, unit: 'cup' },
  { query: 'veg momos', quantity: 6, unit: 'pieces' },
  { query: 'vada pav', quantity: 1, unit: 'pieces' },
  { query: '2 roti', quantity: 2, unit: 'pieces' },
  { query: 'yellow dal', quantity: 1, unit: 'katori' },
];

function pad(str, width) {
  const s = String(str ?? '');
  return s.length >= width ? `${s.slice(0, width - 1)}…` : s.padEnd(width, ' ');
}

async function main() {
  const config = loadConfig(process.env);
  if (!isGeminiConfigured(config)) {
    console.log(
      'Notice: No Gemini API key or Vertex AI project configured (GEMINI_API_KEY / GOOGLE_CLOUD_PROJECT). Skipping live Gemini run and exiting 0.'
    );
    process.exit(0);
  }

  const productsDb = openProductsDb();
  const offClient = createOffClient();
  const aiClient = createGenAIClient(config);
  const dishCatalog = getDefaultDishCatalog();
  const resolver = createProductResolver({
    productsDb,
    offClient,
    aiClient,
    config,
    dishCatalog,
  });

  console.log(`Products DB available: ${productsDb.available} | Model: ${config.textLogModel}`);
  console.log('');

  const header = [
    pad('Request', 28),
    pad('Matched product', 28),
    pad('Source', 16),
    pad('g', 5),
    pad('kcal', 6),
    pad('prot', 6),
    pad('Ask?', 5),
    pad('3D baseShape', 16),
    pad('ms', 6),
  ].join(' | ');
  const rule = '-'.repeat(header.length);
  console.log(header);
  console.log(rule);

  const failures = [];
  for (const req of REQUESTS) {
    const start = performance.now();
    try {
      const res = await resolver.resolveProduct({
        query: req.query,
        quantity: req.quantity,
        unit: req.unit,
        includeShape: true,
        allowGemini: true,
      });
      const elapsed = Math.round(performance.now() - start);
      const item = res?.item;
      const product = res?.product;
      if (!product || !item) {
        failures.push({ query: req.query, reason: 'No match returned' });
        console.log(
          [
            pad(`${req.quantity} ${req.unit} ${req.query}`, 28),
            pad('MISS', 28),
            pad('none', 16),
            pad('-', 5),
            pad('-', 6),
            pad('-', 6),
            pad('-', 5),
            pad('-', 16),
            pad(elapsed, 6),
          ].join(' | ')
        );
        continue;
      }
      console.log(
        [
          pad(`${req.quantity} ${req.unit} ${req.query}`, 28),
          pad(product.displayName || product.name, 28),
          pad(res.nutritionSource || product.nutritionSource || '-', 16),
          pad(item.grams, 5),
          pad(item.kcal, 6),
          pad(`${item.protein}g`, 6),
          pad(res.needsBrandChoice ? 'yes' : 'no', 5),
          pad(res.shapeRecipe?.baseShape || '-', 16),
          pad(elapsed, 6),
        ].join(' | ')
      );
    } catch (err) {
      const elapsed = Math.round(performance.now() - start);
      failures.push({ query: req.query, reason: err?.message || String(err) });
      console.log(
        [
          pad(`${req.quantity} ${req.unit} ${req.query}`, 28),
          pad('ERROR', 28),
          pad('error', 16),
          pad('-', 5),
          pad('-', 6),
          pad('-', 6),
          pad('-', 5),
          pad('-', 16),
          pad(elapsed, 6),
        ].join(' | ')
      );
    }
  }

  console.log(rule);
  console.log(`Completed: ${REQUESTS.length - failures.length}/${REQUESTS.length} matched.`);
  if (failures.length > 0) {
    console.log('Failures:');
    for (const f of failures) {
      console.log(`  - ${f.query}: ${f.reason}`);
    }
  }

  productsDb.close?.();
}

main().catch((err) => {
  console.error('try-foods.mjs fatal error:', err?.message || err);
  process.exit(1);
});
