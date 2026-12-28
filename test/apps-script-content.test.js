'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function appsScriptContext() {
  const context = vm.createContext({
    console,
    Utilities: { formatDate: () => '2026-08-16' },
    Session: { getScriptTimeZone: () => 'Asia/Seoul' },
  });
  const source = fs.readFileSync(path.join(__dirname, '..', 'apps-script.gs'), 'utf8');
  vm.runInContext(source, context);
  return context;
}

test('preserves a timetable markdown table through prepared command analysis', () => {
  const context = appsScriptContext();
  const raw = '/공지사항 [학급]\n학급 시간표\n| 교시 | 월 | 화 |\n| --- | --- | --- |\n| 1 | 국어 | 수학 |';
  const command = vm.runInContext(`parseCommand_(${JSON.stringify(raw)})`, context);
  context.__command = command;
  const analysis = vm.runInContext('fallbackAnalysis_(__command)', context);
  assert.equal(analysis.notices.length, 1);
  assert.match(analysis.notices[0].content, /\| 교시 \| 월 \| 화 \|/);
  assert.match(analysis.notices[0].content, /\| 1 \| 국어 \| 수학 \|/);
});

test('does not split a markdown separator row into command blocks', () => {
  const context = appsScriptContext();
  const raw = '/공지사항 [학급]\n시간표\n| 교시 | 월 |\n| --- | --- |\n| 1 | 국어 |';
  context.__raw = raw;
  const blocks = vm.runInContext('splitCommandBlocks_(__raw)', context);
  assert.equal(blocks.length, 1);
});

test('builds and validates a six-digit number plus phone suffix student code', () => {
  const context = appsScriptContext();
  assert.equal(vm.runInContext("makeStudentCode_('1', '010-5555-1234')", context), '011234');
  assert.equal(vm.runInContext("makeStudentCode_('1', '991234')", context), '011234');
  assert.equal(vm.runInContext("makeStudentCode_('12', '010-5555-9876')", context), '129876');
  assert.equal(vm.runInContext("normalizeStudentCode_('01-1234')", context), '011234');
  assert.equal(vm.runInContext("normalizeStudentCode_('11234')", context), '');
  context.__student = { number: 1, personal_code: '011234' };
  assert.equal(vm.runInContext('validStudentCode_(__student)', context), true);
  context.__student.personal_code = '021234';
  assert.equal(vm.runInContext('validStudentCode_(__student)', context), false);
});

test('keeps the personal-code sheet column in text format for leading zeroes', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'apps-script.gs'), 'utf8');
  assert.match(source, /getRange\('D2:D'\)\.setNumberFormat\('@'\)/);
});

test('normalizes scheduled publish times to Korean local minutes', () => {
  const context = appsScriptContext();
  const run = (value) => vm.runInContext(`normalizeDateTime_(${JSON.stringify(value)})`, context);
  assert.equal(run(''), '');
  assert.equal(run('2026-09-18T08:00'), '2026-09-18 08:00');
  assert.equal(run('2026-09-18 8:05'), '2026-09-18 08:05');
  assert.equal(run('2026-09-18'), '2026-09-18 00:00');
  assert.equal(run('2026. 9. 18 오후 1:30:00'), '2026-09-18 13:30');
  assert.equal(run('2026. 9. 18 오전 12:10:00'), '2026-09-18 00:10');
  assert.equal(run('내일 아침'), '9999-12-31 23:59');
});

test('hides a published notice until its scheduled start time', () => {
  const context = appsScriptContext();
  const live = (notice, now) => vm.runInContext(
    `isNoticeLive_(${JSON.stringify(notice)}, ${JSON.stringify(now)})`, context);
  const scheduled = { status: '게시됨', starts_at: '2026-09-18 08:00' };
  assert.equal(live(scheduled, '2026-09-18 07:59'), false);
  assert.equal(live(scheduled, '2026-09-18 08:00'), true);
  assert.equal(live({ status: '게시됨', starts_at: '' }, '2026-09-17 12:00'), true);
  assert.equal(live({ status: '검토대기', starts_at: '2026-09-01 08:00' }, '2026-09-17 12:00'), false);
  assert.equal(live({ status: '게시됨', starts_at: '알 수 없음' }, '2026-09-17 12:00'), false);
});

test('keeps a call on the classroom screen only on the day it was made', () => {
  const context = appsScriptContext();
  const active = (call, today) => vm.runInContext(
    `isCallActive_(${JSON.stringify(call)}, ${JSON.stringify(today)})`, context);
  const call = { status: '호출중', created_at: '2026-09-23T11:20:00+09:00' };
  assert.equal(active(call, '2026-09-23'), true);
  assert.equal(active(call, '2026-09-24'), false);
  assert.equal(active({ status: '전달완료', created_at: '2026-09-23T11:20:00+09:00' }, '2026-09-23'), false);
  assert.equal(active({ status: '취소', created_at: '2026-09-23T11:20:00+09:00' }, '2026-09-23'), false);
  assert.equal(active({ status: '호출중', created_at: '' }, '2026-09-23'), false);
});

test('exposes only display fields of a call, never the student code', () => {
  const context = appsScriptContext();
  const shaped = vm.runInContext(`publicCall_(${JSON.stringify({
    call_id: 'C1', student_id: 'S002', number: '2', caller: '담임T',
    reason: '결석신고서 제출', status: '호출중', created_at: '2026-09-23T11:20:00+09:00',
    acked_at: '', acked_by: '', personal_code: '021234',
  })})`, context);
  assert.deepEqual(Object.keys(shaped).sort(),
    ['ackedAt', 'caller', 'createdAt', 'id', 'number', 'reason', 'status'].sort());
  assert.equal(shaped.number, 2);
  assert.equal(JSON.stringify(shaped).includes('021234'), false);
});

test('picks the Thursday to assign only from Wednesday 07:00 through Thursday', () => {
  const context = appsScriptContext();
  const run = (now) => vm.runInContext(`recyclingTarget_(${JSON.stringify(now)})`, context);
  assert.equal(run('2026-09-29 12:00'), '');
  assert.equal(run('2026-09-30 06:59'), '');
  assert.equal(run('2026-09-30 07:00'), '2026-10-01');
  assert.equal(run('2026-10-01 15:00'), '2026-10-01');
  assert.equal(run('2026-10-02 08:00'), '');
  assert.equal(vm.runInContext("dateAdd_('2026-09-30', 2)", context), '2026-10-02');
  assert.equal(vm.runInContext("dateAdd_('2026-10-01', -1)", context), '2026-09-30');
});

test('assigns recycling in late order, two per week, pushing repeated numbers to later weeks', () => {
  const context = appsScriptContext();
  const late = (id, date, number, extra) => Object.assign(
    { late_id: id, date, number: String(number), student_id: 'S' + String(number).padStart(3, '0'), status: '유효', duty_id: '', created_at: date + 'T08:30:00+09:00' },
    extra || {}
  );
  context.__lates = [
    late('L3', '2026-09-25', 12),
    late('L1', '2026-09-24', 5),
    late('L2', '2026-09-24', 5, { created_at: '2026-09-24T08:31:00+09:00' }),
    late('L4', '2026-09-28', 20),
    late('L5', '2026-09-28', 7, { status: '취소' }),
    late('L6', '2026-09-23', 9, { duty_id: 'R_old' }),
  ];
  context.__duties = [];
  const picks = JSON.parse(vm.runInContext("JSON.stringify(planRecycling_('2026-10-01', __duties, __lates, 2))", context));
  assert.deepEqual(picks.map((pick) => pick.number), [5, 12]);
  assert.deepEqual(picks.map((pick) => pick.late_ids), [['L1'], ['L3']]);
  assert.equal(picks[0].student_id, 'S005');

  // 다음 주: L2(5번 두 번째)와 L4(20번)가 남아 있다.
  context.__lates = context.__lates.map((row) => (row.late_id === 'L1' || row.late_id === 'L3') ? Object.assign({}, row, { duty_id: 'R' }) : row);
  const next = JSON.parse(vm.runInContext("JSON.stringify(planRecycling_('2026-10-08', __duties, __lates, 2))", context));
  assert.deepEqual(next.map((pick) => pick.number), [5, 20]);
});

test('puts last week unfinished recycling duty first', () => {
  const context = appsScriptContext();
  context.__duties = [
    { duty_id: 'R1', duty_date: '2026-10-01', number: '12', student_id: 'S012', late_ids: 'L3', status: '배정' },
    { duty_id: 'R0', duty_date: '2026-10-01', number: '5', student_id: 'S005', late_ids: 'L1', status: '완료' },
    { duty_id: 'R9', duty_date: '2026-10-08', number: '3', student_id: 'S003', late_ids: 'L9', status: '배정' },
  ];
  context.__lates = [
    { late_id: 'L2', date: '2026-09-24', number: '5', student_id: 'S005', status: '유효', duty_id: '', created_at: 'a' },
    { late_id: 'L4', date: '2026-09-28', number: '12', student_id: 'S012', status: '유효', duty_id: '', created_at: 'b' },
  ];
  const picks = JSON.parse(vm.runInContext("JSON.stringify(planRecycling_('2026-10-08', __duties, __lates, 2))", context));
  assert.deepEqual(picks.map((pick) => [pick.number, pick.carried_from]), [[12, 'R1'], [5, '']]);
});

test('writes a "regular helper" recycling notice when nobody was late', () => {
  const context = appsScriptContext();
  context.id_ = () => 'N_TEST';
  context.nextNoticeSortOrder_ = () => 0;
  const empty = vm.runInContext("recyclingNotice_('2026-10-08', [], 'now')", context);
  assert.equal(empty.title, '분리수거 당번');
  assert.equal(empty.content, '10월 8일(목) 분리수거 당번\n당번: 기존 담당');
  assert.equal(empty.ends_at, '2026-10-08');
  assert.equal(empty.notice_date, '2026-10-07');
  const two = vm.runInContext("recyclingNotice_('2026-10-08', [5, 17], 'now')", context);
  assert.equal(two.content, '10월 8일(목) 분리수거 당번\n당번: 5번, 17번');
});

test('projects upcoming Thursdays two at a time, repeats going to later weeks', () => {
  const context = appsScriptContext();
  const late = (id, date, number) => ({ late_id: id, date, number: String(number), student_id: '', status: '유효', duty_id: '', created_at: date });
  context.__lates = [late('L1', '2026-10-05', 5), late('L2', '2026-10-05', 17), late('L3', '2026-10-06', 5), late('L4', '2026-10-06', 9)];
  context.__duties = [{ duty_id: 'R1', duty_date: '2026-10-01', number: '20', student_id: '', late_ids: 'L0', status: '배정' }];
  const plan = JSON.parse(vm.runInContext("JSON.stringify(projectRecycling_('2026-10-08', __duties, __lates, 2, 6))", context));
  assert.deepEqual(plan.map((week) => [week.date, week.numbers.map((n) => n.number + (n.carried ? '*' : ''))]), [
    ['2026-10-08', ['20*', '5']],
    ['2026-10-15', ['17', '5']],
    ['2026-10-22', ['9']],
  ]);
  assert.equal(context.__lates[0].duty_id, '');
});

test('starts the projection at the next Thursday that is not assigned yet', () => {
  const context = appsScriptContext();
  const run = (today, done) => vm.runInContext(`firstOpenThursday_(${JSON.stringify(today)}, ${JSON.stringify(done)})`, context);
  assert.equal(run('2026-10-06', '2026-10-01'), '2026-10-08');
  assert.equal(run('2026-10-07', '2026-10-08'), '2026-10-15');
  assert.equal(run('2026-10-08', ''), '2026-10-08');
  assert.equal(run('2026-10-09', '2026-10-08'), '2026-10-15');
});

/* 시트 대신 메모리 배열을 쓰는 지각·분리수거 환경. */
function lateContext(lates, duties) {
  const context = appsScriptContext();
  const db = {
    lates, duties, audit: [],
    students: [5, 9, 12, 20].map((n) => ({ student_id: 'S0' + n, number: String(n), name: 'x', active: 'TRUE' })),
  };
  let seq = 0;
  Object.assign(context, {
    readObjects_: (key) => db[key].map((row) => Object.assign({}, row)),
    findObject_: (key, field, id) => db[key].find((row) => String(row[field]) === String(id)) || null,
    upsertObject_: (key, field, row) => {
      const at = db[key].findIndex((item) => item[field] === row[field]);
      if (at < 0) db[key].push(Object.assign({}, row)); else db[key][at] = Object.assign({}, row);
    },
    id_: (prefix) => prefix + '2026122900' + (seq += 1),
    today_: () => '2026-12-29',
    isoNow_: () => '2026-12-29T09:00:00+09:00',
    requireLateKey_: (key) => { if (key !== 'ok') throw new Error('지각 체크 비밀번호가 맞지 않습니다.'); },
    ensureLateSheets_: () => {}, ensureWeeklyRecycling_: () => null, applyValidations_: () => {}, audit_: () => {},
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock: () => {} }) },
    SpreadsheetApp: { flush: () => {}, getActiveSpreadsheet: () => ({}) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: () => '2026-12-24' }) },
  });
  const call = (name, ...args) => JSON.parse(vm.runInContext(`JSON.stringify(${name}(${args.map((a) => JSON.stringify(a)).join(',')}))`, context));
  return { db, call };
}
const lateRow = (id, date, number) => ({ late_id: id, date, number: String(number), student_id: 'S0' + number, status: '유효', duty_id: '', created_at: date });
const plannedNumbers = (feed) => feed.schedule.map((week) => week.numbers.map((n) => n.number));

test('lets a planned student finish recycling early and moves the queue up', () => {
  const { db, call } = lateContext([lateRow('L1', '2026-12-21', 5), lateRow('L2', '2026-12-22', 9), lateRow('L3', '2026-12-23', 12)], []);
  const before = call('getLateFeed_', 'ok', '');
  assert.deepEqual(plannedNumbers(before), [[5, 9], [12]]);
  assert.deepEqual(before.schedule[0].numbers.map((n) => n.lateDates), [['2026-12-21'], ['2026-12-22']]);

  call('setEarlyDuty_', { key: 'ok', lateId: before.schedule[0].numbers[1].lateId });
  const after = call('getLateFeed_', 'ok', '');
  assert.deepEqual(plannedNumbers(after), [[5, 12]]);
  assert.deepEqual(after.early.map((row) => [row.number, row.date, row.lateDates]), [[9, '2026-12-29', ['2026-12-22']]]);
  assert.equal(after.duties.length, 0);
  // 수요일 자동 배정에도 다시 뽑히지 않는다.
  assert.deepEqual(call('planRecycling_', '2026-12-31', db.duties, db.lates, 2).map((pick) => pick.number), [5, 12]);
  assert.throws(() => call('setEarlyDuty_', { key: 'ok', lateId: 'L2' }), /이미 당번으로/);

  // 취소하면 원래 순서로 돌아가고 기록 행은 남는다.
  call('setDuty_', { key: 'ok', dutyId: after.early[0].id, done: false });
  const undone = call('getLateFeed_', 'ok', '');
  assert.deepEqual(plannedNumbers(undone), [[5, 9], [12]]);
  assert.equal(undone.early.length, 0);
  assert.equal(db.duties[0].status, '취소');
});

test('carried-over students are completed on their original duty', () => {
  const { db, call } = lateContext([Object.assign(lateRow('L0', '2026-12-18', 20), { duty_id: 'R1' })], [
    { duty_id: 'R1', duty_date: '2026-12-24', number: '20', student_id: 'S020', late_ids: 'L0', status: '배정', carried_from: '', notice_id: '' },
  ]);
  const item = call('getLateFeed_', 'ok', '').schedule[0].numbers[0];
  assert.deepEqual([item.number, item.dutyId, item.lateId], [20, 'R1', '']);
  assert.deepEqual(item.lateDates, ['2026-12-18']);
  call('setDuty_', { key: 'ok', dutyId: item.dutyId, done: true });
  assert.equal(db.duties[0].status, '완료');
  const feed = call('getLateFeed_', 'ok', '');
  assert.deepEqual(feed.schedule, []);
  assert.equal(feed.duties[0].status, '완료');
  assert.deepEqual(feed.duties[0].lateDates, ['2026-12-18']);
});

test('early completion needs the late-check password and a valid record', () => {
  const { call } = lateContext([Object.assign(lateRow('L1', '2026-12-21', 5), { status: '취소' })], []);
  assert.throws(() => call('setEarlyDuty_', { key: 'no', lateId: 'L1' }), /비밀번호/);
  assert.throws(() => call('setEarlyDuty_', { key: 'ok', lateId: 'L1' }), /찾을 수 없어요/);
});
