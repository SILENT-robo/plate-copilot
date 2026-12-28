import test from "node:test";
import assert from "node:assert/strict";
import {
  parseCsvRows,
  parseHevyDate,
  estimateMetForWorkoutTitle,
  parseHevyCsv,
  mergeImportedWorkouts
} from "../src/lib/hevyImport.js";

test("parseCsvRows handles UTF-8 BOM, quoted fields, escaped quotes, embedded commas/newlines, and CRLF", () => {
  const csv =
    '\uFEFFtitle,description,exercise_notes\r\n' +
    '"Upper, ""Heavy"" Day","Line 1\nLine 2","Keep elbows tucked, pause 1s"\r\n' +
    '\r\n' +
    'Simple Run,"Easy 5k",none\r\n';

  const rows = parseCsvRows(csv);
  assert.equal(rows.length, 3);
  assert.deepEqual(rows[0], ["title", "description", "exercise_notes"]);
  assert.deepEqual(rows[1], [
    'Upper, "Heavy" Day',
    "Line 1\nLine 2",
    "Keep elbows tucked, pause 1s"
  ]);
  assert.deepEqual(rows[2], ["Simple Run", "Easy 5k", "none"]);
});

test("parseHevyDate parses ISO, Hevy Free DMY, and US MDY formats", () => {
  const isoMs = parseHevyDate("2026-10-05T17:30:00Z");
  assert.equal(isoMs, Date.parse("2026-10-05T17:30:00Z"));

  const dmyMs = parseHevyDate("5 Oct 2026, 17:30");
  const expectedDmy = new Date(2026, 9, 5, 17, 30, 0, 0).getTime();
  assert.equal(dmyMs, expectedDmy);

  const dmyDecMs = parseHevyDate("14 Dec 2026, 08:15");
  const expectedDec = new Date(2026, 11, 14, 8, 15, 0, 0).getTime();
  assert.equal(dmyDecMs, expectedDec);

  const mdyMs = parseHevyDate("Oct 5, 2026, 17:30");
  assert.equal(mdyMs, expectedDmy);

  assert.equal(parseHevyDate(""), null);
  assert.equal(parseHevyDate("not-a-date"), null);
  assert.equal(parseHevyDate("32 Feb 2026, 10:00"), null);
});

test("estimateMetForWorkoutTitle maps keywords deterministically", () => {
  assert.equal(estimateMetForWorkoutTitle("Morning Treadmill Run"), 9.0);
  assert.equal(estimateMetForWorkoutTitle("HIIT Jump Rope"), 8.5);
  assert.equal(estimateMetForWorkoutTitle("Indoor Rowing 5k"), 7.5);
  assert.equal(estimateMetForWorkoutTitle("Evening Spin Bike"), 7.0);
  assert.equal(estimateMetForWorkoutTitle("Brisk Walk"), 3.8);
  assert.equal(estimateMetForWorkoutTitle("Yoga & Stretch"), 2.8);
  assert.equal(estimateMetForWorkoutTitle("Leg Day Squats"), 5.5);
  assert.equal(estimateMetForWorkoutTitle("Upper Body Push"), 4.8);
  assert.equal(estimateMetForWorkoutTitle("Custom Conditioning"), 4.5);
});

test("parseHevyCsv groups sets/exercises, converts lbs to kg, computes duration and burn", () => {
  const csv = [
    "Title,Start_Time,End_Time,Description,Exercise_Title,Set_Index,Set_Type,Weight_Kg,Weight_Lbs,Reps,Duration_Seconds,RPE",
    'Push Day,"5 Oct 2026, 17:30","5 Oct 2026, 18:15","Solid session",Bench Press,0,warmup,60,,10,,',
    'Push Day,"5 Oct 2026, 17:30","5 Oct 2026, 18:15","Solid session",Bench Press,1,normal,80,,6,,8.5',
    'Push Day,"5 Oct 2026, 17:30","5 Oct 2026, 18:15","Solid session",Overhead Press,0,normal,,100,8,,8',
    'HIIT Circuit,"6 Oct 2026, 07:00","","Quick sweat",Burpees,0,normal,,,15,300,',
    'HIIT Circuit,"6 Oct 2026, 07:00","","Quick sweat",Jump Rope,0,normal,,,,300,',
    ',,,,,0,normal,50,,5,,'
  ].join("\n");

  const result = parseHevyCsv(csv, { weightKg: 70 });
  assert.equal(result.error, null);
  assert.equal(result.skippedRows, 1);
  assert.equal(result.workouts.length, 2);

  // Sorted newest-first: HIIT Circuit (6 Oct) then Push Day (5 Oct)
  const hiit = result.workouts[0];
  assert.equal(hiit.name, "HIIT Circuit");
  assert.equal(hiit.source, "hevy-csv");
  assert.equal(hiit.durationSeconds, 600);
  // MET 8.5 * 70kg * (10 / 60) = 99.166... -> 99
  assert.equal(hiit.estimatedKcalBurned, Math.round(8.5 * 70 * (10 / 60)));

  const push = result.workouts[1];
  assert.equal(push.name, "Push Day");
  assert.equal(push.durationSeconds, 2700);
  assert.equal(push.totalSets, 3);
  assert.equal(push.exercises.length, 2);
  assert.equal(push.exercises[0].name, "Bench Press");
  assert.equal(push.exercises[0].sets.length, 2);
  assert.equal(push.exercises[0].sets[1].weightKg, 80);
  assert.equal(push.exercises[0].sets[1].reps, 6);
  assert.equal(push.exercises[0].sets[1].rpe, 8.5);
  assert.equal(push.exercises[1].name, "Overhead Press");
  // 100 lbs * 0.453592 = 45.3592 -> 45.4
  assert.equal(push.exercises[1].sets[0].weightKg, 45.4);
  assert.equal(push.exercises[1].sets[0].reps, 8);
  assert.equal(push.dateKey, "2026-10-05");
  // MET 4.8 * 70kg * (45 / 60) = 252
  assert.equal(push.estimatedKcalBurned, Math.round(4.8 * 70 * (45 / 60)));
  assert.ok(push.externalId.startsWith("hevy-csv:push day|"));
});

test("parseHevyCsv returns friendly error when CSV is empty or missing required headers", () => {
  const emptyRes = parseHevyCsv("   \n  ");
  assert.equal(emptyRes.workouts.length, 0);
  assert.ok(emptyRes.error && /hevy/i.test(emptyRes.error));

  const badHeaders = parseHevyCsv("date,workout,weight\n2026-10-05,Chest,80\n");
  assert.equal(badHeaders.workouts.length, 0);
  assert.ok(badHeaders.error && /title/i.test(badHeaders.error));
  assert.ok(badHeaders.error && /exercise_title/i.test(badHeaders.error));
});

test("mergeImportedWorkouts deduplicates by externalId and normalized name + minute, sorts newest-first, caps at 365", () => {
  const baseTs = new Date(2026, 9, 5, 17, 30, 0, 0).getTime();
  const existing = [
    {
      name: "Push Day",
      timestamp: baseTs,
      externalId: "hevy-csv:push day|1",
      estimatedKcalBurned: 220
    },
    {
      name: "Morning Walk",
      timestamp: baseTs - 3600 * 1000
    }
  ];

  const incoming = [
    // Duplicate by externalId (even with different name/time)
    {
      name: "Push Day Edited",
      timestamp: baseTs + 120 * 1000,
      externalId: "hevy-csv:push day|1"
    },
    // Duplicate by normalized name + same minute bucket
    {
      name: "  morning walk  ",
      timestamp: baseTs - 3600 * 1000 + 45 * 1000,
      externalId: "hevy-csv:morning walk|999"
    },
    // Unique workout (newer)
    {
      name: "Leg Day",
      timestamp: baseTs + 86400 * 1000,
      externalId: "hevy-csv:leg day|2"
    },
    // Duplicate within incoming batch itself
    {
      name: "Leg Day",
      timestamp: baseTs + 86400 * 1000,
      externalId: "hevy-csv:leg day|2"
    }
  ];

  const { merged, addedCount, skippedCount } = mergeImportedWorkouts(existing, incoming);
  assert.equal(addedCount, 1);
  assert.equal(skippedCount, 3);
  assert.equal(merged.length, 3);
  assert.equal(merged[0].name, "Leg Day");
  assert.equal(merged[1].name, "Push Day");
  assert.equal(merged[2].name, "Morning Walk");

  // Cap at 365
  const manyIncoming = Array.from({ length: 400 }, (_, i) => ({
    name: `Workout ${i}`,
    timestamp: baseTs + (i + 10) * 60 * 60 * 1000,
    externalId: `ext:${i}`
  }));
  const capped = mergeImportedWorkouts([], manyIncoming);
  assert.equal(capped.addedCount, 400);
  assert.equal(capped.merged.length, 365);
  assert.equal(capped.merged[0].name, "Workout 399");
});
