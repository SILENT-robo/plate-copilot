import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  FORM_PAGES_HIDE_BAR_ON_FOCUS,
  findFormActionButton,
  isFormFieldElement,
  scrollFormButtonIntoView,
  shouldHideCommandBarForPage
} from "../src/ui/formKeyboardFocus.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const clientRoot = path.resolve(__dirname, "..");

test("Item 8: FORM_PAGES_HIDE_BAR_ON_FOCUS covers all 6 required pages only", () => {
  for (const page of ["canteen", "menu", "you", "allergies", "favourites", "account"]) {
    assert.equal(FORM_PAGES_HIDE_BAR_ON_FOCUS.has(page), true, `${page} must hide bar on focus`);
    assert.equal(shouldHideCommandBarForPage(page, true), true);
    assert.equal(shouldHideCommandBarForPage(page, false), false);
  }
  for (const page of ["home", "week", "day", "tray", "report", "more", "sources", "wipe"]) {
    assert.equal(shouldHideCommandBarForPage(page, true), false, `${page} must not hide bar`);
  }
});

test("Item 8: isFormFieldElement accepts editable inputs inside container and rejects buttons/checkboxes/outside", () => {
  const makeEl = (tagName, type = "", inside = true) => ({
    tagName,
    type,
    isContentEditable: false,
    closest: () => null,
    _inside: inside
  });
  const container = {
    contains: (el) => Boolean(el && el._inside)
  };

  assert.equal(isFormFieldElement(makeEl("INPUT", "number"), container), true);
  assert.equal(isFormFieldElement(makeEl("INPUT", "text"), container), true);
  assert.equal(isFormFieldElement(makeEl("INPUT", "email"), container), true);
  assert.equal(isFormFieldElement(makeEl("INPUT", "password"), container), true);
  assert.equal(isFormFieldElement(makeEl("TEXTAREA", ""), container), true);
  assert.equal(isFormFieldElement(makeEl("SELECT", ""), container), true);
  assert.equal(isFormFieldElement(makeEl("INPUT", "checkbox"), container), false);
  assert.equal(isFormFieldElement(makeEl("INPUT", "radio"), container), false);
  assert.equal(isFormFieldElement(makeEl("BUTTON", "submit"), container), false);
  assert.equal(isFormFieldElement(makeEl("INPUT", "text", false), container), false);
});

test("Item 8: scrollFormButtonIntoView scrolls the Add/Save button above the software keyboard", () => {
  const addBtn = {
    disabled: false,
    offsetParent: {},
    type: "submit",
    className: "pc-btn pc-btn-primary",
    getAttribute: (k) => (k === "type" ? "submit" : null),
    getBoundingClientRect: () => ({ top: 480, bottom: 530, height: 50 }),
    scrollIntoViewCalls: [],
    scrollIntoView(opts) {
      this.scrollIntoViewCalls.push(opts);
    }
  };
  let scrollerTop = 0;
  const scroller = {
    scrollTop: 0,
    scrollHeight: 900,
    clientHeight: 400,
    parentElement: null,
    get scrollToCalls() {
      return this._calls;
    },
    _calls: [],
    getBoundingClientRect: () => ({ top: 0, bottom: 400, height: 400 })
  };
  const form = {
    tagName: "FORM",
    querySelectorAll: (sel) => (sel.includes("button") ? [addBtn] : []),
    parentElement: scroller
  };
  const input = {
    tagName: "INPUT",
    type: "number",
    closest: (sel) => (sel === "form" ? form : null),
    parentElement: form
  };
  const container = {
    contains: () => true,
    querySelectorAll: () => [addBtn]
  };

  assert.equal(findFormActionButton(input, container), addBtn);

  const ok = scrollFormButtonIntoView(input, container, {
    win: {
      visualViewport: { height: 400 },
      innerHeight: 800,
      getComputedStyle: () => ({ overflowY: "auto" })
    }
  });
  scrollerTop = scroller.scrollTop;
  assert.equal(ok, true);
  assert.ok(scrollerTop >= 146, `Expected scrollTop >= 146 to clear keyboard (530 - 400 + 16), got ${scrollerTop}`);
});

test("Item 8: SecondaryRoutes hides command bar on form focus for all 6 pages", () => {
  const src = fs.readFileSync(path.join(clientRoot, "src/app/SecondaryRoutes.jsx"), "utf8");
  assert.match(src, /FORM_PAGES_HIDE_BAR_ON_FOCUS/);
  assert.match(src, /hideBarOnFormFocus/);
  assert.match(src, /attachFormKeyboardFocusHandlers/);
});
