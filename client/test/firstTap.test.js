import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const clientRoot = path.resolve(__dirname, "..");

let firstTapMod;
let vite;
let CommandBar;
let AgentFlow;
let CheckLogScreen;
let FixScreen;
let AllergiesDislikesScreen;

before(async () => {
  firstTapMod = await import("../src/ui/firstTap.js");
  vite = await createServer({
    root: clientRoot,
    server: { middlewareMode: true },
    appType: "custom",
    logLevel: "silent"
  });
  ({ CommandBar } = await vite.ssrLoadModule("/src/ui/CommandBar.jsx"));
  ({ AgentFlow } = await vite.ssrLoadModule("/src/agent/AgentFlow.jsx"));
  ({ CheckLogScreen } = await vite.ssrLoadModule("/src/photo/CheckLogScreen.jsx"));
  ({ FixScreen } = await vite.ssrLoadModule("/src/photo/FixScreen.jsx"));
  ({ AllergiesDislikesScreen } = await vite.ssrLoadModule("/src/pages/AllergiesDislikesScreen.jsx"));
});

after(async () => {
  if (vite) await vite.close();
});

function makeFakeEvent(overrides = {}) {
  let defaultPrevented = false;
  let propagationStopped = false;
  return {
    pointerId: 1,
    button: 0,
    clientX: 100,
    clientY: 500,
    ...overrides,
    get defaultPrevented() {
      return defaultPrevented;
    },
    get propagationStopped() {
      return propagationStopped;
    },
    preventDefault() {
      defaultPrevented = true;
    },
    stopPropagation() {
      propagationStopped = true;
    }
  };
}

test("createFormSendController sends once on pointerdown -> blur -> resize -> pointerup with NO click", () => {
  const { createFormSendController } = firstTapMod;
  const submitted = [];
  let blurs = 0;

  const ctrl = createFormSendController({
    getValue: () => "2 roti and dal",
    isDisabled: () => false,
    onSubmit: (val) => submitted.push(val),
    blurInput: () => {
      blurs += 1;
    }
  });

  // Exact Android keyboard sequence: pointerdown -> blur -> resize -> pointerup (no click!)
  const pd = makeFakeEvent({ clientX: 320, clientY: 540 });
  ctrl.sendButtonProps.onPointerDown(pd);
  assert.equal(pd.defaultPrevented, true, "pointerdown must preventDefault to keep focus on input");

  // Even if blur and resize still occur before pointerup, pointerup must still send exactly once
  const pu = makeFakeEvent({ clientX: 320, clientY: 542 });
  ctrl.sendButtonProps.onPointerUp(pu);

  assert.deepEqual(submitted, ["2 roti and dal"]);
  assert.equal(blurs, 1, "keyboard must be blurred once after sending");
});

test("createFirstTapController picks suggestion once on pointerdown -> blur -> resize -> pointerup with NO click", () => {
  const { createFirstTapController } = firstTapMod;
  let picked = 0;

  const ctrl = createFirstTapController({
    onActivate: () => {
      picked += 1;
    }
  });

  const pd = makeFakeEvent({ clientX: 150, clientY: 320 });
  ctrl.onPointerDown(pd);
  assert.equal(pd.defaultPrevented, true, "pointerdown must preventDefault on suggestion");

  // Simulated blur + resize happens between pointerdown and pointerup with no click emitted
  const pu = makeFakeEvent({ clientX: 151, clientY: 321 });
  ctrl.onPointerUp(pu);

  assert.equal(picked, 1);
});

test("mouse click (pointerdown -> pointerup -> click -> submit) sends exactly ONCE", () => {
  const { createFormSendController } = firstTapMod;
  let nowMs = 1000;
  const submitted = [];
  let blurs = 0;

  const ctrl = createFormSendController({
    getValue: () => "Paneer curry",
    isDisabled: () => false,
    onSubmit: (v) => submitted.push(v),
    blurInput: () => {
      blurs += 1;
    },
    now: () => nowMs
  });

  const pd = makeFakeEvent();
  ctrl.sendButtonProps.onPointerDown(pd);
  const pu = makeFakeEvent();
  ctrl.sendButtonProps.onPointerUp(pu);

  nowMs += 10;
  const click = makeFakeEvent();
  ctrl.sendButtonProps.onClick(click);
  assert.equal(click.defaultPrevented, true, "duplicate click must be suppressed");

  const submit = makeFakeEvent();
  ctrl.handleFormSubmit(submit);
  assert.equal(submit.defaultPrevented, true);

  assert.deepEqual(submitted, ["Paneer curry"]);
  assert.equal(blurs, 1);
});

test("screen reader / keyboard activation (click -> submit with no pointer events) sends exactly ONCE", () => {
  const { createFormSendController } = firstTapMod;
  const submitted = [];
  let blurs = 0;

  const ctrl = createFormSendController({
    getValue: () => "1 bowl curd",
    isDisabled: () => false,
    onSubmit: (v) => submitted.push(v),
    blurInput: () => {
      blurs += 1;
    }
  });

  const click = makeFakeEvent();
  ctrl.sendButtonProps.onClick(click);
  assert.equal(click.defaultPrevented, false, "native click must proceed for submit button when no pointerdown fired");

  const submit = makeFakeEvent();
  ctrl.handleFormSubmit(submit);
  assert.equal(submit.defaultPrevented, true);
  assert.deepEqual(submitted, ["1 bowl curd"]);
  assert.equal(blurs, 1);
});

test("keyboard Enter / Send key (submit alone) sends exactly ONCE and blurs keyboard", () => {
  const { createFormSendController } = firstTapMod;
  const submitted = [];
  let blurs = 0;

  const ctrl = createFormSendController({
    getValue: () => "Yellow dal",
    isDisabled: () => false,
    onSubmit: (v) => submitted.push(v),
    blurInput: () => {
      blurs += 1;
    }
  });

  const submit = makeFakeEvent();
  ctrl.handleFormSubmit(submit);
  assert.equal(submit.defaultPrevented, true);
  assert.deepEqual(submitted, ["Yellow dal"]);
  assert.equal(blurs, 1);
});

test("drag/scroll beyond threshold or pointercancel fires ZERO times", () => {
  const { createFormSendController, createFirstTapController } = firstTapMod;
  let sends = 0;
  let picks = 0;

  const sendCtrl = createFormSendController({
    getValue: () => "Chapati",
    isDisabled: () => false,
    onSubmit: () => {
      sends += 1;
    },
    blurInput: () => {}
  });

  sendCtrl.sendButtonProps.onPointerDown(makeFakeEvent({ clientX: 100, clientY: 500 }));
  sendCtrl.sendButtonProps.onPointerMove(makeFakeEvent({ clientX: 100, clientY: 530 }));
  sendCtrl.sendButtonProps.onPointerUp(makeFakeEvent({ clientX: 100, clientY: 530 }));
  assert.equal(sends, 0);

  const pickCtrl = createFirstTapController({
    onActivate: () => {
      picks += 1;
    }
  });
  pickCtrl.onPointerDown(makeFakeEvent({ clientX: 100, clientY: 300 }));
  pickCtrl.onPointerCancel();
  pickCtrl.onPointerUp(makeFakeEvent({ clientX: 100, clientY: 300 }));
  assert.equal(picks, 0);
});

test("disabled or blank input fires ZERO times and does not preventDefault", () => {
  const { createFormSendController } = firstTapMod;
  let sends = 0;
  let blurs = 0;

  const blankCtrl = createFormSendController({
    getValue: () => "   ",
    isDisabled: () => false,
    onSubmit: () => {
      sends += 1;
    },
    blurInput: () => {
      blurs += 1;
    }
  });
  const pd1 = makeFakeEvent();
  blankCtrl.sendButtonProps.onPointerDown(pd1);
  blankCtrl.sendButtonProps.onPointerUp(makeFakeEvent());
  blankCtrl.handleFormSubmit(makeFakeEvent());
  assert.equal(pd1.defaultPrevented, false);
  assert.equal(sends, 0);
  assert.equal(blurs, 0);

  const disabledCtrl = createFormSendController({
    getValue: () => "Dal",
    isDisabled: () => true,
    onSubmit: () => {
      sends += 1;
    },
    blurInput: () => {
      blurs += 1;
    }
  });
  const pd2 = makeFakeEvent();
  disabledCtrl.sendButtonProps.onPointerDown(pd2);
  disabledCtrl.sendButtonProps.onPointerUp(makeFakeEvent());
  disabledCtrl.handleFormSubmit(makeFakeEvent());
  assert.equal(pd2.defaultPrevented, false);
  assert.equal(sends, 0);
  assert.equal(blurs, 0);
});

test("index.html and CSS keep viewport and bar steady above the Android keyboard", () => {
  const indexHtml = fs.readFileSync(path.join(clientRoot, "index.html"), "utf8");
  const uiCss = fs.readFileSync(path.join(clientRoot, "src/ui/ui.css"), "utf8");
  const photoCss = fs.readFileSync(path.join(clientRoot, "src/photo/photo.css"), "utf8");

  assert.match(indexHtml, /interactive-widget=resizes-content/);
  assert.match(uiCss, /height:\s*100dvh/);
  assert.match(uiCss, /\.pc-command-wrap\s*\{[^}]*position:\s*sticky;[^}]*bottom:\s*0;/s);
  assert.match(uiCss, /\.pc-send-btn\s*\{[^}]*touch-action:\s*manipulation;/s);
  assert.match(photoCss, /\.pc-check-match-row\s*\{[^}]*touch-action:\s*manipulation;/s);
  assert.match(photoCss, /@media\s*\(max-height:\s*540px\)/);
});

test("CommandBar, AgentFlow Ask, CheckLogScreen, and AllergiesDislikesScreen render real forms with enterKeyHint=send", () => {
  const cmdHtml = renderToStaticMarkup(
    React.createElement(CommandBar, {
      mode: "input",
      value: "2 roti",
      onChange: () => {},
      onSubmit: () => {}
    })
  );
  assert.match(cmdHtml, /<form[^>]*class="pc-command-bar-input"/);
  assert.match(cmdHtml, /enterkeyhint="send"/i);
  assert.match(cmdHtml, /type="submit"/);

  const askHtml = renderToStaticMarkup(
    React.createElement(AgentFlow, {
      mode: "ask",
      initialText: "",
      suggestions: ["I ate 2 roti"],
      onClose: () => {},
      onSubmitText: () => {}
    })
  );
  assert.match(askHtml, /<form[^>]*class="pc-command-bar-input"/);
  assert.match(askHtml, /enterkeyhint="send"/i);
  assert.match(askHtml, /pc-agent-choice-row/);

  const checkHtml = renderToStaticMarkup(
    React.createElement(CheckLogScreen, {
      mode: "draft",
      source: "photo",
      mealType: "dinner",
      items: [{ id: "1", item: "Chapati", count: 2, unit: "pieces", grams: 80, kcal: 240, protein: 8 }],
      onSubmitCommand: () => {}
    })
  );
  assert.match(checkHtml, /<form[^>]*class="pc-command-bar-input"/);
  assert.match(checkHtml, /enterkeyhint="send"/i);

  const allergyHtml = renderToStaticMarkup(
    React.createElement(AllergiesDislikesScreen, {
      allergies: [],
      dislikes: []
    })
  );
  assert.match(allergyHtml, /<form[^>]*class="pc-add-row"/);
  assert.match(allergyHtml, /enterkeyhint="send"/i);
  assert.match(allergyHtml, /type="submit"/);
});

test("FixScreen and CheckLogScreen search panels use form and enterKeyHint=send", () => {
  const checkSrc = fs.readFileSync(path.join(clientRoot, "src/photo/CheckLogScreen.jsx"), "utf8");
  const fixSrc = fs.readFileSync(path.join(clientRoot, "src/photo/FixScreen.jsx"), "utf8");

  assert.match(checkSrc, /<form[^>]*className="pc-check-panel-search-row"/);
  assert.match(checkSrc, /enterKeyHint="send"/);
  assert.match(checkSrc, /FirstTapButton/);
  assert.match(fixSrc, /<form[^>]*className="pc-check-panel-search-row"/);
  assert.match(fixSrc, /enterKeyHint="send"/);
  assert.match(fixSrc, /FirstTapButton/);
});
