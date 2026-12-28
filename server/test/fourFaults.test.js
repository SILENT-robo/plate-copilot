import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { createApp } from "../src/app.js";
import { buildCommandSystemInstruction, sanitizeCommandContext } from "../src/commandTools.js";

test("Fault 1 server: sanitizeCommandContext converts ISO day to weekday name and strips selectedDayKey", () => {
  const sanitized = sanitizeCommandContext({
    day: "2026-12-28",
    selectedDayKey: "2026-12-29",
    time: "00:25",
    activeMealType: "dinner"
  });
  assert.equal(sanitized.day, "Monday");
  assert.equal("selectedDayKey" in sanitized, false);
  assert.equal(/\d{4}-\d{2}-\d{2}/.test(JSON.stringify(sanitized)), false);
});

test("Fault 1 server: POST /api/command never forwards YYYY-MM-DD calendar date in Gemini prompt", async () => {
  let capturedPrompt = "";
  const aiClient = {
    models: {
      generateContent: async (req) => {
        capturedPrompt = JSON.stringify(req.contents || "");
        return {
          candidates: [{
            content: {
              parts: [{
                functionCall: {
                  name: "add_item_to_logged_meal",
                  args: { item: "Chapati", count: 2, unit: "pieces", mealType: "dinner" }
                }
              }]
            }
          }]
        };
      }
    }
  };

  const app = createApp({ geminiConfigured: true, aiClient });
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const { port } = server.address();
    const res = await fetch(`http://127.0.0.1:${port}/api/command`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-device-id": "test-four-faults" },
      body: JSON.stringify({
        text: "add 2 roti",
        context: { day: "2026-12-28", selectedDayKey: "2026-12-28", time: "00:25", activeMealType: "dinner" }
      })
    });
    assert.equal(res.status, 200);
    assert.equal(/\d{4}-\d{2}-\d{2}/.test(capturedPrompt), false, `Prompt leaked calendar date: ${capturedPrompt}`);
    assert.match(capturedPrompt, /Monday/);
    const instruction = buildCommandSystemInstruction();
    assert.match(instruction, /day name|weekday/i);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
