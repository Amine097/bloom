import { test } from "node:test";
import assert from "node:assert/strict";
import { notesOf, notesAt, noteCount, setNotes, migrateNotes, firstLine, noteList, mostVisible, clampPage } from "../ui/js/slidenotes-core.js";

test("setNotes writes, updates and removes notes, and drops an empty PDF", () => {
  const all = {};
  assert.equal(setNotes(all, "lec1", 3, ["Troponin rises after 3 h"], "d1"), true);
  assert.deepEqual(all, { lec1: { 3: [{ text: "Troponin rises after 3 h", at: "d1" }] } });
  assert.equal(setNotes(all, "lec1", 3, ["Troponin rises after 3 h", " "], "d2"), false, "nothing to save");
  assert.equal(setNotes(all, "lec1", "3", ["Troponin rises after 3 h", "QT\nlong"], "d2"), true);
  assert.deepEqual(notesAt(all, "lec1", 3), [{ text: "Troponin rises after 3 h", at: "d1" }, { text: "QT\nlong", at: "d2" }]);
  assert.equal(noteCount(all, "lec1"), 2);
  setNotes(all, "lec1", 3, ["", "QT\nlong"], "d3"); // the first one cleared: the second stays
  assert.deepEqual(all, { lec1: { 3: [{ text: "QT\nlong", at: "d2" }] } });
  assert.equal(setNotes(all, "lec1", 3, ["  \n "], "d3"), true);
  assert.deepEqual(all, {});
  assert.equal(setNotes(all, "lec1", 5, [""], "d3"), false);
});

test("migrateNotes (v10) keeps every note, as the first of its slide's list", () => {
  const all = { a: { 2: { text: "old", at: "d1" }, 4: [{ text: "x", at: "d" }, { text: "y", at: "d" }] }, "fiche:f": { 1: { text: "f", at: "d2" } } };
  const want = { a: { 2: [{ text: "old", at: "d1" }], 4: [{ text: "x", at: "d" }, { text: "y", at: "d" }] }, "fiche:f": { 1: [{ text: "f", at: "d2" }] } };
  migrateNotes(all);
  assert.deepEqual(all, want);
  migrateNotes(all);
  assert.deepEqual(all, want, "running it twice changes nothing");
});

test("reading tolerates missing data", () => {
  assert.deepEqual(notesOf(undefined, "a"), {});
  assert.deepEqual(notesAt({}, "a", 1), []);
  assert.equal(noteCount(null, "a"), 0);
  assert.deepEqual(noteList({}, "a"), []);
});

test("noteList is in page order with the first line of each note", () => {
  const all = { a: { 10: [{ text: "\n  Second slide  \nmore", at: "d2" }, { text: "Again", at: "d3" }], 2: [{ text: "First", at: "d1" }] } };
  assert.deepEqual(noteList(all, "a"), [{ page: 2, first: "First", at: "d1" }, { page: 10, first: "Second slide", at: "d2" }, { page: 10, first: "Again", at: "d3" }]);
  assert.equal(firstLine("x".repeat(100), 10), "xxxxxxxxx…");
  assert.equal(firstLine(""), "");
});

test("mostVisible picks the page that shows most, the earlier on a tie", () => {
  const boxes = [{ page: 1, top: 0, bottom: 100 }, { page: 2, top: 110, bottom: 210 }, { page: 3, top: 220, bottom: 320 }];
  assert.equal(mostVisible(boxes, 0, 100), 1);
  assert.equal(mostVisible(boxes, 80, 180), 2);
  assert.equal(mostVisible(boxes, 60, 160), 2); // 40 of page 1, 50 of page 2
  assert.equal(mostVisible(boxes, 50, 160), 1); // 50 and 50: the earlier one
  assert.equal(mostVisible(boxes, 400, 500), 3); // nothing visible: the nearest
  assert.equal(mostVisible([], 0, 100), null);
});

test("clampPage keeps a page inside the document", () => {
  assert.equal(clampPage("12", 31), 12);
  assert.equal(clampPage(0, 31), 1);
  assert.equal(clampPage(99, 31), 31);
  assert.equal(clampPage("abc", 31, 4), 4);
  assert.equal(clampPage(2.6, 31), 3);
});
