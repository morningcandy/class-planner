(() => {
  'use strict';

  const CONFIG = window.CLASS_PLANNER_CONFIG || {};
  const API_URL = CONFIG.apiUrl || '';
  const AUTH_KEY = 'classPlanner.adminToken.v3';
  const LEGACY_KEY = 'classPlanner.schedule.v2';
  const LEGACY_DONE_KEY = 'classPlanner.legacyImported.v3';
  const CLAUDE_URL_KEY = 'classPlanner.claudeBridgeUrl.v1';
  const CLAUDE_ACCESS_KEY = 'classPlanner.claudeBridgeAccessKey.v1';
  const state = {
    token: sessionStorage.getItem(AUTH_KEY) || '',
    plannerItems: [],
    notices: [],
    students: [],
    category: '전체',
    pastDoneOpen: false,
    monthAgendaOpen: false,
    noticeStatus: '검토대기',
    calendarDate: new Date(),
    selectedDate: '',
    loading: false,
    noticeOrderSaving: false,
    noticeOrderDirty: false,
    claudeMessages: [],
    claudeDraft: '',
    claudeFiles: [],
    mealDate: '',
  };

  const $ = (id) => document.getElementById(id);
  const openClaudeBody = () => { const body = $('claudeBody'); if (body) body.open = true; };
  const escapeHtml = (value) => String(value ?? '')
    .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&#039;');

  function today() {
    const date = new Date();
    return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-');
  }

  function datePlus(base, days) {
    const date = new Date(`${base}T00:00:00`);
    date.setDate(date.getDate() + days);
    return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-');
  }

  function dateLabel(value) {
    if (!value) return '날짜 미정';
    const date = new Date(`${value}T00:00:00`);
    if (Number.isNaN(date.getTime())) return value;
    const weekday = ['일', '월', '화', '수', '목', '금', '토'][date.getDay()];
    return `${date.getMonth() + 1}월 ${date.getDate()}일(${weekday})`;
  }

  function categoryClass(category) {
    return category === '학급' ? 'class' : category === '교과' ? 'subject' : 'personal';
  }

  function truthy(value) {
    return value === true || /^(true|1|yes|사용|활성)$/i.test(String(value || ''));
  }

  async function api(action, payload = {}) {
    if (!API_URL) throw new Error('config.js에 Apps Script 주소를 입력해주세요.');
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 90000);
    try {
      const response = await fetch(API_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ action, token: state.token, ...payload }),
        signal: controller.signal,
      });
      if (!response.ok) throw new Error(`서버 응답 오류 (${response.status})`);
      const result = await response.json();
      if (!result || !result.ok) throw new Error(result?.error || '요청을 처리하지 못했습니다.');
      return result;
    } catch (error) {
      if (error?.name === 'AbortError') throw new Error('연결 시간이 초과되었습니다. Apps Script 배포 상태를 확인해주세요.');
      throw error;
    } finally {
      clearTimeout(timeout);
    }
  }

  function showToast(message) {
    const toast = $('toast');
    toast.textContent = message;
    toast.classList.remove('hidden');
    clearTimeout(showToast.timer);
    showToast.timer = setTimeout(() => toast.classList.add('hidden'), 2800);
  }

  function showConnectionError(error) {
    const banner = $('connectionBanner');
    banner.textContent = `구글 시트 연결을 확인해주세요: ${error.message || error}`;
    banner.classList.remove('hidden');
  }

  function clearConnectionError() {
    $('connectionBanner').classList.add('hidden');
  }

  function setClaudeState(label, type = 'pending') {
    const badge = $('claudeState');
    badge.textContent = label;
    badge.className = `ai-state ${type}`;
  }

  function normalizeBridgeUrl(value) {
    const text = String(value || '').trim().replace(/\/+$/, '');
    if (!text) throw new Error('Claude 브리지 서버 주소를 입력해주세요.');
    let url;
    try { url = new URL(text); }
    catch { throw new Error('Claude 브리지 주소 형식을 확인해주세요.'); }
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && /^(localhost|127\.0\.0\.1)$/.test(url.hostname))) {
      throw new Error('배포 서버는 HTTPS 주소를 사용해야 합니다.');
    }
    return url.toString().replace(/\/$/, '');
  }

  function saveBridgeSettings() {
    const url = normalizeBridgeUrl($('claudeBridgeUrl').value);
    const key = $('claudeBridgeKey').value.trim();
    if (key.length < 16) throw new Error('브리지 접속키는 16자 이상으로 입력해주세요.');
    localStorage.setItem(CLAUDE_URL_KEY, url);
    sessionStorage.setItem(CLAUDE_ACCESS_KEY, key);
    return { url, key };
  }

  async function bridgeRequest(pathname, options = {}) {
    const { url, key } = saveBridgeSettings();
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 330000);
    try {
      const response = await fetch(`${url}${pathname}`, {
        method: options.method || 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Bridge-Key': key },
        body: options.body ? JSON.stringify(options.body) : undefined,
        signal: controller.signal,
      });
      let result;
      try { result = await response.json(); }
      catch { throw new Error(`Claude 브리지 응답을 읽지 못했습니다. (${response.status})`); }
      if (!response.ok || !result.ok) throw new Error(result.error || `Claude 브리지 오류 (${response.status})`);
      return result;
    } catch (error) {
      if (error?.name === 'AbortError') throw new Error('Claude 응답이 5분 안에 끝나지 않았습니다. 첨부파일 수나 크기를 줄여 다시 시도해주세요.');
      throw error;
    } finally {
      clearTimeout(timeout);
    }
  }

  function renderClaudeFiles() {
    const box = $('claudeFileList');
    box.classList.toggle('hidden', !state.claudeFiles.length);
    box.innerHTML = state.claudeFiles.map((file, index) => `<span class="attachment-file">${escapeHtml(file.name)} · ${(file.size / 1024 / 1024).toFixed(1)}MB<button type="button" data-remove-file="${index}" aria-label="첨부 삭제">×</button></span>`).join('');
  }

  function filePayload(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve({ name: file.name, type: file.type, data: String(reader.result || '').split(',')[1] || '' });
      reader.onerror = () => reject(new Error(`${file.name} 파일을 읽지 못했습니다.`));
      reader.readAsDataURL(file);
    });
  }

  function renderClaudeMessages(thinking = false) {
    const messages = state.claudeMessages.length ? state.claudeMessages : [{
      role: 'assistant',
      content: '전달사항이나 쿨메신저 내용을 붙여넣고 원하는 정리 방법을 말씀해주세요. 결과를 확인한 뒤 알림장에 반영할 수 있습니다.',
    }];
    const rows = messages.map((message) => {
      const assistant = message.role === 'assistant';
      return `<article class="claude-message ${assistant ? 'assistant' : 'user'}">
        <div class="message-avatar">${assistant ? 'C' : '나'}</div>
        <div><strong>${assistant ? 'Claude' : '교사'}</strong><p>${escapeHtml(message.content)}</p></div>
      </article>`;
    });
    if (thinking) rows.push(`<article class="claude-message assistant thinking"><div class="message-avatar">C</div><div><strong>Claude</strong><p class="thinking-dots">내용을 정리하고 있습니다</p></div></article>`);
    const box = $('claudeMessages');
    box.innerHTML = rows.join('');
    box.scrollTop = box.scrollHeight;
  }

  function resetClaudeChat() {
    state.claudeMessages = [];
    state.claudeDraft = '';
    state.claudeFiles = [];
    $('claudePrompt').value = '';
    $('claudeFiles').value = '';
    $('claudeApplyText').value = '';
    $('claudeDraft').classList.add('hidden');
    $('claudeApplyResult').classList.add('hidden');
    renderClaudeFiles();
    renderClaudeMessages();
  }

  async function ingestText(rawText, button, resultBox, action = 'ingest') {
    if (!rawText) throw new Error('반영할 내용을 입력해주세요.');
    const idleLabel = button.textContent;
    button.disabled = true;
    button.textContent = '반영 중…';
    try {
      const result = await api(action, { rawText });
      resultBox.className = `result-message${result.warning ? ' warning' : ''}`;
      resultBox.textContent = `개인 알림장 ${result.plannerItems.length}건, 공지 검토함 ${result.notices.length}건을 만들었습니다.${result.warning ? ` ${result.warning}` : ''}`;
      await loadAdminData();
      if (result.notices.length) {
        $('reviewFold').open = true;
        $('reviewPanel').scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
      return result;
    } finally {
      button.disabled = false;
      button.textContent = idleLabel;
    }
  }

  async function loadAdminData() {
    const draftOrder = state.noticeOrderDirty
      ? { status: state.noticeStatus, ids: visibleNotices().map((notice) => notice.notice_id) }
      : null;
    const data = await api('adminLoad');
    state.plannerItems = Array.isArray(data.plannerItems) ? data.plannerItems : [];
    state.notices = Array.isArray(data.notices) ? data.notices : [];
    state.students = Array.isArray(data.students) ? data.students : [];
    if (draftOrder) {
      const byId = new Map(state.notices.map((notice) => [String(notice.notice_id), notice]));
      draftOrder.ids.forEach((id, index) => {
        const notice = byId.get(String(id));
        if (notice && notice.status === draftOrder.status) notice.sort_order = (index + 1) * 10;
      });
    }
    $('updatedAt').textContent = `마지막 동기화 ${new Date(data.updatedAt || Date.now()).toLocaleString('ko-KR')}`;
    /* 호출 패널(call-panel.js)은 이 이벤트로만 명단과 오늘 호출을 받는다. */
    document.dispatchEvent(new CustomEvent('planner:data', {
      detail: {
        students: state.students,
        calls: Array.isArray(data.calls) ? data.calls : [],
        boardReady: !!data.boardReady,
      },
    }));
    clearConnectionError();
    renderAll();
    setNoticeOrderStatus(draftOrder ? '변경된 순서가 아직 저장되지 않았습니다.' : '순서를 변경할 수 있습니다.', draftOrder ? 'pending' : '');
    detectLegacySchedule();
  }

  function legacySchedule() {
    if (localStorage.getItem(LEGACY_DONE_KEY)) return [];
    try {
      const value = JSON.parse(localStorage.getItem(LEGACY_KEY) || '[]');
      return Array.isArray(value) ? value.filter((item) => item && item.title) : [];
    } catch { return []; }
  }

  function detectLegacySchedule() {
    const items = legacySchedule();
    $('legacyBanner').classList.toggle('hidden', !items.length);
    $('legacyMessage').textContent = items.length ? `이 브라우저에 예전 개인 알림장 일정 ${items.length}건이 남아 있습니다.` : '';
  }

  async function unlock(token) {
    state.token = token;
    $('authMessage').textContent = '구글 시트에 연결하는 중…';
    try {
      await loadAdminData();
      sessionStorage.setItem(AUTH_KEY, token);
      $('authScreen').classList.add('hidden');
      $('app').classList.remove('hidden');
      layoutNowPanel();
      $('authMessage').textContent = '';
    } catch (error) {
      state.token = '';
      sessionStorage.removeItem(AUTH_KEY);
      $('authMessage').textContent = error.message;
    }
  }

  function lock() {
    state.token = '';
    sessionStorage.removeItem(AUTH_KEY);
    $('tokenInput').value = '';
    $('app').classList.add('hidden');
    $('authScreen').classList.remove('hidden');
    $('tokenInput').focus();
  }

  function renderSummary() {
    const now = today();
    const weekEnd = datePlus(now, 7);
    const active = state.plannerItems.filter((item) => item.status !== '완료');
    $('dueCount').textContent = active.filter((item) => item.due_date && item.due_date <= now).length;
    $('weekCount').textContent = active.filter((item) => {
      const date = item.date || item.due_date;
      return date && date >= now && date <= weekEnd;
    }).length;
    $('reviewCount').textContent = state.notices.filter((notice) => notice.status === '검토대기').length;
    $('publishedCount').textContent = state.notices.filter((notice) => notice.status === '게시됨').length;
    $('reviewBadge').textContent = state.notices.filter((notice) => notice.status === '검토대기').length;
  }

  function targetNames(notice) {
    if (notice.scope === '학급전체') return '학급 전체';
    const ids = String(notice.target_student_ids || '').split(',').map((id) => id.trim()).filter(Boolean);
    const names = ids.map((id) => state.students.find((student) => String(student.student_id) === id))
      .filter(Boolean).map((student) => `${student.number}번 ${student.name}`);
    return names.length ? names.join(', ') : '대상 학생 확인 필요';
  }

  function noticeSortValue(notice) {
    const raw = String(notice?.sort_order ?? '').trim();
    if (!raw) return null;
    const value = Number(raw);
    return Number.isFinite(value) ? value : null;
  }

  function compareNoticeOrder(a, b) {
    const aOrder = noticeSortValue(a);
    const bOrder = noticeSortValue(b);
    if (aOrder !== null && bOrder !== null && aOrder !== bOrder) return aOrder - bOrder;
    if (aOrder !== null && bOrder === null) return -1;
    if (aOrder === null && bOrder !== null) return 1;
    return String(b.created_at || '').localeCompare(String(a.created_at || ''))
      || String(a.notice_id || '').localeCompare(String(b.notice_id || ''));
  }

  function visibleNotices() {
    return state.notices
      .filter((notice) => notice.status === state.noticeStatus)
      .sort(compareNoticeOrder);
  }

  function noticeCard(notice, index, total) {
    const classes = ['notice-row'];
    if (notice.scope === '학생개별') classes.push('personal');
    if (notice.status === '게시됨') classes.push('published');
    const mainDate = notice.notice_type === '할일' ? notice.due_date : notice.notice_date;
    const statusActions = notice.status === '검토대기'
      ? `<button class="hold" data-notice-action="hold" data-id="${escapeHtml(notice.notice_id)}">보류</button><button class="publish" data-notice-action="publish" data-id="${escapeHtml(notice.notice_id)}">게시하기</button>`
      : notice.status === '게시됨'
        ? `<button data-notice-action="close" data-id="${escapeHtml(notice.notice_id)}">게시 종료</button>`
        : `<button data-notice-action="review" data-id="${escapeHtml(notice.notice_id)}">다시 검토</button>`;
    // 게시됨은 '게시 종료'가 같은 일을 하므로 검토대기·보류에만 삭제를 둔다.
    const deleteAction = notice.status === '게시됨'
      ? ''
      : `<button class="danger" data-notice-action="delete" data-id="${escapeHtml(notice.notice_id)}">삭제</button>`;
    return `
      <article class="${classes.join(' ')}">
        <div class="row-top">
          <div>
            <h3 class="row-title">${escapeHtml(notice.title)}</h3>
            <p class="row-note">${escapeHtml(notice.content || '')}</p>
            <div class="row-meta">
              <span class="tag ${notice.scope === '학생개별' ? 'personal' : 'class'}">${escapeHtml(targetNames(notice))}</span>
              <span class="tag">${escapeHtml(notice.notice_type || '공지')}</span>
              ${truthy(notice.urgent) ? '<span class="tag urgent">중요</span>' : ''}
              <span class="tag">${escapeHtml(notice.status)}</span>
            </div>
          </div>
          <span class="date-label">${escapeHtml(dateLabel(mainDate))}</span>
        </div>
        <div class="row-bottom">
          <span class="muted hint-sm">학생 화면에는 ‘게시됨’ 상태만 표시됩니다.</span>
          <span class="spacer"></span>
          <div class="row-actions">
            <span class="order-number" aria-label="현재 순서">${index + 1}번째</span>
            <button class="order-button" data-notice-action="move-up" data-id="${escapeHtml(notice.notice_id)}" ${index === 0 || state.noticeOrderSaving ? 'disabled' : ''} aria-label="${escapeHtml(notice.title)} 위로 이동">↑ 위로</button>
            <button class="order-button" data-notice-action="move-down" data-id="${escapeHtml(notice.notice_id)}" ${index === total - 1 || state.noticeOrderSaving ? 'disabled' : ''} aria-label="${escapeHtml(notice.title)} 아래로 이동">↓ 아래로</button>
            <button data-notice-action="edit" data-id="${escapeHtml(notice.notice_id)}">수정</button>
            ${statusActions}
            ${deleteAction}
          </div>
        </div>
      </article>`;
  }

  function renderNotices() {
    const list = visibleNotices();
    $('noticeList').innerHTML = list.length
      ? list.map((notice, index) => noticeCard(notice, index, list.length)).join('')
      : `<div class="empty-state">${escapeHtml(state.noticeStatus)} 상태의 공지가 없습니다.</div>`;
    syncNoticeOrderControls();
  }

  function setNoticeOrderStatus(message, tone = '') {
    const status = $('noticeOrderStatus');
    status.textContent = message;
    status.className = `notice-order-status ${tone}`.trim();
  }

  function syncNoticeOrderControls() {
    const button = $('saveNoticeOrderBtn');
    button.disabled = !state.noticeOrderDirty || state.noticeOrderSaving;
    button.textContent = state.noticeOrderSaving ? '저장 중…' : '순서 저장';
  }

  function requireSavedNoticeOrder() {
    if (!state.noticeOrderDirty) return true;
    setNoticeOrderStatus('먼저 ‘순서 저장’을 눌러주세요.', 'error');
    showToast('변경한 공지 순서를 먼저 저장해주세요.');
    $('saveNoticeOrderBtn').focus();
    return false;
  }

  async function saveNoticeOrder() {
    if (!state.noticeOrderDirty || state.noticeOrderSaving) return;
    const noticeIds = visibleNotices().map((notice) => notice.notice_id);
    if (noticeIds.length < 2) {
      state.noticeOrderDirty = false;
      syncNoticeOrderControls();
      return setNoticeOrderStatus('저장할 순서 변경이 없습니다.');
    }
    state.noticeOrderSaving = true;
    renderNotices();
    setNoticeOrderStatus('Google Sheets에 순서를 저장하는 중입니다…', 'saving');
    try {
      await api('reorderNotices', { noticeIds });
      state.noticeOrderDirty = false;
      const published = state.noticeStatus === '게시됨';
      setNoticeOrderStatus(published ? '저장되었습니다. 학급 알림장에 같은 순서가 반영됩니다.' : '순서가 저장되었습니다.', 'saved');
      showToast(published ? '순서를 저장해 학급 알림장에 반영했습니다.' : '공지 순서를 Google Sheets에 저장했습니다.');
    } catch (error) {
      setNoticeOrderStatus('순서 저장에 실패했습니다. 다시 시도해주세요.', 'error');
      showToast(error.message);
      await loadAdminData().catch(() => {});
    } finally {
      state.noticeOrderSaving = false;
      renderNotices();
    }
  }

  function moveNotice(noticeId, direction) {
    if (state.noticeOrderSaving) return;
    const list = visibleNotices();
    const from = list.findIndex((notice) => String(notice.notice_id) === String(noticeId));
    const to = from + direction;
    if (from < 0 || to < 0 || to >= list.length) return;
    [list[from], list[to]] = [list[to], list[from]];
    list.forEach((notice, index) => { notice.sort_order = (index + 1) * 10; });
    state.noticeOrderDirty = true;
    renderNotices();
    setNoticeOrderStatus('변경된 순서가 아직 저장되지 않았습니다.', 'pending');
  }

  /* 완료 항목은 접어서 한 줄로만 보여준다. 메모·태그는 수정 화면에서 확인. */
  function plannerCard(item, compact = false) {
    const date = item.due_date || item.date;
    const isDone = item.status === '완료';
    const linked = String(item.linked_notice_ids || '').trim();
    const body = compact
      ? `<h3 class="row-title">${escapeHtml(item.title)}</h3>`
      : `<h3 class="row-title">${escapeHtml(item.title)}</h3>
          ${item.note ? `<p class="row-note">${escapeHtml(item.note)}</p>` : ''}
          <div class="row-meta">
            <span class="tag ${categoryClass(item.category)}">${escapeHtml(item.category)}</span>
            <span class="tag">${escapeHtml(item.item_type || '업무')}</span>
            ${item.priority === '높음' ? '<span class="tag urgent">중요</span>' : ''}
            ${linked ? '<span class="tag class">학급 공지 연결</span>' : ''}
            <span class="tag">${escapeHtml(item.status || '진행')}</span>
          </div>`;
    return `
      <article class="planner-row ${isDone ? 'done' : ''} ${compact ? 'compact' : ''}">
        <input class="complete-check" type="checkbox" data-item-action="toggle" data-id="${escapeHtml(item.item_id)}" ${isDone ? 'checked' : ''} aria-label="완료">
        <div>${body}</div>
        <div class="row-actions">
          <span class="date-label">${escapeHtml(dateLabel(date))}</span>
          <button data-item-action="edit" data-id="${escapeHtml(item.item_id)}">수정</button>
          <button class="danger" data-item-action="delete" data-id="${escapeHtml(item.item_id)}">삭제</button>
        </div>
      </article>`;
  }

  /* 완료 표시를 누르면 Apps Script가 updated_at을 그때 시각으로 갱신한다.
     그래서 완료한 날짜는 updated_at 앞 10자로 판단한다. */
  function completedDate(item) {
    return String(item.updated_at || '').slice(0, 10);
  }

  function renderPlanner() {
    const items = state.plannerItems
      .filter((item) => state.category === '전체' || item.category === state.category);
    const byDueDate = (a, b) => String(a.due_date || a.date || '9999').localeCompare(String(b.due_date || b.date || '9999'));
    const byRecent = (a, b) => String(b.updated_at || '').localeCompare(String(a.updated_at || ''));

    const active = items.filter((item) => item.status !== '완료').sort(byDueDate);
    const done = items.filter((item) => item.status === '완료');
    const doneToday = done.filter((item) => completedDate(item) === today()).sort(byRecent);
    const donePast = done.filter((item) => completedDate(item) !== today()).sort(byRecent);

    const openRows = active.map((item) => plannerCard(item)).join('')
      + doneToday.map((item) => plannerCard(item, true)).join('');
    const pastRows = donePast.length
      ? `<details class="past-done"${state.pastDoneOpen ? ' open' : ''} id="pastDone">
          <summary>지난 확인사항 <span class="count-pill">${donePast.length}</span></summary>
          <div class="stack">${donePast.map((item) => plannerCard(item, true)).join('')}</div>
        </details>`
      : '';

    $('plannerList').innerHTML = (openRows || pastRows)
      ? openRows + pastRows
      : '<div class="empty-state">이 분류에 등록된 일정이 없습니다.</div>';
  }

  function schoolEntriesOn(date) {
    const entries = [];
    if (typeof calendarEvents !== 'undefined') {
      calendarEvents.filter((event) => event.date === date).forEach((event) => entries.push({ type: '학사', title: event.title }));
    }
    if (typeof holidays !== 'undefined') {
      holidays.filter((event) => event.date === date).forEach((event) => entries.push({ type: '휴일', title: event.title }));
    }
    return entries;
  }

  function rangeFor(date, sourceName) {
    const source = sourceName === 'special'
      ? (typeof specialRanges !== 'undefined' ? specialRanges : [])
      : (typeof vacationRanges !== 'undefined' ? vacationRanges : []);
    return source.find((range) => date >= range.start && date <= range.end) || null;
  }

  function calendarEntriesOn(date) {
    // 달력은 학사일정 전용이다. 개인 알림장 항목은 별도 요청이 있기 전까지 합치지 않는다.
    const special = rangeFor(date, 'special');
    const vacation = rangeFor(date, 'vacation');
    return schoolEntriesOn(date).concat(
      special ? [{ type: '학교', title: special.title, end: special.end }] : [],
      vacation ? [{ type: '학교', title: vacation.title, end: vacation.end }] : [],
    );
  }

  function calendarEntryClass(type) {
    if (type === '학사') return 'subject';
    return 'school';
  }

  /* 달력 아래 관련 앱. 학급 알림장 data.js의 bookingLinks·studyLinks를 그대로 읽어
     링크를 한 곳(class-notice/data.js)에서만 고치면 두 화면에 같이 반영된다. */
  function renderLinkList(holderId, list) {
    const links = Array.isArray(list) ? list.filter((link) => /^https?:\/\//.test(String(link.url || ''))) : [];
    $(holderId).innerHTML = links.length
      ? links.map((link) => `
        <a class="link-card" href="${escapeHtml(link.url)}" target="_blank" rel="noopener noreferrer">
          <span class="link-emoji" aria-hidden="true">${escapeHtml(link.emoji || '🔗')}</span>
          <span class="link-text"><span class="link-name">${escapeHtml(link.name || '')}</span><span class="link-desc">${escapeHtml(link.desc || '')}</span></span>
          <span class="link-arrow" aria-hidden="true">↗</span>
        </a>`).join('')
      : '<div class="empty-state small">등록된 링크가 없습니다.</div>';
  }

  /* 교사 화면에서는 예약실 대신 관리자 페이지로 연결한다. 학생이 보는 data.js에는 관리자 주소를 넣지 않으려고
     여기서만 학생용 주소 → 관리자 주소로 바꿔 끼운다. */
  const BOOKING_ADMIN_LINKS = {
    'https://sandam-app.vercel.app/': { name: '학부모 상담 예약실 관리자', desc: '학부모 상담 예약 관리', url: 'https://sandam-app.vercel.app/admin' },
    'https://student-counsel.vercel.app/': { name: '학생 상담 예약 관리자', desc: '학생 상담 예약 관리', url: 'https://student-counsel.vercel.app/admin.html' },
  };

  function renderRelatedLinks() {
    const booking = typeof bookingLinks !== 'undefined' && Array.isArray(bookingLinks) ? bookingLinks : [];
    // 생기부 기재 링크(recordLinks)는 예약링크 맨 위에 붙인다. 교사는 학생 공개(opensAt) 전에도 미리 보고, 마감일이 지나면 숨긴다.
    const now = today();
    const records = (typeof recordLinks !== 'undefined' && Array.isArray(recordLinks) ? recordLinks : [])
      .filter((link) => !link.closesAt || link.closesAt >= now)
      .map((link) => ({ ...link, desc: link.opensAt ? `${link.desc || ''} · 학생 공개 ${Number(link.opensAt.slice(5, 7))}/${Number(link.opensAt.slice(8, 10))} ${link.opensAt.slice(11)}` : link.desc }));
    renderLinkList('plannerBookingLinks', records.concat(booking.map((link) => ({ ...link, ...(BOOKING_ADMIN_LINKS[link.url] || {}) }))));
    renderLinkList('plannerStudyLinks', typeof studyLinks !== 'undefined' ? studyLinks : []);
    // 학급 활동 링크(activityLinks, 패들렛 등)는 관련 앱 맨 위. 마감일이 지나 남은 게 없으면 묶음째 숨긴다.
    const activities = (typeof activityLinks !== 'undefined' && Array.isArray(activityLinks) ? activityLinks : [])
      .filter((link) => !link.closesAt || link.closesAt >= now);
    const activityGroup = $('plannerActivityGroup');
    if (activityGroup) activityGroup.hidden = !activities.length;
    if (activities.length) renderLinkList('plannerActivityLinks', activities);
  }

  function renderCalendar() {
    const base = state.calendarDate;
    const year = base.getFullYear();
    const month = base.getMonth();
    $('calendarTitle').textContent = `${year}년 ${month + 1}월`;
    const headers = ['일', '월', '화', '수', '목', '금', '토'].map((day) => `<div class="cal-dow">${day}</div>`).join('');
    const firstDay = new Date(year, month, 1).getDay();
    const lastDay = new Date(year, month + 1, 0).getDate();
    let cells = '';
    for (let i = 0; i < firstDay; i += 1) cells += '<div class="cal-cell blank"></div>';
    for (let day = 1; day <= lastDay; day += 1) {
      const date = [year, String(month + 1).padStart(2, '0'), String(day).padStart(2, '0')].join('-');
      const weekday = new Date(year, month, day).getDay();
      const classes = ['cal-cell'];
      const schoolEntries = schoolEntriesOn(date);
      const special = rangeFor(date, 'special');
      const vacation = rangeFor(date, 'vacation');
      const entries = calendarEntriesOn(date);
      if (date === today()) classes.push('today');
      if (date < today()) classes.push('past');
      if (date === state.selectedDate) classes.push('selected');
      if (schoolEntries.length) classes.push('school');
      if (special?.type === 'exam') classes.push('exam');
      if (special?.type === 'prep') classes.push('prep');
      if (vacation) classes.push('vacation');
      if (weekday === 0) classes.push('sunday');
      if (weekday === 6) classes.push('saturday');
      const previews = entries.slice(0, 2).map((entry) =>
        `<span class="cal-entry ${calendarEntryClass(entry.type)}">${escapeHtml(entry.title)}</span>`
      ).join('');
      const more = entries.length > 2 ? `<span class="cal-more">+${entries.length - 2}개</span>` : '';
      const label = entries.length ? `${date}: ${entries.map((entry) => entry.title).join(', ')}` : date;
      cells += `<button type="button" class="${classes.join(' ')}" data-calendar-date="${date}" aria-label="${escapeHtml(label)}"><span class="cal-day-number">${day}</span><span class="cal-entry-list">${previews}${more}</span></button>`;
    }
    $('calendarGrid').innerHTML = headers + cells;
    if (state.selectedDate) renderCalendarDetail(state.selectedDate);
    else renderMonthAgenda(year, month);
  }

  function renderCalendarDetail(date) {
    const list = calendarEntriesOn(date);
    $('calendarDetail').innerHTML = list.length
      ? `<strong>${escapeHtml(dateLabel(date))}</strong><br>${list.map((item) => `· [${escapeHtml(item.type)}] ${escapeHtml(item.title)}`).join('<br>')}`
      : `<strong>${escapeHtml(dateLabel(date))}</strong><br>등록된 학사일정이 없습니다.`;
  }

  function renderMonthAgenda(year, month) {
    const lastDay = new Date(year, month + 1, 0).getDate();
    const rows = [];
    const seenRanges = new Set();
    for (let day = 1; day <= lastDay; day += 1) {
      const date = [year, String(month + 1).padStart(2, '0'), String(day).padStart(2, '0')].join('-');
      calendarEntriesOn(date).forEach((entry) => {
        const rangeKey = entry.type === '학교' ? `${entry.type}:${entry.title}` : '';
        if (rangeKey && seenRanges.has(rangeKey)) return;
        if (rangeKey) seenRanges.add(rangeKey);
        rows.push({ date, ...entry });
      });
    }
    const now = today();
    $('calendarDetail').innerHTML = rows.length
      ? `<details class="month-agenda-box"${state.monthAgendaOpen ? ' open' : ''} id="monthAgenda"><summary>이번 달 학사일정 <span class="agenda-count">${rows.length}건</span></summary><div class="month-agenda">${rows.map((entry) => {
        // 기간 일정은 마지막 날이 지나야 끝난 것으로 본다.
        const done = (entry.end || entry.date) < now;
        return `<div class="${done ? 'done' : ''}"><time>${escapeHtml(dateLabel(entry.date))}</time><span class="tag ${calendarEntryClass(entry.type)}">${escapeHtml(entry.type)}</span><span>${escapeHtml(entry.title)}</span></div>`;
      }).join('')}</div></details>`
      : '<strong>이번 달 학사일정</strong><br>등록된 학사일정이 없습니다.';
  }

  /* ── 지금 이 시간: 시정표 · 내 시간표 ──────────────────────────────
     시정표(BELL)와 내 시간표(MY_TIMETABLE)는 index.html 사이드 패널과
     같은 값을 쓴다. 한쪽만 고치면 화면이 어긋나므로 함께 수정할 것. */
  const BELL = [
    { label: '아침조회', start: '08:00', end: '08:10', kind: 'homeroom' },
    { label: '1교시', start: '08:20', end: '09:10', kind: 'period', period: 1 },
    { label: '2교시', start: '09:20', end: '10:10', kind: 'period', period: 2 },
    { label: '3교시', start: '10:20', end: '11:10', kind: 'period', period: 3 },
    { label: '4교시', start: '11:20', end: '12:10', kind: 'period', period: 4 },
    { label: '점심시간', start: '12:10', end: '13:10', kind: 'lunch' },
    { label: '5교시', start: '13:10', end: '14:00', kind: 'period', period: 5 },
    { label: '6교시', start: '14:10', end: '15:00', kind: 'period', period: 6 },
    { label: '7교시', start: '15:10', end: '16:00', kind: 'period', period: 7 },
  ];

  /* 학교가 시정표를 따로 내려주는 날. 단축 수업·행사가 있으면 교시 시각이
     통째로 달라지므로 그날 표를 그대로 적어 둔다. 날짜를 여기 넣으면
     NOW 카드와 시정표 패널이 함께 그날 시각으로 바뀐다. */
  const SPECIAL_BELLS = {
    '2026-08-31': {
      note: '환경미화 · 오후 수업 35분',
      slots: [
        { label: '아침조회', start: '08:00', end: '08:10', kind: 'homeroom' },
        { label: '1교시', start: '08:20', end: '09:10', kind: 'period', period: 1 },
        { label: '2교시', start: '09:20', end: '10:10', kind: 'period', period: 2 },
        { label: '3교시', start: '10:20', end: '11:10', kind: 'period', period: 3 },
        { label: '4교시', start: '11:20', end: '12:10', kind: 'period', period: 4 },
        { label: '점심시간', start: '12:10', end: '13:10', kind: 'lunch' },
        { label: '5교시', start: '13:10', end: '13:45', kind: 'period', period: 5 },
        { label: '6교시', start: '13:55', end: '14:30', kind: 'period', period: 6 },
        { label: '7교시', start: '14:40', end: '15:15', kind: 'period', period: 7 },
        { label: '환경미화', start: '15:15', end: '16:00', kind: 'event' },
      ],
    },
    /* 9월 전국연합학력평가 · 대수능모의평가. 시험 교시와 감독 시수(수업시수)
       경계가 달라서 감독 배정 단위로 끊어 둔다. 각 칸은 감독표(9.2) 1·2학년
       열 기준이고, 감독이 없는 칸도 남겨야 다음 감독 시각이 제대로 뜬다. */
    '2026-09-02': {
      note: '9월 모의고사 · 감독 5시수(1·3·6·7·8)',
      slots: [
        { label: '1교시 · 204호 감독 (시수 1A)', start: '08:35', end: '09:10', kind: 'event' },
        { label: '1교시 · 감독 없음 (시수 2)', start: '09:10', end: '10:00', kind: 'event' },
        { label: '2교시 · 306호 감독 (시수 3)', start: '10:25', end: '11:20', kind: 'event' },
        { label: '2교시 · 감독 없음 (시수 4)', start: '11:20', end: '12:10', kind: 'event' },
        { label: '점심시간', start: '12:10', end: '13:15', kind: 'lunch' },
        { label: '3교시 · 감독 없음 (시수 5)', start: '13:15', end: '14:10', kind: 'event' },
        { label: '3교시 · 202호 감독 (시수 1B)', start: '14:10', end: '14:30', kind: 'event' },
        { label: '4교시 · 203호 감독 (시수 6)', start: '14:45', end: '15:40', kind: 'event' },
        { label: '4교시 · 203호 감독 (시수 7)', start: '15:40', end: '16:30', kind: 'event' },
        { label: '4교시 · 203호 감독 (시수 8)', start: '16:30', end: '17:10', kind: 'event' },
      ],
    },
    /* 10월 전국연합학력평가(1·2·3학년). 감독표(10.20) 기준. 1·2교시는 3학년 열
       (308·306호)이고 시각은 1·2학년 열과 같다. 4교시는 2학년 열(203호) 시각. */
    '2026-10-20': {
      note: '10월 모의고사 · 감독 6시수(1A·2·3·1B·7·8)',
      slots: [
        { label: '1교시 · 308호 감독 (시수 1A)', start: '08:35', end: '09:10', kind: 'event' },
        { label: '1교시 · 308호 감독 (시수 2)', start: '09:10', end: '10:00', kind: 'event' },
        { label: '2교시 · 306호 감독 (시수 3)', start: '10:25', end: '11:20', kind: 'event' },
        { label: '2교시 · 감독 없음 (시수 4)', start: '11:20', end: '12:10', kind: 'event' },
        { label: '점심시간', start: '12:10', end: '13:15', kind: 'lunch' },
        { label: '3교시 · 감독 없음 (시수 5)', start: '13:15', end: '14:10', kind: 'event' },
        { label: '3교시 · 208호 감독 (시수 1B)', start: '14:10', end: '14:30', kind: 'event' },
        { label: '4교시 · 감독 없음 (시수 6)', start: '14:45', end: '15:40', kind: 'event' },
        { label: '4교시 · 203호 감독 (시수 7)', start: '15:40', end: '16:30', kind: 'event' },
        { label: '4교시 · 203호 감독 (시수 8)', start: '16:30', end: '17:10', kind: 'event' },
      ],
    },
    '2026-09-03': {
      note: '클래식 공연 · 1~4교시 40분',
      slots: [
        { label: '아침조회', start: '08:00', end: '08:10', kind: 'homeroom' },
        { label: '클래식 공연', start: '08:20', end: '09:10', kind: 'event' },
        { label: '1교시', start: '09:20', end: '10:00', kind: 'period', period: 1 },
        { label: '2교시', start: '10:05', end: '10:45', kind: 'period', period: 2 },
        { label: '3교시', start: '10:50', end: '11:30', kind: 'period', period: 3 },
        { label: '4교시', start: '11:35', end: '12:15', kind: 'period', period: 4 },
        { label: '점심시간', start: '12:15', end: '13:10', kind: 'lunch' },
        { label: '5교시', start: '13:10', end: '14:00', kind: 'period', period: 5 },
        { label: '6교시', start: '14:10', end: '15:00', kind: 'period', period: 6 },
        { label: '7교시', start: '15:10', end: '16:00', kind: 'period', period: 7 },
      ],
    },
  };

  /* 고사 기간은 examSchedules(../class-notice/data.js, 고사 시간표 패널과 같은 원본)의
     그날 교시를 시정표로 쓰고, 오후에는 연수 계획(training-schedule.js)을 잇는다.
     시험 시각이 바뀌면 data.js만 고치면 NOW 카드와 시정표 패널이 함께 따라온다. */
  function examBellFor(dateStr) {
    const exams = typeof examSchedules !== 'undefined' && Array.isArray(examSchedules) ? examSchedules : [];
    for (const exam of exams) {
      const dayIndex = exam.days.findIndex((day) => day.date === dateStr);
      if (dayIndex < 0) continue;
      /* 그날 감독표(exam-duty.js)를 받았으면 감독 배정을, 받기 전이면 우리 반(2학년) 과목을 칸 이름으로 쓴다. */
      const duties = window.EXAM_DUTIES?.[dateStr];
      const slots = exam.days[dayIndex].slots.map((slot, i) => {
        const period = i + 1;
        let label = `${period}교시 · ${slot.grades[1] || '2학년 시험 없음'}`;
        if (Array.isArray(duties)) {
          const mine = duties.filter((duty) => duty.period === period);
          label = mine.length
            ? `${period}교시 · ${mine.map((duty) => `${duty.duty} (${duty.subject})`).join(', ')}`
            : `${period}교시 · 감독 없음`;
        }
        return { label, start: slot.start, end: slot.end, kind: 'event' };
      });
      const training = (window.TRAINING_SCHEDULE?.rows || [])
        .filter((row) => row.date === dateStr && !row.off)
        .map((row) => {
          // '13:00'처럼 시작만 있거나 '11:00 ~ 점심 식사 후'처럼 끝이 시각이 아니면 시작 시각에 표시한다.
          const [start, rawEnd] = String(row.time).split('~').map((part) => part.trim());
          const end = /^\d{1,2}:\d{2}$/.test(rawEnd || '') ? rawEnd : start;
          return { label: row.place ? `${row.topic} (${row.place})` : row.topic, start, end, kind: 'event' };
        });
      const dutyNote = Array.isArray(duties) ? ` · 감독 ${duties.length}회` : '';
      return { note: `${exam.title} ${dayIndex + 1}일차${dutyNote}`, slots: slots.concat(training) };
    }
    return null;
  }

  /* 기간 시정표(../class-notice/data.js의 bellSchedules, 학생 알림장 시정표 패널과 같은 원본).
     start~end 사이 평일에는 그 표를 그날 시정표로 쓴다. */
  function rangeBellFor(dateStr) {
    const list = typeof bellSchedules !== 'undefined' && Array.isArray(bellSchedules) ? bellSchedules : [];
    const entry = list.find((item) => item.start <= dateStr && dateStr <= item.end);
    if (!entry) return null;
    const weekday = new Date(`${dateStr}T00:00:00`).getDay();
    if (weekday === 0 || weekday === 6) return null;
    return {
      note: entry.title,
      slots: entry.slots.map((slot) => ({
        ...slot,
        label: slot.kind === 'homeroom' ? '아침조회' : slot.label,
      })),
    };
  }

  /* 그날 실제로 울리는 시정표. 특별 시정표가 없으면 평소 표를 쓴다. */
  function bellFor(dateStr) {
    const special = SPECIAL_BELLS[dateStr] || examBellFor(dateStr) || rangeBellFor(dateStr);
    return special ? special.slots : BELL;
  }

  function bellNoteFor(dateStr) {
    const special = SPECIAL_BELLS[dateStr] || examBellFor(dateStr) || rangeBellFor(dateStr);
    return special ? special.note : '';
  }

  // 교시 → [월, 화, 수, 목, 금]
  const MY_TIMETABLE = {
    1: ['35D', '28B', '24C', '24C', ''],
    2: ['', '38A', '', '', ''],
    3: ['', '36B', '36B', '36B', ''],
    4: ['', '', '', '', ''],
    5: ['', '', '', '', '35D'],
    6: ['38A', '', '', '38A', '24C'],
    7: ['28B', '35D', '', '28B', ''],
  };

  const WEEKDAY_NAMES = ['일', '월', '화', '수', '목', '금', '토'];
  const CHANGE_HINT = /시간표|교시|자율활동|동아리|창체|단축|조회/;

  function toMinutes(hhmm) {
    const [hour, minute] = String(hhmm).split(':').map(Number);
    return hour * 60 + minute;
  }

  function minuteLabel(minutes) {
    const value = Math.max(0, Math.ceil(minutes));
    if (value >= 60) {
      const hour = Math.floor(value / 60);
      const rest = value % 60;
      return rest ? `${hour}시간 ${rest}분` : `${hour}시간`;
    }
    return `${value}분`;
  }

  function expandPeriods(spec) {
    const out = [];
    String(spec).split(',').forEach((chunk) => {
      const range = chunk.match(/(\d)\s*[~\-]\s*(\d)/);
      if (range) {
        for (let period = Number(range[1]); period <= Number(range[2]); period += 1) out.push(period);
        return;
      }
      const single = Number(chunk.trim());
      if (single >= 1 && single <= 7) out.push(single);
    });
    return out;
  }

  /* 공지 문장에서 교시를 떼면 "8월 19일 수 에 생기부 점검이 진행됩니다" 처럼
     날짜와 조사가 남는다. 화면에 그대로 쓰기엔 길어서 앞부분을 정리한다. */
  function tidyLabel(text) {
    const label = String(text)
      .replace(/[()[\]]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/^\d{1,2}\s*[월/.]\s*\d{1,2}\s*일?\s*[월화수목금토일]?\s*/, '')
      .replace(/^[에는은이가]\s+/, '')
      .trim();
    return label.length > 30 ? `${label.slice(0, 29)}…` : label;
  }

  /* "동아리활동(6,7교시) / 수요일 시간표로 수업" 같은 문장에서
     ① 요일 대체 ② 교시별 대체 활동을 뽑아낸다. */
  function parseTimetableHints(text) {
    const hints = { weekday: null, periods: {} };
    if (!text) return hints;
    const swap = String(text).match(/([월화수목금])요일\s*시간표/);
    if (swap) hints.weekday = WEEKDAY_NAMES.indexOf(swap[1]);
    String(text).split(/\s*(?:\/|\n|;)\s*/).forEach((segment) => {
      const matched = segment.match(/\(?\s*((?:\d\s*[,~\-]\s*)*\d)\s*교시\s*\)?/);
      if (!matched) return;
      const label = tidyLabel(segment.replace(matched[0], ' '));
      if (!label || /시간표/.test(label)) return;
      expandPeriods(matched[1]).forEach((period) => { hints.periods[period] = label; });
    });
    return hints;
  }

  /* 공지의 notice_date는 '안내한 날'이라 적용 날짜가 아니다.
     (예: 9/4 학업성취도 평가 공지를 8/27에 올리면 notice_date는 8/27)
     그래서 본문·제목에 그 날짜가 직접 적힌 공지만 오늘 것으로 본다. */
  function mentionsDate(text, dateStr) {
    const month = Number(dateStr.slice(5, 7));
    const day = Number(dateStr.slice(8, 10));
    const numeric = new RegExp(`(^|[^0-9])0?${month}\s*[/.]\s*0?${day}(?![0-9])`);
    const korean = new RegExp(`${month}\s*월\s*0?${day}\s*일`);
    return numeric.test(text) || korean.test(text);
  }

  /* 오늘 날짜가 직접 적힌 학급 공지 중 시간표 변동이 담긴 것만 고른다. */
  function noticeHintSources(dateStr) {
    return state.notices
      .filter((notice) => notice.status === '게시됨' || notice.status === '검토대기')
      .filter((notice) => {
        const text = `${notice.title || ''} ${notice.content || ''}`;
        return CHANGE_HINT.test(text) && mentionsDate(text, dateStr);
      })
      .map((notice) => ({
        text: `${notice.title || ''} / ${notice.content || ''}`,
        source: notice.status === '게시됨' ? '학급 공지' : '검토 대기 공지',
      }));
  }

  function dayContext(dateStr, dateObj) {
    const baseWeekday = dateObj.getDay();
    const holiday = (typeof holidays !== 'undefined' ? holidays : []).find((entry) => entry.date === dateStr) || null;
    const vacation = rangeFor(dateStr, 'vacation');
    const special = rangeFor(dateStr, 'special');
    const events = (typeof calendarEvents !== 'undefined' ? calendarEvents : []).filter((event) => event.date === dateStr);

    const context = {
      dateStr,
      baseWeekday,
      weekday: baseWeekday,
      swap: null,
      overrides: {},
      noClass: false,
      noClassReason: '',
      // 고사기간은 시정표 자체가 달라지므로 평소 시간표를 그대로 보여주면 안 된다.
      offTimetable: special ? special.title : '',
    };

    if (baseWeekday === 0 || baseWeekday === 6) {
      context.noClass = true;
      context.noClassReason = '주말';
    }
    if (holiday) {
      context.noClass = true;
      context.noClassReason = holiday.short || holiday.title;
    }
    if (vacation && !vacation.weekdayOnly) {
      context.noClass = true;
      context.noClassReason = vacation.title;
    }

    const sources = events
      .map((event) => ({ text: event.title, source: '학사일정' }))
      .concat(noticeHintSources(dateStr));

    sources.forEach((entry) => {
      const hints = parseTimetableHints(entry.text);
      if (hints.weekday >= 1 && hints.weekday <= 5) {
        context.weekday = hints.weekday;
        context.swap = { weekday: hints.weekday, source: entry.source };
      }
      Object.entries(hints.periods).forEach(([period, label]) => {
        context.overrides[period] = { label, source: entry.source };
      });
    });

    /* 수요일 6·7교시는 창체 시간이다. 학사일정·공지에 동아리활동 표기가
       없으면 자율활동으로 본다. 다른 요일 시간표를 빌려 쓰는 날은 제외. */
    if (baseWeekday === 3 && !context.swap && !context.noClass) {
      [6, 7].forEach((period) => {
        if (!context.overrides[period]) {
          context.overrides[period] = { label: '자율활동', source: '수요일 창체(추정)', guess: true };
        }
      });
    }

    return context;
  }

  function myClassAt(context, period) {
    if (context.noClass) return '';
    const index = context.weekday - 1;
    if (index < 0 || index > 4) return '';
    return (MY_TIMETABLE[period] || [])[index] || '';
  }

  /* 한 교시가 실제로 어떤 시간인지 한 줄로 정리한다. */
  function periodPlan(context, period) {
    const override = context.overrides[period];
    const myClass = myClassAt(context, period);
    if (context.noClass) return { text: '수업 없음', tone: 'off', myClass: '', override: null };
    if (context.offTimetable) return { text: '시간표 별도', tone: 'off', myClass: '', override: null };
    if (override) {
      /* 추정값은 반드시 티가 나게 적는다. 교사가 학교 일정을 다시 확인해야 하기 때문. */
      const label = override.guess ? `${override.label}(추정)` : override.label;
      return {
        text: label + (myClass ? ` · 원래 ${myClass} 수업` : ''),
        tone: override.guess ? 'guess' : 'event',
        myClass,
        override,
      };
    }
    if (myClass) return { text: `${myClass} 수업`, tone: 'class', myClass, override: null };
    return { text: '공강', tone: 'free', myClass: '', override: null };
  }

  function slotPlan(context, slot) {
    if (context.noClass) return { text: '수업 없는 날', tone: 'off', override: null };
    if (context.offTimetable && slot.kind !== 'lunch' && slot.kind !== 'event') return { text: '시간표 별도', tone: 'off', override: null };
    if (slot.kind === 'homeroom') return { text: '아침조회 (우리 반)', tone: 'event', override: null };
    if (slot.kind === 'lunch') return { text: '점심시간', tone: 'free', override: null };
    /* 클래식 공연·환경미화처럼 시정표에 직접 박힌 행사 시간 */
    if (slot.kind === 'event') return { text: slot.label, tone: 'event', override: null };
    return periodPlan(context, slot.period);
  }

  /* "2교시 · 306호 감독 · 2교시 · 306호 감독"처럼 겹쳐 나오지 않게, 칸 이름과
     그 칸의 설명이 같으면 한 번만 적는다. 감독 시정표처럼 label에 이미 설명이
     들어 있는 event 칸에서 생긴다. */
  /* 교시(시각)와 수업 내용을 따로 돌려준다. 한 줄에 "1교시 · 24C 수업"으로 붙이면
     좁은 칸에서 어중간하게 끊기므로 화면에서는 두 줄로 나눠 보여준다. */
  function slotLine(context, slot, startTime) {
    const when = startTime ? ` (${startTime})` : '';
    const text = slotPlan(context, slot).text;
    return { head: `${slot.label}${when}`, detail: text === slot.label ? '' : text };
  }

  function setNowLine(el, head, detail = '') {
    el.innerHTML = `<span class="now-head">${escapeHtml(head)}</span>`
      + (detail ? `<span class="now-detail">${escapeHtml(detail)}</span>` : '');
  }

  function bellStateAt(nowMinutes, bellTable) {
    const table = bellTable || BELL;
    for (let index = 0; index < table.length; index += 1) {
      const slot = table[index];
      const start = toMinutes(slot.start);
      const end = toMinutes(slot.end);
      if (nowMinutes >= start && nowMinutes < end) {
        return { phase: 'in', slot, index, next: table[index + 1] || null, remain: end - nowMinutes, progress: (nowMinutes - start) / (end - start) };
      }
      if (nowMinutes < start) {
        return { phase: index === 0 ? 'before' : 'break', slot: null, index, next: slot, remain: start - nowMinutes, progress: 0 };
      }
    }
    return { phase: 'after', slot: null, index: table.length, next: null, remain: 0, progress: 1 };
  }

  /* ── 오늘의 급식 (나이스 공개 API) ────────────────────────────────
     학교 홈페이지 급식일정은 상세를 JS로 불러오는 구조라 외부에서 읽을 수
     없다. 같은 원본인 나이스 open API는 인증키 없이 CORS가 열려 있어
     정적 페이지에서 바로 부를 수 있다. */
  const NEIS_MEAL_URL = 'https://open.neis.go.kr/hub/mealServiceDietInfo';
  const NEIS_OFFICE = CONFIG.neisOfficeCode || 'B10';
  const NEIS_SCHOOL = CONFIG.neisSchoolCode || '7010818';
  const SCHOOL_MEAL_URL = CONFIG.schoolMealUrl || '';
  const MEAL_CACHE_PREFIX = 'classPlanner.meal.';
  const mealCache = new Map();

  function readMealCache(key) {
    try { return JSON.parse(sessionStorage.getItem(MEAL_CACHE_PREFIX + key) || 'null'); } catch (error) { return null; }
  }

  function writeMealCache(key, value) {
    try { sessionStorage.setItem(MEAL_CACHE_PREFIX + key, JSON.stringify(value)); } catch (error) { /* 저장 못해도 화면은 그대로 */ }
  }

  /* "하이라이스.. (1.2.5.6)" → "하이라이스" — 알레르기 번호와 꼬리 점을 뗀다. */
  function cleanDish(text) {
    return String(text)
      .replace(/\s*\(\s*[\d.\s]*\)\s*$/, '')
      .replace(/\.+\s*$/, '')
      .trim();
  }

  function parseMealRows(payload) {
    const rows = payload?.mealServiceDietInfo?.[1]?.row;
    if (!Array.isArray(rows)) return [];
    return rows.map((row) => ({
      name: row.MMEAL_SC_NM || '급식',
      dishes: String(row.DDISH_NM || '').split(/<br\s*\/?>/i).map(cleanDish).filter(Boolean),
    })).filter((meal) => meal.dishes.length);
  }

  async function fetchMeal(dateStr) {
    const ymd = dateStr.replaceAll('-', '');
    const url = `${NEIS_MEAL_URL}?Type=json&pIndex=1&pSize=10`
      + `&ATPT_OFCDC_SC_CODE=${encodeURIComponent(NEIS_OFFICE)}`
      + `&SD_SCHUL_CODE=${encodeURIComponent(NEIS_SCHOOL)}`
      + `&MLSV_YMD=${ymd}`;
    const response = await fetch(url);
    if (!response.ok) throw new Error(`급식 정보를 불러오지 못했습니다 (${response.status})`);
    // 급식이 없는 날은 오류가 아니라 INFO-200으로 온다.
    return parseMealRows(await response.json());
  }

  function renderMealBody(meals) {
    if (!meals.length) {
      $('nowMealBody').innerHTML = '<p class="muted">오늘은 등록된 급식이 없습니다.</p>';
      return;
    }
    $('nowMealBody').innerHTML = meals.map((meal) => `
      <div class="now-meal-group">
        ${meals.length > 1 ? `<span class="now-meal-name">${escapeHtml(meal.name)}</span>` : ''}
        <ul>${meal.dishes.map((dish) => `<li>${escapeHtml(dish)}</li>`).join('')}</ul>
      </div>`).join('');
    layoutNowPanel();
  }

  /* 메뉴 이름은 줄바꿈하지 않는다. 2단 폭을 넘는 긴 이름은 그 항목만
     글자를 한 단계씩 줄여 한 줄에 넣는다. 줄 높이는 22px로 고정돼 있어
     글자가 작아져도 옆 칸과의 행 맞춤은 그대로 유지된다. */
  const MEAL_FONT_STEPS = [15, 14, 13, 12, 11];

  /* 시계는 급식 카드의 '급식' 글자 바로 위에 선다. 글자 폭은 글꼴에 따라
     달라지므로 값을 박아 두지 않고 실제 위치를 재서 맞춘다. */
  function alignClockToMealWord() {
    const clock = $('nowClock');
    const word = $('mealHeadWord');
    const card = $('nowMeal');
    const heading = document.querySelector('.now-panel .section-heading');
    if (!clock || !word || !card || !heading) return;
    // 좁은 화면에서는 헤딩이 한 줄로 흐르므로 보정하지 않는다.
    if (getComputedStyle(heading).display !== 'grid' || !word.getClientRects().length) {
      clock.style.marginLeft = '';
      return;
    }
    const offset = Math.round(word.getBoundingClientRect().left - card.getBoundingClientRect().left);
    clock.style.marginLeft = offset > 0 ? `${offset}px` : '';
  }

  function layoutNowPanel() {
    fitMealDishes();
    alignClockToMealWord();
  }

  function fitMealDishes() {
    $('nowMealBody').querySelectorAll('li').forEach((row) => {
      row.style.fontSize = '';
      // 로그인 전에는 화면이 숨겨져 폭이 0이라 재도 의미가 없다.
      if (!row.clientWidth) return;
      for (let i = 0; i < MEAL_FONT_STEPS.length; i += 1) {
        row.style.fontSize = `${MEAL_FONT_STEPS[i]}px`;
        if (row.scrollWidth <= row.clientWidth) return;
      }
    });
  }

  function renderMealError(message) {
    const link = SCHOOL_MEAL_URL
      ? ` <a href="${escapeHtml(SCHOOL_MEAL_URL)}" target="_blank" rel="noopener">학교 홈페이지에서 보기</a>`
      : '';
    $('nowMealBody').innerHTML = `<p class="muted">${escapeHtml(message)}<button type="button" class="now-meal-retry" id="nowMealRetry">다시 시도</button>${link}</p>`;
    $('nowMealRetry').addEventListener('click', () => {
      mealCache.delete(state.mealDate);
      const target = state.mealDate;
      state.mealDate = '';
      ensureMeal(target);
    });
  }

  /* 초마다 도는 renderNow()가 매번 요청하지 않도록 날짜별로 한 번만 부른다. */
  function ensureMeal(dateStr) {
    if (state.mealDate === dateStr) return;
    state.mealDate = dateStr;
    if (mealCache.has(dateStr)) { renderMealBody(mealCache.get(dateStr)); return; }
    const cached = readMealCache(dateStr);
    if (cached) { mealCache.set(dateStr, cached); renderMealBody(cached); return; }
    $('nowMealBody').textContent = '급식 정보를 불러오는 중…';
    fetchMeal(dateStr)
      .then((meals) => {
        if (state.mealDate !== dateStr) return;
        mealCache.set(dateStr, meals);
        // 아직 안 올라온 날은 저장하지 않는다. 새로고침하면 다시 확인하도록.
        if (meals.length) writeMealCache(dateStr, meals);
        renderMealBody(meals);
      })
      .catch(() => {
        if (state.mealDate !== dateStr) return;
        renderMealError('급식 정보를 불러오지 못했습니다.');
      });
  }

  function dayLabel(context) {
    if (context.noClass) return `${context.noClassReason} · 수업 없음`;
    if (context.offTimetable) {
      const examNote = bellNoteFor(context.dateStr);
      return examNote ? `${examNote} · 고사 시정표` : `${context.offTimetable} · 정규 시간표 아님`;
    }
    const note = bellNoteFor(context.dateStr);
    const suffix = note ? ` · ${note}` : '';
    if (context.swap) return `${WEEKDAY_NAMES[context.swap.weekday]}요일 시간표로 수업 (${context.swap.source} 반영)${suffix}`;
    return `${WEEKDAY_NAMES[context.weekday]}요일 시간표${suffix}`;
  }

  /* 사이드 패널 시정표를 그날 표로 다시 그린다. 지금 진행 중인 칸은 표시.
     BELL을 고치면 이 표도 자동으로 따라오므로 index.html에 시각을 적지 않는다. */
  function renderBellPanel(dateStr, bellTable, bell) {
    const body = $('bellBody');
    if (!body) return;
    body.innerHTML = bellTable.map((slot) => {
      const classes = [];
      if (slot.kind === 'lunch') classes.push('lunch');
      if (slot.kind === 'event') classes.push('special');
      if (bell && bell.phase === 'in' && bell.slot === slot) classes.push('current');
      const label = slot.kind === 'homeroom' ? '조회' : slot.label;
      return `<tr${classes.length ? ` class="${classes.join(' ')}"` : ''}><td>${escapeHtml(label)}</td><td>${escapeHtml(slot.start)} ~ ${escapeHtml(slot.end)}</td></tr>`;
    }).join('');
    const note = $('bellNote');
    if (note) {
      const special = bellNoteFor(dateStr);
      note.textContent = special ? `${dateLabel(dateStr)} · ${special}` : '2학기 기본';
      note.dataset.special = special ? 'yes' : 'no';
    }
  }

  function renderNow() {
    if (!$('nowPanel')) return;
    const nowDate = new Date();
    const dateStr = today();
    const nowMinutes = nowDate.getHours() * 60 + nowDate.getMinutes() + nowDate.getSeconds() / 60;
    const context = dayContext(dateStr, nowDate);
    const bellTable = bellFor(dateStr);
    const bell = bellStateAt(nowMinutes, bellTable);
    renderBellPanel(dateStr, bellTable, bell);

    $('nowClock').textContent = [nowDate.getHours(), nowDate.getMinutes(), nowDate.getSeconds()]
      .map((value) => String(value).padStart(2, '0')).join(':');
    $('nowDateLabel').textContent = dateLabel(dateStr);
    $('nowDaySource').textContent = dayLabel(context);

    let periodText = '—';
    let remainText = '';
    let nowText = '—';
    let nowDetail = '';
    let tone = 'off';

    if (context.noClass) {
      periodText = context.noClassReason;
      nowText = '수업 없는 날입니다.';
    } else if (bell.phase === 'before') {
      periodText = '등교 전';
      remainText = `${bell.next.label}까지 ${minuteLabel(bell.remain)}`;
      nowText = '아직 일과가 시작되지 않았습니다.';
      tone = 'free';
    } else if (bell.phase === 'after') {
      periodText = '일과 종료';
      nowText = '오늘 수업이 모두 끝났습니다.';
      tone = 'free';
    } else if (bell.phase === 'break') {
      periodText = '쉬는 시간';
      remainText = `${bell.next.label}까지 ${minuteLabel(bell.remain)}`;
      const nextLine = slotLine(context, bell.next);
      nowText = `다음은 ${nextLine.head}`;
      nowDetail = nextLine.detail;
      tone = 'free';
    } else {
      const plan = slotPlan(context, bell.slot);
      periodText = bell.slot.label;
      remainText = `${minuteLabel(bell.remain)} 남음`;
      nowText = plan.text;
      tone = plan.tone;
    }

    $('nowPeriod').textContent = periodText;
    $('nowRemain').textContent = remainText;
    setNowLine($('nowSubject'), nowText, nowDetail);
    $('nowSlot').dataset.tone = tone;
    $('nowBar').style.width = `${Math.round((bell.phase === 'in' ? bell.progress : 0) * 100)}%`;

    const upcoming = bell.phase === 'in' ? bell.next : (bell.next ? bellTable[bellTable.indexOf(bell.next) + 1] : null);
    if (context.noClass || !upcoming) {
      setNowLine($('nextSubject'), '예정된 다음 시간이 없습니다.');
    } else {
      const upcomingLine = slotLine(context, upcoming, upcoming.start);
      setNowLine($('nextSubject'), upcomingLine.head, upcomingLine.detail);
    }

    ensureMeal(dateStr);
  }

  // 시간표 계산 로직은 브라우저 콘솔·테스트에서 단독으로 확인할 수 있게 열어 둔다.
  window.ClassPlannerTimetable = { BELL, SPECIAL_BELLS, MY_TIMETABLE, examBellFor, rangeBellFor, bellFor, bellNoteFor, parseTimetableHints, dayContext, bellStateAt, slotPlan, periodPlan };

  function renderAll() {
    renderSummary();
    renderNotices();
    renderPlanner();
    renderCalendar();
    renderNow();
  }

  function openModal(id) { $(id).classList.remove('hidden'); }
  function closeModal(id) { $(id).classList.add('hidden'); }

  function openItemEditor(itemId = '') {
    const item = state.plannerItems.find((entry) => String(entry.item_id) === String(itemId));
    $('itemModalTitle').textContent = item ? '일정 수정' : '일정 추가';
    $('itemId').value = item?.item_id || '';
    $('itemCategory').value = item?.category || '학급';
    $('itemType').value = item?.item_type || '업무';
    $('itemTitle').value = item?.title || '';
    $('itemDate').value = item?.date || '';
    $('itemDueDate').value = item?.due_date || '';
    $('itemPriority').value = item?.priority || '보통';
    $('itemStatus').value = item?.status || '진행';
    $('itemNote').value = item?.note || '';
    $('deleteItemBtn').classList.toggle('hidden', !item);
    openModal('itemModal');
  }

  function renderStudentOptions(selectedIds = []) {
    const selected = new Set(selectedIds.map(String));
    $('noticeTargets').innerHTML = state.students
      .filter((student) => student.active)
      .sort((a, b) => Number(a.number) - Number(b.number))
      .map((student) => `<option value="${escapeHtml(student.student_id)}" ${selected.has(String(student.student_id)) ? 'selected' : ''}>${escapeHtml(student.number)}번 ${escapeHtml(student.name)}</option>`)
      .join('');
  }

  function syncTargetVisibility() {
    $('noticeTargetsLabel').classList.toggle('hidden', $('noticeScope').value !== '학생개별');
  }

  function openNoticeEditor(noticeId) {
    const notice = state.notices.find((entry) => String(entry.notice_id) === String(noticeId));
    if (!notice) return;
    $('noticeId').value = notice.notice_id;
    $('noticeScope').value = notice.scope || '학급전체';
    $('noticeType').value = notice.notice_type || '공지';
    $('noticeTitle').value = notice.title || '';
    $('noticeContent').value = notice.content || '';
    $('noticeDate').value = notice.notice_date || '';
    $('noticeDueDate').value = notice.due_date || '';
    $('noticeUrgent').checked = truthy(notice.urgent);
    renderStudentOptions(String(notice.target_student_ids || '').split(',').filter(Boolean));
    syncTargetVisibility();
    openModal('noticeModal');
  }

  /* 검토함 삭제: 시트 행은 지우지 않고 '종료됨'으로 바꿔 검토함 세 탭(검토대기·게시됨·보류)에서 뺀다.
     학생 API는 게시됨만 내보내므로 학생 화면에도 나타나지 않고, 기록은 시트에 남는다. */
  async function deleteNotice(noticeId) {
    const notice = state.notices.find((entry) => String(entry.notice_id) === String(noticeId));
    if (!notice || !window.confirm(`‘${notice.title}’ 공지를 검토함에서 삭제할까요?\n(시트 기록은 ‘종료됨’ 상태로 남습니다)`)) return;
    await api('setNoticeStatus', { noticeId, status: '종료됨' });
    showToast('검토함에서 삭제했습니다.');
    await loadAdminData();
  }

  async function changeNoticeStatus(noticeId, status) {
    if (status === '게시됨' && !window.confirm('확인한 내용을 학생 알림장에 게시할까요?')) return;
    await api('setNoticeStatus', { noticeId, status });
    showToast(status === '게시됨' ? '학생 알림장에 게시했습니다.' : `공지 상태를 ${status}(으)로 바꿨습니다.`);
    await loadAdminData();
  }

  $('authForm').addEventListener('submit', (event) => {
    event.preventDefault();
    unlock($('tokenInput').value.trim());
  });
  $('logoutBtn').addEventListener('click', () => {
    if (state.noticeOrderDirty && !window.confirm('변경한 공지 순서를 저장하지 않고 로그아웃할까요?')) return;
    lock();
  });
  $('refreshBtn').addEventListener('click', () => {
    if (!requireSavedNoticeOrder()) return;
    loadAdminData().catch(showConnectionError);
  });
  $('classSiteLink').href = CONFIG.classSiteUrl || '#';
  $('legacyImportBtn').addEventListener('click', async () => {
    const items = legacySchedule();
    if (!items.length) return detectLegacySchedule();
    const button = $('legacyImportBtn');
    button.disabled = true;
    button.textContent = '가져오는 중…';
    try {
      const result = await api('importLegacyPlanner', { items });
      localStorage.setItem(LEGACY_DONE_KEY, new Date().toISOString());
      $('legacyBanner').classList.add('hidden');
      showToast(`기존 일정 ${result.count}건을 구글 시트로 옮겼습니다.`);
      await loadAdminData();
    } catch (error) { showToast(error.message); }
    finally {
      button.disabled = false;
      button.textContent = '기존 일정 가져오기';
    }
  });

  document.querySelectorAll('.command-chip').forEach((button) => {
    button.addEventListener('click', () => {
      if (button.dataset.claudePrompt !== undefined) {
        const current = $('claudePrompt').value.trim();
        $('claudePrompt').value = `${button.dataset.claudePrompt}${current}`;
        $('claudePrompt').focus();
        return;
      }
      const current = $('rawInput').value.trim();
      $('rawInput').value = `${button.dataset.command}\n${current.replace(/^\/공지사항\s*\[[^\]]+\]\s*/i, '')}`.trimEnd();
      $('rawInput').focus();
    });
  });

  $('claudeSettingsBtn').addEventListener('click', () => {
    openClaudeBody();
    $('claudeSettings').classList.toggle('hidden');
    if (!$('claudeSettings').classList.contains('hidden')) $('claudeBridgeUrl').focus();
  });

  $('testClaudeBtn').addEventListener('click', async () => {
    const button = $('testClaudeBtn');
    const message = $('claudeSettingsMessage');
    button.disabled = true;
    button.textContent = '확인 중…';
    message.textContent = '';
    try {
      const result = await bridgeRequest('/api/auth-check');
      message.style.color = '#16845b';
      message.textContent = `Claude 연결 정상 · ${result.model || '기본 모델'}`;
      setClaudeState('Claude 연결됨', 'connected');
    } catch (error) {
      message.style.color = '#c9384d';
      message.textContent = error.message;
      setClaudeState('연결 오류', 'error');
    } finally {
      button.disabled = false;
      button.textContent = '연결 확인';
    }
  });

  $('newClaudeChatBtn').addEventListener('click', () => { openClaudeBody(); resetClaudeChat(); });

  $('claudeFiles').addEventListener('change', () => {
    const result = window.ClassPlannerAttachments.mergeFiles(state.claudeFiles, $('claudeFiles').files);
    $('claudeFiles').value = '';
    if (result.error) return showToast(result.error);
    state.claudeFiles = result.files;
    renderClaudeFiles();
  });
  $('claudeFileList').addEventListener('click', (event) => {
    const button = event.target.closest('[data-remove-file]');
    if (!button) return;
    state.claudeFiles.splice(Number(button.dataset.removeFile), 1);
    $('claudeFiles').value = '';
    renderClaudeFiles();
  });

  $('claudeForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    const prompt = $('claudePrompt').value.trim() || (state.claudeFiles.length ? '첨부파일 내용을 읽고 알림장 항목으로 정리해줘.' : '');
    if (!prompt) return showToast('Claude에게 보낼 내용이나 파일을 추가해주세요.');
    const button = $('claudeSendBtn');
    const history = state.claudeMessages.slice(-8);
    const files = state.claudeFiles.slice();
    state.claudeMessages.push({ role: 'user', content: `${prompt}${files.length ? `\n\n첨부: ${files.map((file) => file.name).join(', ')}` : ''}` });
    $('claudePrompt').value = '';
    button.disabled = true;
    button.textContent = 'Claude가 정리 중…';
    renderClaudeMessages(true);
    try {
      const attachments = await Promise.all(files.map(filePayload));
      const result = await bridgeRequest('/api/claude', { body: { prompt, messages: history, files: attachments } });
      const recognized = Array.isArray(result.recognizedFiles) && result.recognizedFiles.length
        ? `\n\n첨부 인식 완료: ${result.recognizedFiles.map((file) => `${file.name} (${file.method})`).join(', ')}`
        : '';
      state.claudeMessages.push({ role: 'assistant', content: `${result.reply || '요청을 처리했습니다.'}${recognized}` });
      setClaudeState('Claude 연결됨', 'connected');
      if (result.canApply && result.applyText) {
        state.claudeDraft = result.applyText;
        $('claudeApplyText').value = result.applyText;
        $('claudeDraft').classList.remove('hidden');
        $('claudeApplyResult').classList.add('hidden');
      }
      state.claudeFiles = [];
      $('claudeFiles').value = '';
      renderClaudeFiles();
    } catch (error) {
      state.claudeMessages.push({ role: 'assistant', content: `요청을 처리하지 못했습니다. ${error.message}` });
      setClaudeState('연결 오류', 'error');
      if (/주소|접속키|연결|OAuth|CLAUDE_CODE/.test(error.message)) $('claudeSettings').classList.remove('hidden');
    } finally {
      renderClaudeMessages();
      button.disabled = false;
      button.textContent = 'Claude에게 보내기';
    }
  });

  $('discardClaudeDraftBtn').addEventListener('click', () => {
    state.claudeDraft = '';
    $('claudeApplyText').value = '';
    $('claudeDraft').classList.add('hidden');
  });

  $('applyClaudeDraftBtn').addEventListener('click', async () => {
    const button = $('applyClaudeDraftBtn');
    const resultBox = $('claudeApplyResult');
    resultBox.classList.add('hidden');
    try {
      await ingestText($('claudeApplyText').value.trim(), button, resultBox, 'ingestPrepared');
      state.claudeDraft = '';
      showToast('Claude 정리 내용을 개인 알림장에 반영했습니다.');
    } catch (error) {
      resultBox.className = 'result-message warning';
      resultBox.textContent = error.message;
    }
  });

  $('ingestForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    const button = $('ingestBtn');
    const rawText = $('rawInput').value.trim();
    if (!rawText) return showToast('정리할 내용을 입력해주세요.');
    const resultBox = $('ingestResult');
    try {
      await ingestText(rawText, button, resultBox);
      $('rawInput').value = '';
    } catch (error) {
      resultBox.className = 'result-message warning';
      resultBox.textContent = error.message;
    }
  });

  $('noticeFilter').addEventListener('click', (event) => {
    const button = event.target.closest('[data-status]');
    if (!button) return;
    if (!requireSavedNoticeOrder()) return;
    state.noticeStatus = button.dataset.status;
    [...$('noticeFilter').children].forEach((child) => child.classList.toggle('active', child === button));
    renderNotices();
  });

  $('categoryFilter').addEventListener('click', (event) => {
    const button = event.target.closest('[data-category]');
    if (!button) return;
    state.category = button.dataset.category;
    [...$('categoryFilter').children].forEach((child) => child.classList.toggle('active', child === button));
    renderPlanner();
  });

  $('noticeList').addEventListener('click', async (event) => {
    const button = event.target.closest('[data-notice-action]');
    if (!button) return;
    const { noticeAction, id } = button.dataset;
    try {
      if (!['move-up', 'move-down'].includes(noticeAction) && !requireSavedNoticeOrder()) return;
      if (noticeAction === 'edit') return openNoticeEditor(id);
      if (noticeAction === 'move-up') return moveNotice(id, -1);
      if (noticeAction === 'move-down') return moveNotice(id, 1);
      if (noticeAction === 'publish') await changeNoticeStatus(id, '게시됨');
      if (noticeAction === 'hold') await changeNoticeStatus(id, '보류');
      if (noticeAction === 'close') await changeNoticeStatus(id, '종료됨');
      if (noticeAction === 'review') await changeNoticeStatus(id, '검토대기');
      if (noticeAction === 'delete') await deleteNotice(id);
    } catch (error) { showToast(error.message); }
  });

  $('saveNoticeOrderBtn').addEventListener('click', saveNoticeOrder);
  window.addEventListener('beforeunload', (event) => {
    if (!state.noticeOrderDirty) return;
    event.preventDefault();
    event.returnValue = '';
  });

  $('plannerList').addEventListener('click', async (event) => {
    const button = event.target.closest('[data-item-action]');
    if (!button) return;
    if (button.dataset.itemAction === 'edit') return openItemEditor(button.dataset.id);
    if (button.dataset.itemAction === 'delete') {
      try { await removePlannerItem(button.dataset.id); }
      catch (error) { showToast(error.message); }
    }
  });
  // 다시 그려도 '지난 확인사항'을 열어 둔 상태가 유지되도록 기억한다.
  $('plannerList').addEventListener('toggle', (event) => {
    if (event.target.id === 'pastDone') state.pastDoneOpen = event.target.open;
  }, true);
  $('plannerList').addEventListener('change', async (event) => {
    const checkbox = event.target.closest('[data-item-action="toggle"]');
    if (!checkbox) return;
    try {
      await api('setPlannerStatus', { itemId: checkbox.dataset.id, status: checkbox.checked ? '완료' : '진행' });
      await loadAdminData();
    } catch (error) {
      checkbox.checked = !checkbox.checked;
      showToast(error.message);
    }
  });

  $('addItemBtn').addEventListener('click', () => openItemEditor());
  $('itemForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    const existing = state.plannerItems.find((item) => String(item.item_id) === $('itemId').value) || {};
    const item = {
      ...existing,
      item_id: $('itemId').value,
      category: $('itemCategory').value,
      item_type: $('itemType').value,
      title: $('itemTitle').value.trim(),
      date: $('itemDate').value,
      due_date: $('itemDueDate').value,
      priority: $('itemPriority').value,
      status: $('itemStatus').value,
      note: $('itemNote').value.trim(),
    };
    try {
      await api('upsertPlannerItem', { item });
      closeModal('itemModal');
      showToast('개인 알림장에 저장했습니다.');
      await loadAdminData();
    } catch (error) { showToast(error.message); }
  });
  async function removePlannerItem(itemId) {
    if (!itemId || !window.confirm('이 일정을 삭제할까요?')) return;
    const result = await api('deletePlannerItem', { itemId });
    state.plannerItems = state.plannerItems.filter((item) => String(item.item_id) !== String(itemId));
    renderAll();
    closeModal('itemModal');
    showToast(result.deleted === false ? '이미 삭제된 일정입니다.' : '일정을 삭제했습니다.');
    try { await loadAdminData(); }
    catch (error) { showConnectionError(error); }
  }
  $('deleteItemBtn').addEventListener('click', async () => {
    try { await removePlannerItem($('itemId').value); }
    catch (error) { showToast(error.message); }
  });

  $('noticeScope').addEventListener('change', syncTargetVisibility);
  $('noticeForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    const existing = state.notices.find((notice) => String(notice.notice_id) === $('noticeId').value) || {};
    const selectedTargets = [...$('noticeTargets').selectedOptions].map((option) => option.value);
    const notice = {
      ...existing,
      notice_id: $('noticeId').value,
      scope: $('noticeScope').value,
      target_student_ids: $('noticeScope').value === '학생개별' ? selectedTargets.join(',') : '',
      notice_type: $('noticeType').value,
      title: $('noticeTitle').value.trim(),
      content: $('noticeContent').value.trim(),
      notice_date: $('noticeDate').value,
      due_date: $('noticeDueDate').value,
      urgent: $('noticeUrgent').checked,
    };
    try {
      await api('updateNotice', { notice });
      closeModal('noticeModal');
      showToast('공지 수정 내용을 저장했습니다.');
      await loadAdminData();
    } catch (error) { showToast(error.message); }
  });

  document.querySelectorAll('[data-close]').forEach((button) => button.addEventListener('click', () => closeModal(button.dataset.close)));
  document.querySelectorAll('.modal-backdrop').forEach((backdrop) => backdrop.addEventListener('click', (event) => {
    if (event.target === backdrop) closeModal(backdrop.id);
  }));
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') document.querySelectorAll('.modal-backdrop:not(.hidden)').forEach((modal) => closeModal(modal.id));
  });

  $('calendarGrid').addEventListener('click', (event) => {
    const button = event.target.closest('[data-calendar-date]');
    if (!button) return;
    state.selectedDate = button.dataset.calendarDate;
    renderCalendar();
  });
  // 다시 그려도 '이번 달 학사일정'을 열어 둔 상태가 유지되도록 기억한다.
  $('calendarDetail').addEventListener('toggle', (event) => {
    if (event.target.id === 'monthAgenda') state.monthAgendaOpen = event.target.open;
  }, true);
  $('prevMonth').addEventListener('click', () => { state.calendarDate.setMonth(state.calendarDate.getMonth() - 1); state.selectedDate = ''; renderCalendar(); });
  $('nextMonth').addEventListener('click', () => { state.calendarDate.setMonth(state.calendarDate.getMonth() + 1); state.selectedDate = ''; renderCalendar(); });
  $('todayMonth').addEventListener('click', () => { state.calendarDate = new Date(); state.selectedDate = today(); renderCalendar(); });

  $('claudeBridgeUrl').value = localStorage.getItem(CLAUDE_URL_KEY) || CONFIG.claudeBridgeUrl || '';
  $('claudeBridgeKey').value = sessionStorage.getItem(CLAUDE_ACCESS_KEY) || '';
  if ($('claudeBridgeUrl').value && $('claudeBridgeKey').value) setClaudeState('연결 확인 필요', 'pending');
  renderClaudeMessages();
  renderCalendar();
  renderRelatedLinks();
  renderNow();
  setInterval(renderNow, 1000);
  window.addEventListener('resize', () => {
    clearTimeout(layoutNowPanel.timer);
    layoutNowPanel.timer = setTimeout(layoutNowPanel, 150);
  });
  if (state.token) unlock(state.token);
  else setTimeout(() => $('tokenInput').focus(), 30);
})();
