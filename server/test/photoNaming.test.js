import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeTrayPhoto } from '../src/analyze.js';
import { createGeminiAnalyzer, FIND_SCHEMA, PORTION_SCHEMA } from '../src/gemini.js';

let nameMatchMod;

test('load photoNameMatch module', async () => {
  nameMatchMod = await import('../src/photoNameMatch.js');
  assert.equal(typeof nameMatchMod.canUseMenuName, 'function');
  assert.equal(typeof nameMatchMod.resolvePhotoItemNames, 'function');
});

test('1. beetroot against lobia: FIND never sees menu, red beetroot sabzi is NEVER named Lobia dry subzi', async () => {
  const dinnerMenu = ['Chapati', 'Steamed rice', 'Yellow dal', 'Lobia dry subzi', 'Jalebi', 'Salad'];
  const findCalls = [];
  const portionCalls = [];
  const stages = [];

  const fakeAnalyzer = {
    async findFood(params) {
      findCalls.push(params);
      return JSON.stringify({
        items: [
          {
            appearance: 'bright magenta-red diced dry vegetable sabzi',
            item: 'Beetroot sabzi',
            count: 1,
            confidence: 'high',
            box_2d: [250, 200, 480, 460],
          },
          {
            appearance: 'round whole wheat flatbreads',
            item: 'Chapati',
            count: 3,
            confidence: 'high',
          },
        ],
      });
    },
    async estimatePortions(params) {
      portionCalls.push(params);
      return JSON.stringify({
        items: [
          {
            // Model tries to match red beetroot to lobia dry subzi on the menu
            item: 'Beetroot sabzi',
            menuMatch: 'Lobia dry subzi',
            count: 1,
            grams: 120,
            low: 90,
            high: 150,
            kcalPer100g: 95,
            proteinPer100g: 2.2,
            carbsPer100g: 12,
            fatPer100g: 4.5,
            confidence: 'high',
          },
          {
            item: 'Chapati',
            count: 3,
            grams: 120,
            low: 100,
            high: 140,
            kcalPer100g: 300,
            proteinPer100g: 10,
            carbsPer100g: 53.3,
            fatPer100g: 4.4,
            confidence: 'high',
          },
        ],
      });
    },
  };

  const result = await analyzeTrayPhoto({
    imageBuffer: Buffer.from('img'),
    mimeType: 'image/jpeg',
    hints: dinnerMenu,
    analyzer: fakeAnalyzer,
    onStage: (evt) => stages.push(evt),
  });

  // Strictly 2 Gemini calls
  assert.equal(findCalls.length, 1);
  assert.equal(portionCalls.length, 1);
  // FIND must NEVER receive hints/menu
  assert.equal(findCalls[0].hints, undefined);
  // PORTION receives menu hints
  assert.deepEqual(portionCalls[0].hints, dinnerMenu);
  // Beetroot stays Beetroot sabzi (NOT Lobia dry subzi)
  assert.equal(result.items[0].item, 'Beetroot sabzi');
  assert.equal(result.items[0].menuMatch, undefined);

  // Also test a stubborn PORTION that directly overwrites item to "Lobia dry subzi"
  const stubbornAnalyzer = {
    async findFood() {
      return JSON.stringify({
        items: [
          {
            appearance: 'bright magenta-red diced dry vegetable sabzi',
            item: 'Beetroot sabzi',
            count: 1,
            confidence: 'high',
          },
        ],
      });
    },
    async estimatePortions() {
      return JSON.stringify({
        items: [
          {
            item: 'Lobia dry subzi',
            menuMatch: 'Lobia dry subzi',
            count: 1,
            grams: 120,
            low: 90,
            high: 150,
            kcalPer100g: 140,
            proteinPer100g: 7,
            carbsPer100g: 19,
            fatPer100g: 4,
            confidence: 'high',
          },
        ],
      });
    },
  };
  const stubbornResult = await analyzeTrayPhoto({
    imageBuffer: Buffer.from('img'),
    mimeType: 'image/jpeg',
    hints: dinnerMenu,
    analyzer: stubbornAnalyzer,
  });
  assert.equal(stubbornResult.items[0].item, 'Beetroot sabzi');
});

test('2. vague "sabzi" against "Aloo gobi": allowed once when Stage 2 answers, box_2d preserved; red vague sabzi rejects Lobia', async () => {
  const stages = [];
  const fakeAnalyzer = {
    async findFood() {
      return JSON.stringify({
        items: [
          {
            appearance: 'yellowish dry potato and cauliflower vegetable',
            item: 'sabzi',
            count: 1,
            confidence: 'medium',
            box_2d: [200, 200, 450, 450],
          },
        ],
      });
    },
    async estimatePortions() {
      return JSON.stringify({
        items: [
          {
            item: 'sabzi',
            menuMatch: 'Aloo gobi',
            count: 1,
            grams: 130,
            low: 100,
            high: 160,
            kcalPer100g: 115,
            proteinPer100g: 2.5,
            carbsPer100g: 14.5,
            fatPer100g: 5.2,
            confidence: 'high',
          },
        ],
      });
    },
  };

  const result = await analyzeTrayPhoto({
    imageBuffer: Buffer.from('img'),
    mimeType: 'image/jpeg',
    hints: ['Aloo gobi', 'Yellow dal', 'Chapati'],
    analyzer: fakeAnalyzer,
    onStage: (evt) => stages.push(evt),
  });

  // Reading stage showed the photo-only name
  const estStage = stages.find((s) => s.stage === 'estimating');
  assert.equal(estStage.foundItems[0].item, 'sabzi');
  // Final result replaces vague name once with menu's name and keeps box_2d
  assert.equal(result.items[0].item, 'Aloo gobi');
  assert.deepEqual(result.items[0].box_2d, [200, 200, 450, 450]);

  // Colour disagreement: bright magenta-red vague sabzi must NOT become brown/beige Lobia dry subzi
  const redVague = nameMatchMod.canUseMenuName({
    foundName: 'sabzi',
    menuMatch: 'Lobia dry subzi',
    appearance: 'bright magenta-red dry vegetable',
  });
  assert.equal(redVague.allow, false);
});

test('3. "paneer curry" against "Paneer hariyali": allowed; "paneer curry" against "Chicken curry": rejected', async () => {
  const fakeAnalyzer = {
    async findFood() {
      return JSON.stringify({
        items: [
          {
            appearance: 'green herb gravy with white paneer cubes',
            item: 'paneer curry',
            count: 1,
            confidence: 'medium',
          },
        ],
      });
    },
    async estimatePortions() {
      return JSON.stringify({
        items: [
          {
            item: 'paneer curry',
            menuMatch: 'Paneer hariyali',
            count: 1,
            grams: 160,
            low: 120,
            high: 200,
            kcalPer100g: 175,
            proteinPer100g: 8,
            carbsPer100g: 8,
            fatPer100g: 12,
            confidence: 'high',
          },
        ],
      });
    },
  };

  const result = await analyzeTrayPhoto({
    imageBuffer: Buffer.from('img'),
    mimeType: 'image/jpeg',
    hints: ['Paneer hariyali', 'Chapati'],
    analyzer: fakeAnalyzer,
  });
  assert.equal(result.items[0].item, 'Paneer hariyali');

  assert.equal(
    nameMatchMod.canUseMenuName({ foundName: 'paneer curry', menuMatch: 'Paneer hariyali' }).allow,
    true
  );
  assert.equal(
    nameMatchMod.canUseMenuName({ foundName: 'paneer curry', menuMatch: 'Chicken curry' }).allow,
    false
  );
});

test('4. "beetroot sabzi" against "Beetroot poriyal": allowed', async () => {
  const fakeAnalyzer = {
    async findFood() {
      return JSON.stringify({
        items: [
          {
            appearance: 'bright red grated dry vegetable',
            item: 'beetroot sabzi',
            count: 1,
            confidence: 'medium',
          },
        ],
      });
    },
    async estimatePortions() {
      return JSON.stringify({
        items: [
          {
            item: 'beetroot sabzi',
            menuMatch: 'Beetroot poriyal',
            count: 1,
            grams: 110,
            low: 80,
            high: 140,
            kcalPer100g: 95,
            proteinPer100g: 2,
            carbsPer100g: 12,
            fatPer100g: 4,
            confidence: 'high',
          },
        ],
      });
    },
  };

  const result = await analyzeTrayPhoto({
    imageBuffer: Buffer.from('img'),
    mimeType: 'image/jpeg',
    hints: ['Beetroot poriyal', 'Steamed rice'],
    analyzer: fakeAnalyzer,
  });
  assert.equal(result.items[0].item, 'Beetroot poriyal');
});

test('5. no menu at all: neither call gets hints, menuMatch is ignored, strictly 2 calls', async () => {
  const findCalls = [];
  const portionCalls = [];
  const fakeAnalyzer = {
    async findFood(params) {
      findCalls.push(params);
      return JSON.stringify({
        items: [
          {
            appearance: 'bright magenta-red diced dry vegetable',
            item: 'Beetroot sabzi',
            count: 1,
            confidence: 'high',
          },
        ],
      });
    },
    async estimatePortions(params) {
      portionCalls.push(params);
      return JSON.stringify({
        items: [
          {
            item: 'Beetroot sabzi',
            menuMatch: 'Lobia dry subzi',
            count: 1,
            grams: 120,
            low: 90,
            high: 150,
            kcalPer100g: 95,
            proteinPer100g: 2.2,
            carbsPer100g: 12,
            fatPer100g: 4.5,
            confidence: 'high',
          },
        ],
      });
    },
  };

  const result = await analyzeTrayPhoto({
    imageBuffer: Buffer.from('img'),
    mimeType: 'image/jpeg',
    analyzer: fakeAnalyzer,
  });

  assert.equal(findCalls.length, 1);
  assert.equal(portionCalls.length, 1);
  assert.equal(findCalls[0].hints, undefined);
  assert.deepEqual(portionCalls[0].hints, []);
  assert.equal(result.items[0].item, 'Beetroot sabzi');
});

test('ingredient, Hindi/English, kind, and colour checks in canUseMenuName', () => {
  const { canUseMenuName } = nameMatchMod;

  // Conflicting main ingredients (English & Hindi)
  assert.equal(canUseMenuName({ foundName: 'beetroot sabzi', menuMatch: 'Lobia dry subzi' }).allow, false);
  assert.equal(canUseMenuName({ foundName: 'chukandar sabzi', menuMatch: 'Lobia dry subzi' }).allow, false);
  assert.equal(canUseMenuName({ foundName: 'chukandar sabzi', menuMatch: 'Beetroot poriyal' }).allow, true);
  assert.equal(canUseMenuName({ foundName: 'paneer curry', menuMatch: 'Murgh curry' }).allow, false);
  assert.equal(canUseMenuName({ foundName: 'aloo sabzi', menuMatch: 'Bhindi masala' }).allow, false);
  assert.equal(canUseMenuName({ foundName: 'alu dry', menuMatch: 'Bhindi fry' }).allow, false);
  assert.equal(canUseMenuName({ foundName: 'aloo gobi', menuMatch: 'Aloo matar' }).allow, false);

  // Conflicting kinds
  assert.equal(canUseMenuName({ foundName: 'dry sabzi', menuMatch: 'Paneer gravy' }).allow, false);
  assert.equal(canUseMenuName({ foundName: 'rice', menuMatch: 'Chapati' }).allow, false);
  assert.equal(canUseMenuName({ foundName: 'roti', menuMatch: 'Steamed rice' }).allow, false);
  assert.equal(canUseMenuName({ foundName: 'dal', menuMatch: 'Aloo gobi' }).allow, false);

  // Colour conflict on specific or vague dish
  assert.equal(
    canUseMenuName({
      foundName: 'paneer curry',
      menuMatch: 'Paneer hariyali',
      appearance: 'bright orange-red creamy gravy with white paneer',
    }).allow,
    false
  );
  assert.equal(
    canUseMenuName({
      foundName: 'dal',
      menuMatch: 'Yellow dal',
      appearance: 'pale yellow lentil soup',
    }).allow,
    true
  );
  assert.equal(
    canUseMenuName({
      foundName: 'dal',
      menuMatch: 'Dal makhani',
      appearance: 'pale yellow lentil soup',
    }).allow,
    false
  );
});

test('Gemini findFood prompt and schema NEVER include menu hints; estimatePortions includes hints and optional menuMatch', async () => {
  const captured = [];
  const analyzer = createGeminiAnalyzer({
    findModel: 'gemini-3.1-flash-lite',
    portionModel: 'gemini-3.1-flash-lite',
    aiClient: {
      models: {
        async generateContent(params) {
          captured.push(params);
          return { text: '{"items":[]}' };
        },
      },
    },
  });

  // Even if caller passes hints to findFood, it must ignore them completely
  await analyzer.findFood({
    imageBase64: Buffer.from('img').toString('base64'),
    mimeType: 'image/jpeg',
    hints: ['Lobia dry subzi'],
  });
  const findReq = captured[0];
  assert.equal(findReq.config.responseSchema, FIND_SCHEMA);
  assert.equal(findReq.config.responseSchema.properties.items.items.properties.menuMatch, undefined);
  assert.equal(findReq.config.responseSchema.properties.items.items.properties.looksLikeMenuDish, undefined);
  assert.equal(findReq.config.systemInstruction.includes('untrusted_menu_hints_json'), false);
  assert.equal(findReq.contents[0].parts[1].text.includes('Lobia dry subzi'), false);
  assert.equal(findReq.contents[0].parts[1].text.includes('untrusted_menu_hints_json'), false);

  await analyzer.estimatePortions({
    imageBase64: Buffer.from('img').toString('base64'),
    mimeType: 'image/jpeg',
    findItems: [{ item: 'Beetroot sabzi', count: 1, confidence: 'high' }],
    hints: ['Lobia dry subzi', 'Chapati'],
  });
  const portionReq = captured[1];
  assert.equal(portionReq.config.responseSchema, PORTION_SCHEMA);
  assert.ok(portionReq.config.responseSchema.properties.items.items.properties.menuMatch);
  assert.equal(portionReq.config.responseSchema.properties.items.items.properties.menuMatch.nullable, true);
  assert.equal(portionReq.contents[0].parts[1].text.includes('untrusted_menu_hints_json'), true);
  assert.equal(portionReq.contents[0].parts[1].text.includes('Lobia dry subzi'), true);
});
