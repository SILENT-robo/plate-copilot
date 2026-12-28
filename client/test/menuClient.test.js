import test from "node:test";
import assert from "node:assert/strict";
import {
  MAX_MENU_BYTES,
  MENU_MAX_LONG_SIDE_PX,
  MenuClientError,
  normalizeCanteenForStorage,
  normalizeMenuForStorage,
  prepareMenuFile,
  uploadCanteenFile,
  uploadMenuFile
} from "../src/lib/menuClient.js";

test("prepareMenuFile sends PDFs unchanged without invoking resize", async () => {
  let resizeCalled = false;
  const pdfBlob = new Blob(["%PDF-1.4 fake"], { type: "application/pdf" });
  const pdfFile = Object.assign(pdfBlob, { name: "mess-schedule.pdf" });

  const prepared = await prepareMenuFile(pdfFile, {
    resizeFn: async () => {
      resizeCalled = true;
      return { blob: pdfBlob, filename: "wrong.jpg", wasDownscaled: true };
    }
  });

  assert.equal(resizeCalled, false);
  assert.equal(prepared.isPdf, true);
  assert.equal(prepared.wasDownscaled, false);
  assert.equal(prepared.filename, "mess-schedule.pdf");
  assert.equal(prepared.blob, pdfFile);
});

test("prepareMenuFile downscales images using maxLongSide 2400 px", async () => {
  let capturedOptions = null;
  const imgBlob = new Blob(["fake-png"], { type: "image/png" });
  const imgFile = Object.assign(imgBlob, { name: "menu.png" });
  const resizedBlob = new Blob(["resized-jpeg"], { type: "image/jpeg" });

  const prepared = await prepareMenuFile(imgFile, {
    resizeFn: async (_file, options) => {
      capturedOptions = options;
      return { blob: resizedBlob, filename: "menu.jpg", wasDownscaled: true };
    }
  });

  assert.equal(capturedOptions.maxLongSide, MENU_MAX_LONG_SIDE_PX);
  assert.equal(capturedOptions.maxLongSide, 2400);
  assert.equal(prepared.isPdf, false);
  assert.equal(prepared.wasDownscaled, true);
  assert.equal(prepared.filename, "menu.jpg");
  assert.equal(prepared.blob, resizedBlob);
});

test("prepareMenuFile rejects unsupported types and >10 MB PDFs", async () => {
  const txtFile = Object.assign(new Blob(["hello"], { type: "text/plain" }), { name: "menu.txt" });
  await assert.rejects(
    () => prepareMenuFile(txtFile),
    (err) => err instanceof MenuClientError && err.code === "INVALID_FILE"
  );

  const oversizedPdf = {
    name: "huge.pdf",
    type: "application/pdf",
    size: MAX_MENU_BYTES + 1
  };
  await assert.rejects(
    () => prepareMenuFile(oversizedPdf),
    (err) => err instanceof MenuClientError && err.code === "FILE_TOO_LARGE"
  );
});

test("uploadMenuFile sends FormData to POST /api/menu with X-Device-Id and returns days/message", async () => {
  const pdfFile = Object.assign(new Blob(["%PDF-1.4"], { type: "application/pdf" }), {
    name: "menu.pdf"
  });

  let capturedUrl = null;
  let capturedHeaders = null;
  let capturedField = null;

  const result = await uploadMenuFile({
    file: pdfFile,
    deviceId: "550e8400-e29b-41d4-a716-446655440000",
    fetchImpl: async (url, init) => {
      capturedUrl = url;
      capturedHeaders = init.headers;
      capturedField = init.body.get("menu");
      return new Response(
        JSON.stringify({
          days: [],
          message: "That didn't look like a mess menu."
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
  });

  assert.equal(capturedUrl, "/api/menu");
  assert.equal(capturedHeaders["X-Device-Id"], "550e8400-e29b-41d4-a716-446655440000");
  assert.ok(capturedField);
  assert.deepEqual(result.days, []);
  assert.match(result.message, /mess menu/);
});

test("uploadCanteenFile posts to /api/canteen and propagates error codes", async () => {
  const imgFile = Object.assign(new Blob(["fake"], { type: "image/jpeg" }), {
    name: "canteen.jpg"
  });

  const okResult = await uploadCanteenFile({
    file: imgFile,
    deviceId: "550e8400-e29b-41d4-a716-446655440000",
    resizeFn: async (f) => ({ blob: f, filename: "canteen.jpg", wasDownscaled: false }),
    fetchImpl: async (url, init) => {
      assert.equal(url, "/api/canteen");
      assert.ok(init.body.get("canteen"));
      return new Response(
        JSON.stringify({
          items: [{ name: "Boiled Egg", priceRupees: 15, type: "egg" }],
          message: null
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
  });

  assert.equal(okResult.items.length, 1);
  assert.equal(okResult.items[0].priceRupees, 15);

  await assert.rejects(
    () =>
      uploadCanteenFile({
        file: imgFile,
        resizeFn: async (f) => ({ blob: f, filename: "canteen.jpg", wasDownscaled: false }),
        fetchImpl: async () =>
          new Response(
            JSON.stringify({ error: { code: "RATE_LIMIT_MINUTE", message: "Slow down." } }),
            { status: 429, headers: { "Content-Type": "application/json" } }
          )
      }),
    (err) => err instanceof MenuClientError && err.code === "RATE_LIMIT_MINUTE" && err.status === 429
  );
});

test("normalizeMenuForStorage and normalizeCanteenForStorage attach IDs and timestamps", () => {
  const menu = normalizeMenuForStorage(
    {
      days: [
        {
          day: "monday",
          meals: {
            breakfast: [{ dish: "Poha", type: "veg" }],
            lunch: [],
            snacks: [],
            dinner: []
          }
        }
      ]
    },
    1700000000000
  );

  assert.equal(menu.uploadedAt, 1700000000000);
  assert.equal(menu.days[0].meals.breakfast[0].dish, "Poha");
  assert.ok(menu.days[0].meals.breakfast[0].id);

  const canteen = normalizeCanteenForStorage(
    {
      items: [{ name: "Boiled Egg", priceRupees: 15, type: "egg" }]
    },
    1700000000000
  );

  assert.equal(canteen.uploadedAt, 1700000000000);
  assert.equal(canteen.items[0].name, "Boiled Egg");
  assert.ok(canteen.items[0].id);
});
