import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildCommandSystemInstruction,
  FUNCTION_DECLARATIONS,
  PLAN_STYLE_ENUM,
  WEEK_METRIC_ENUM,
} from '../src/commandTools.js';
import {
  buildDeterministicDataFallback,
  validateSingleToolCall,
} from '../src/commandValidate.js';
import { getDefaultDishCatalog } from '../src/dishes.js';

test('server enums include low_fat, high_carb, carbs, fat, and macros', () => {
  assert.ok(PLAN_STYLE_ENUM.includes('low_fat'));
  assert.ok(PLAN_STYLE_ENUM.includes('high_carb'));
  assert.ok(WEEK_METRIC_ENUM.includes('carbs'));
  assert.ok(WEEK_METRIC_ENUM.includes('fat'));
  assert.ok(WEEK_METRIC_ENUM.includes('macros'));

  const whatLeftDecl = FUNCTION_DECLARATIONS.find((d) => d.name === 'what_is_left');
  assert.ok(whatLeftDecl.parameters.properties.metric, 'what_is_left must accept metric');
  assert.ok(whatLeftDecl.parameters.properties.mode, 'what_is_left must accept mode');

  const weekDecl = FUNCTION_DECLARATIONS.find((d) => d.name === 'week_summary');
  assert.ok(weekDecl.parameters.properties.superlative, 'week_summary must accept superlative');
  assert.ok(weekDecl.parameters.properties.day, 'week_summary must accept day');

  const sys = buildCommandSystemInstruction();
  assert.match(sys, /carbs/i);
  assert.match(sys, /fat/i);
  assert.match(sys, /low_fat/i);
  assert.match(sys, /high_carb/i);
  assert.match(sys, /single macro|ONLY that/i);
});

test('server validateSingleToolCall handles all macro queries and constraints', () => {
  const dishCatalog = getDefaultDishCatalog();

  const carbsLeft = validateSingleToolCall(
    'what_is_left',
    { day: 'today', metric: 'carbs', mode: 'left' },
    { dishCatalog, transcript: 'how much carbs left' }
  );
  assert.ok(carbsLeft);
  assert.equal(carbsLeft.args.metric, 'carbs');
  assert.equal(carbsLeft.args.mode, 'left');

  const aajCarbs = validateSingleToolCall(
    'what_is_left',
    { day: 'today' },
    { dishCatalog, transcript: 'aaj kitna carbs hua' }
  );
  assert.ok(aajCarbs);
  assert.equal(aajCarbs.args.metric, 'carbs');
  assert.equal(aajCarbs.args.mode, 'eaten');

  const macrosToday = validateSingleToolCall(
    'what_is_left',
    { day: 'today' },
    { dishCatalog, transcript: 'macros today' }
  );
  assert.ok(macrosToday);
  assert.equal(macrosToday.args.metric, 'all');
  assert.equal(macrosToday.args.mode, 'eaten');

  const fatYesterday = validateSingleToolCall(
    'week_summary',
    { day: 'yesterday', metric: 'fat' },
    { dishCatalog, transcript: 'fat yesterday' }
  );
  assert.ok(fatYesterday);
  assert.equal(fatYesterday.args.metric, 'fat');
  assert.equal(fatYesterday.args.day, 'yesterday');

  const mostFat = validateSingleToolCall(
    'week_summary',
    { metric: 'fat', superlative: 'most' },
    { dishCatalog, transcript: 'which day had the most fat' }
  );
  assert.ok(mostFat);
  assert.equal(mostFat.args.metric, 'fat');
  assert.equal(mostFat.args.superlative, 'most');

  const lowFatPlan = validateSingleToolCall(
    'plan_day',
    { day: 'today', mealType: 'dinner' },
    { dishCatalog, transcript: 'plan dinner with less fat' }
  );
  assert.ok(lowFatPlan);
  assert.equal(lowFatPlan.args.style, 'low_fat');
  assert.equal(lowFatPlan.args.mealType, 'dinner');

  const highCarbPlan = validateSingleToolCall(
    'plan_day',
    { day: 'today', mealType: 'breakfast' },
    { dishCatalog, transcript: 'high carb breakfast before exam' }
  );
  assert.ok(highCarbPlan);
  assert.equal(highCarbPlan.args.style, 'high_carb');
  assert.equal(highCarbPlan.args.mealType, 'breakfast');
});

test('buildDeterministicDataFallback answers single macro when requested or all four for full target', () => {
  const trLeft = [
    {
      name: 'get_targets_left',
      result: {
        hasTargets: true,
        eatenKcal: 735,
        eatenProtein: 26,
        eatenCarbs: 124,
        eatenFat: 15,
        leftKcal: 1945,
        leftProtein: 56,
        leftCarbs: 284,
        leftFat: 65,
      },
    },
  ];
  const carbsOnly = buildDeterministicDataFallback(trLeft, { transcript: 'how much carbs left' });
  assert.match(carbsOnly.text, /284\s*g carbs left/i);
  assert.equal(/kcal|protein|fat/i.test(carbsOnly.text), false, carbsOnly.text);

  const allLeft = buildDeterministicDataFallback(trLeft, { transcript: "what's left" });
  assert.match(allLeft.text, /1,945\s*kcal/i);
  assert.match(allLeft.text, /56\s*g protein/i);
  assert.match(allLeft.text, /284\s*g carbs/i);
  assert.match(allLeft.text, /65\s*g fat/i);

  const trDay = [
    {
      name: 'get_day_meals',
      result: {
        mealCount: 2,
        totals: { kcal: 563, protein: 19, carbs: 55, fat: 29 },
      },
    },
  ];
  const fatYday = buildDeterministicDataFallback(trDay, { transcript: 'fat yesterday' });
  assert.match(fatYday.text, /29\s*g fat/i);
  assert.equal(/kcal|protein|carbs/i.test(fatYday.text), false, fatYday.text);
});
