'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

/* 시트 대신 메모리 표를 끼워 넣은 Apps Script 실행 환경 */
function setup() {
  const tables = {
    students: [
      { student_id: 'S001', number: '1', name: '가', personal_code: '011234', active: 'TRUE' },
      { student_id: 'S002', number: '2', name: '나', personal_code: '025678', active: 'TRUE' },
      { student_id: 'S003', number: '3', name: '다', personal_code: '039999', active: 'FALSE' },
    ],
    vocab: [],
  };
  const context = vm.createContext({
    console,
    Utilities: { formatDate: (d, z, f) => (f === 'yyyy-MM-dd' ? context.day : context.day + 'T09:00:00+09:00') },
    Session: { getScriptTimeZone: () => 'Asia/Seoul' },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() { context.released += 1; } }) },
    SpreadsheetApp: { flush() {} },
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput: (text) => ({ text, setMimeType() { return this; } }) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: () => 'not-a-real-hash' }) },
  });
  context.day = '2026-12-22';
  context.released = 0;
  context.tables = tables;
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'apps-script.gs'), 'utf8'), context);
  vm.runInContext(`
    readObjects_ = (key) => tables[key].map((row) => Object.assign({}, row));
    upsertObject_ = (key, id, object) => {
      const row = Object.fromEntries(Object.entries(object).map(([k, v]) => [k, String(v)]));
      const at = tables[key].findIndex((item) => item[id] === row[id]);
      if (at < 0) tables[key].push(row); else tables[key][at] = row;
    };
    ensureVocabSheet_ = () => {};
    sha256_ = (value) => 'hash:' + value;
  `, context);
  const post = (body) => JSON.parse(context.doPost({ postData: { contents: JSON.stringify(body) } }).text);
  return { context, tables, post };
}

test('vocabLogin accepts only an active student code and does not return a name', () => {
  const { post } = setup();
  assert.deepEqual(post({ action: 'vocabLogin', code: '011234' }), { ok: true, number: 1 });
  for (const code of ['011235', '11234', '', '039999']) assert.equal(post({ action: 'vocabLogin', code }).badCode, true);
});

test('vocabRecord adds up one row per student per day and ignores a resent batch', () => {
  const { context, tables, post } = setup();
  post({ action: 'vocabRecord', code: '011234', batch: 'b1', answered: 10, correct: 8, seconds: 50 });
  assert.equal(post({ action: 'vocabRecord', code: '011234', batch: 'b1', answered: 10, correct: 8, seconds: 50 }).duplicate, true);
  post({ action: 'vocabRecord', code: '011234', batch: 'b2', answered: 5, correct: 99, seconds: 99999 });
  assert.equal(tables.vocab.length, 1);
  assert.deepEqual([tables.vocab[0].answered, tables.vocab[0].correct, tables.vocab[0].seconds], ['15', '13', '350']);
  context.day = '2026-12-23';
  assert.equal(post({ action: 'vocabRecord', code: '011234', batch: 'b2', answered: 5, correct: 5, seconds: 5 }).duplicate, true);
  post({ action: 'vocabRecord', code: '011234', batch: 'b3', answered: 1, correct: 1, seconds: 5 });
  assert.equal(tables.vocab.length, 2);
  assert.equal(JSON.stringify(tables.vocab).includes('011234'), false);
  assert.ok(context.released >= 4);
});

test('vocabRecord rejects unknown codes and empty records', () => {
  const { tables, post } = setup();
  assert.equal(post({ action: 'vocabRecord', code: '990000', batch: 'b', answered: 3 }).badCode, true);
  for (const answered of [0, -5, 'x']) assert.equal(post({ action: 'vocabRecord', code: '011234', batch: 'b', answered }).ok, false);
  assert.equal(tables.vocab.length, 0);
});

test('vocabUsage needs the admin token', () => {
  const { post } = setup();
  const result = post({ action: 'vocabUsage', token: 'wrong' });
  assert.equal(result.ok, false);
  assert.equal(result.usage, undefined);
});

test('summary ranks by answered and keeps students with no use', () => {
  const { context } = setup();
  context.rows = [
    { student_id: 'S002', date: '2026-12-22', answered: '30', correct: '20', seconds: '100', last_at: '2026-12-22T10:00:00+09:00' },
    { student_id: 'S002', date: '2026-12-01', answered: '5', correct: '5', seconds: '20', last_at: '2026-12-01T10:00:00+09:00' },
  ];
  const usage = JSON.parse(vm.runInContext(`JSON.stringify(summarizeVocab_(tables.students.filter(isStudentActive_), rows, '2026-12-16'))`, context));
  assert.deepEqual(usage.map((u) => [u.number, u.answered, u.correct, u.week, u.days]), [[2, 35, 25, 30, 2], [1, 0, 0, 0, 0]]);
  assert.equal(usage[0].lastAt, '2026-12-22T10:00:00+09:00');
});
