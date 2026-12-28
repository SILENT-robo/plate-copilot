import test from "node:test";
import assert from "node:assert/strict";
import { createSheetHistory, SHEET_STATE_KEY } from "../src/lib/sheetHistory.js";

/**
 * Simulates browser History + popstate semantics:
 * - pushState / replaceState update history.state synchronously.
 * - back() schedules an asynchronous traversal + popstate event (matching real browsers,
 *   which is why calling history.back() synchronously on sheet A unmount followed by
 *   pushState on sheet B mount caused sheet B to receive sheet A's popstate and close).
 */
function createFakeBrowserEnv(initialState = { page: "today" }) {
  const stack = [initialState];
  let index = 0;
  let leftPage = false;
  let backCallCount = 0;
  const listeners = new Set();
  const microtasks = [];
  const asyncTasks = [];

  const dispatchPopState = () => {
    for (const fn of [...listeners]) {
      fn({ state: stack[index] });
    }
  };

  const env = {
    getState: () => stack[index],
    pushState: (state) => {
      stack.splice(index + 1);
      stack.push(state);
      index = stack.length - 1;
    },
    replaceState: (state) => {
      stack[index] = state;
    },
    back: () => {
      backCallCount += 1;
      asyncTasks.push(() => {
        if (index <= 0) {
          leftPage = true;
          return;
        }
        index -= 1;
        dispatchPopState();
      });
    },
    addPopStateListener: (fn) => listeners.add(fn),
    removePopStateListener: (fn) => listeners.delete(fn),
    scheduleMicrotask: (fn) => microtasks.push(fn)
  };

  const flushMicrotasks = () => {
    while (microtasks.length > 0) {
      const fn = microtasks.shift();
      fn();
    }
  };

  const flushAll = () => {
    let guard = 0;
    while (microtasks.length > 0 || asyncTasks.length > 0) {
      guard += 1;
      assert.ok(guard < 50, "Infinite task loop in fake browser env");
      flushMicrotasks();
      if (asyncTasks.length > 0) {
        const task = asyncTasks.shift();
        task();
      }
    }
  };

  const simulateBrowserBack = () => {
    if (index <= 0) {
      leftPage = true;
      return;
    }
    index -= 1;
    dispatchPopState();
  };

  return {
    env,
    flushMicrotasks,
    flushAll,
    simulateBrowserBack,
    snapshot: () => ({
      stack: stack.slice(),
      index,
      currentState: stack[index],
      leftPage,
      backCallCount,
      listenerCount: listeners.size
    })
  };
}

test("hand-over from QuickLog sheet to next sheet keeps next sheet open and leaves no stale history", () => {
  const browser = createFakeBrowserEnv({ page: "today" });
  const historyMgr = createSheetHistory(browser.env);

  let closedA = 0;
  let closedB = 0;

  // Open QuickLogSheet
  const handleA = historyMgr.openSheet(() => {
    closedA += 1;
  });
  assert.equal(browser.snapshot().stack.length, 2);
  assert.equal(browser.snapshot().currentState.page, "today");
  assert.ok(browser.snapshot().currentState[SHEET_STATE_KEY]);

  // Hand-over in same React commit: QuickLog closes, Describe/Search/MenuPicker/Water/Weight opens
  handleA.close();
  const handleB = historyMgr.openSheet(() => {
    closedB += 1;
  });

  // Flush microtasks and any async popstate tasks (old code failed here because back() fired popstate onto sheet B)
  browser.flushAll();

  assert.equal(closedA, 0);
  assert.equal(closedB, 0, "Handed-over sheet must NOT close itself on stale popstate");
  assert.equal(browser.snapshot().backCallCount, 0, "Hand-over should reuse the slot via replaceState");
  assert.equal(browser.snapshot().stack.length, 2);
  assert.equal(browser.snapshot().index, 1);
  assert.equal(browser.snapshot().currentState[SHEET_STATE_KEY], handleB.token);
  assert.equal(browser.snapshot().leftPage, false);

  // Browser Back closes only the open sheet and stays on the page
  browser.simulateBrowserBack();
  assert.equal(closedB, 1);
  assert.equal(browser.snapshot().index, 0);
  assert.deepEqual(browser.snapshot().currentState, { page: "today" });
  assert.equal(browser.snapshot().leftPage, false);

  // React unmount cleanup after popstate must NOT call history.back() or leave the page
  handleB.close();
  browser.flushAll();
  assert.equal(browser.snapshot().backCallCount, 0);
  assert.equal(browser.snapshot().leftPage, false);
  assert.equal(browser.snapshot().listenerCount, 0);
});

test("React StrictMode double-effects on mount and during hand-over stay open without stale history", () => {
  const browser = createFakeBrowserEnv(null);
  const historyMgr = createSheetHistory(browser.env);

  let closedCount = 0;
  const onBack = () => {
    closedCount += 1;
  };

  // StrictMode simulated mount -> unmount -> remount for Sheet A
  const mount1 = historyMgr.openSheet(onBack);
  mount1.close();
  const mount2 = historyMgr.openSheet(onBack);
  browser.flushAll();

  assert.equal(closedCount, 0);
  assert.equal(browser.snapshot().backCallCount, 0);
  assert.equal(browser.snapshot().stack.length, 2);
  assert.equal(browser.snapshot().index, 1);
  assert.equal(browser.snapshot().currentState[SHEET_STATE_KEY], mount2.token);

  // StrictMode during hand-over: Sheet A unmounts, Sheet B mounts -> unmounts -> remounts
  let closedB = 0;
  mount2.close();
  const b1 = historyMgr.openSheet(() => {
    closedB += 1;
  });
  b1.close();
  const b2 = historyMgr.openSheet(() => {
    closedB += 1;
  });
  browser.flushAll();

  assert.equal(closedCount, 0);
  assert.equal(closedB, 0);
  assert.equal(browser.snapshot().backCallCount, 0);
  assert.equal(browser.snapshot().stack.length, 2);
  assert.equal(browser.snapshot().index, 1);
  assert.equal(browser.snapshot().currentState[SHEET_STATE_KEY], b2.token);

  // Closing Sheet B programmatically pops cleanly back to initial state
  b2.close();
  browser.flushAll();
  assert.equal(browser.snapshot().backCallCount, 1);
  assert.equal(browser.snapshot().index, 0);
  assert.equal(browser.snapshot().currentState, null);
  assert.equal(browser.snapshot().leftPage, false);
  assert.equal(browser.snapshot().listenerCount, 0);
});

test("quick taps after history.back() has started still keep the newly opened sheet open", () => {
  const browser = createFakeBrowserEnv({ page: "today" });
  const historyMgr = createSheetHistory(browser.env);

  let closedA = 0;
  let closedB = 0;

  const handleA = historyMgr.openSheet(() => {
    closedA += 1;
  });
  handleA.close();

  // Microtask runs so history.back() is now in flight, BEFORE popstate arrives
  browser.flushMicrotasks();
  assert.equal(browser.snapshot().backCallCount, 1);
  assert.equal(historyMgr.getPendingBackCount(), 1);

  // User quickly taps to open Sheet B while Sheet A's back() is still in flight
  const handleB = historyMgr.openSheet(() => {
    closedB += 1;
  });

  // In-flight popstate arrives
  browser.flushAll();

  assert.equal(closedA, 0);
  assert.equal(closedB, 0, "Sheet B opened during in-flight back() must stay open");
  assert.equal(historyMgr.getPendingBackCount(), 0);
  assert.equal(browser.snapshot().index, 1);
  assert.equal(browser.snapshot().stack.length, 2);
  assert.equal(browser.snapshot().currentState[SHEET_STATE_KEY], handleB.token);

  // Browser Back still closes only Sheet B and never leaves the page
  browser.simulateBrowserBack();
  assert.equal(closedB, 1);
  assert.equal(browser.snapshot().index, 0);
  assert.equal(browser.snapshot().leftPage, false);

  handleB.close();
  browser.flushAll();
  assert.equal(browser.snapshot().leftPage, false);
});

test("nested sheets close one at a time on Browser Back and skip orphaned entries cleanly", () => {
  const browser = createFakeBrowserEnv({ page: "today" });
  const historyMgr = createSheetHistory(browser.env);

  let closedA = 0;
  let closedB = 0;

  const handleA = historyMgr.openSheet(() => {
    closedA += 1;
  });
  const handleB = historyMgr.openSheet(() => {
    closedB += 1;
  });
  assert.equal(browser.snapshot().stack.length, 3);
  assert.equal(browser.snapshot().index, 2);

  // First Back closes only Sheet B
  browser.simulateBrowserBack();
  assert.equal(closedB, 1);
  assert.equal(closedA, 0);
  handleB.close();
  browser.flushAll();
  assert.equal(browser.snapshot().index, 1);
  assert.equal(browser.snapshot().currentState[SHEET_STATE_KEY], handleA.token);

  // Second Back closes Sheet A and stays on page
  browser.simulateBrowserBack();
  assert.equal(closedA, 1);
  handleA.close();
  browser.flushAll();
  assert.equal(browser.snapshot().index, 0);
  assert.equal(browser.snapshot().leftPage, false);

  // Orphaned lower sheet closed before top sheet skips stale entry on teardown
  const h1 = historyMgr.openSheet(() => {});
  const h2 = historyMgr.openSheet(() => {});
  h1.close();
  h2.close();
  browser.flushAll();
  assert.equal(browser.snapshot().index, 0);
  assert.equal(browser.snapshot().leftPage, false);
  assert.equal(browser.snapshot().listenerCount, 0);
});

test("non-browser environment without history API operates cleanly as a no-op", () => {
  const historyMgr = createSheetHistory({ supported: false });
  const handle = historyMgr.openSheet(() => {});
  assert.equal(historyMgr.getActiveCount(), 1);
  handle.close();
  assert.equal(historyMgr.getActiveCount(), 0);
});
