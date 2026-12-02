// M5 名冊頁（SPEC §4.1 R1、R2）：名冊、手動新增、停用、調整座號、匯入（Excel／CSV／貼上 → 欄位對應 → 預覽 → 確認）。
//
// - 送出一律經 pages.js 的來源工作階段（REV-033）與送出控制（REV-040）；名冊寫入都以 classes/{c}/meta/roster 的版本排成一列。
// - 新增與匯入走「每批送出前才凍結」的序列（REV-010）：每批送出前以伺服器讀取最新名冊版本、本班座號與學號擁有者（REV-020、D-62）。
// - 調整座號：送出前以伺服器讀取最新名冊檢查座號，並以讀到的版本送出（檢查之後被改＝衝突）。
// - 重複辨識依 D-44（有學號比學號；沒有學號時座號或姓名相同者由老師選「同一人／不同人」）；同一人不重建（D-61）。
// - 學號只在名冊與匯入畫面顯示（D-63）。檔案只在瀏覽器記憶體中解析，不上傳、不寫入任何儲存空間（D-60、CLAUDE.md）。
import * as C from '../data/commands.js';
import { RosterIssue, bindDecision, planRosterImport, rosterBatchFreezer, rosterSteps } from '../data/roster.js';
import { MAX_ROWS, ParseIssue, checkFile, detectColumns, parsePasted, readCsv, toRosterRows } from '../data/roster-parse.js';
import { readXlsxTable } from '../data/roster-excel.js';
import { findStudentsByNumber, readRosterForBatch, readRosterFull } from '../data/workspace.js';

const STATUS_TEXT = { active: '在籍', inactive: '已停用' };
const ROW_TEXT = {
  [RosterIssue.ALREADY_IN_ROSTER]: () => '已在名冊（不新增）',
  [RosterIssue.SAME_PERSON_SEAT_DIFFERS]: (d) => `已在名冊，目前座號 ${d.currentSeatNo}（不新增；需要時另外調整座號）`,
  [RosterIssue.EXISTING_STUDENT]: () => '已有這個學號的學生（在其他班或已停用），不重複建立',
  [RosterIssue.SAME_PERSON]: () => '同一人（不新增）',
  [RosterIssue.BLANK_NAME]: () => '姓名空白',
  [RosterIssue.INVALID_SEAT]: () => '座號必須是 1–999 的整數',
  [RosterIssue.DUPLICATE_SEAT_IN_SOURCE]: (d, rows) => `座號與第 ${rows[d.otherIndex]?.rowNo} 列重複`,
  [RosterIssue.SEAT_TAKEN]: () => '這個座號已有其他學生',
  [RosterIssue.INVALID_NUMBER]: () => '學號必須是 1–20 字英數字',
  [RosterIssue.DUPLICATE_NUMBER_IN_SOURCE]: (d, rows) => `學號與第 ${rows[d.otherIndex]?.rowNo} 列重複`,
  [RosterIssue.NAME_TOO_LONG]: () => '姓名超過 50 字',
  // REV-050：既有資料不一致，不挑選其中一位、不新增
  [RosterIssue.NUMBER_AMBIGUOUS]: (d) => `這個學號在現有資料中屬於 ${d.studentIds?.length ?? 2} 位不同的學生，無法判斷是誰；請先請管理者確認資料`,
};
/** 候選人的說明：名冊中的學生，或同一份來源前面的列（REV-045） */
const candidateText = (x, rows) => (x.rowIndex !== undefined
  ? `本次來源第 ${rows?.[x.rowIndex]?.rowNo ?? x.rowIndex + 1} 列「${x.displayName}」（座號 ${x.seatNo}）`
  : `座號 ${x.seatNo}「${x.displayName}」${x.status === 'active' ? '' : '（已停用）'}`);
const PARSE_TEXT = {
  [ParseIssue.FILE_TOO_LARGE]: '檔案超過 2 MB，請分成幾份再匯入。',
  [ParseIssue.TOO_MANY_ROWS]: `一次最多匯入 ${MAX_ROWS} 人，請分成幾份再匯入。`,
  [ParseIssue.NO_ROWS]: '沒有讀到任何學生。',
  [ParseIssue.NO_NAME_COLUMN]: '請選擇「姓名」欄。',
  [ParseIssue.NO_SEAT_COLUMN]: '請選擇「座號」欄。',
  [ParseIssue.UNSUPPORTED_FILE]: '只支援 .xlsx、.csv 檔。',
  [ParseIssue.DUPLICATE_COLUMN]: '同一欄不能同時當成兩個欄位，請重新選擇。',
  [ParseIssue.COLUMN_OUT_OF_RANGE]: '選擇的欄不存在，請重新選擇。',
  [ParseIssue.UNCLOSED_QUOTE]: 'CSV 檔中有沒有關閉的雙引號，無法判斷欄位。請在 Excel 中重新另存為 CSV 或 .xlsx。',
  [ParseIssue.INVALID_ENCODING]: '無法辨識這個 CSV 檔的文字編碼（UTF-8 與 Big5 都不正確）。請另存為「CSV UTF-8」或 .xlsx 後再匯入。',
};
const newId = (p) => `${p}-${globalThis.crypto.randomUUID()}`;

export function createRosterPages(x) {
  const {
    session, h, load, bump, classData, heading, panel, operationsArea, viewInaccessible, loading, failed, field, textInput, select, formError,
    begin, alive, actorOf, sendOp, sendSeq, prepare, readAs, readFailed, confirmAs, target, gate, classHref,
  } = x;

  // 匯入的進度（只在記憶體）：{ key, epoch, stage: 'map'|'preview', source, fileName, encoding, table, mapping, rows, warnings, existing, known, decisions, token }
  let imp = null;
  let impN = 0;
  const reset = () => { imp = null; };
  const keyOf = (r) => `${r.workspaceId}/${r.classId}`;
  const rosterData = (r) => load(`roster:${r.workspaceId}:${r.classId}`, (db, hooks) => readRosterFull(db, r.workspaceId, r.classId, { hooks }));
  /** 名冊命令的代表（重新讀取的目標＝該班完整名冊，reread-targets.js） */
  const rosterTarget = (o, c) => [{ commandType: 'roster.add', workspaceId: o.workspaceId, classId: c }];
  const freezerFor = (o, c, source) => rosterBatchFreezer({
    actor: actorOf(o), workspaceId: o.workspaceId, classId: c, source,
    // 凍結前的讀取以序列所屬的工作階段進行（PR #15 REV-044：同帳號恢復後用新的 Firestore 實例；換帳號後不讀、晚到的丟棄）。
    // 空間與班級來自原來源（o、c），不會因為目前頁面或帳號改變
    // alive：多段讀取在每一段開始前檢查來源仍有效（REV-044-R2）
    readRoster: (step, ctx) => ctx.read((db, hooks, alive) => readRosterForBatch(db, o.workspaceId, c,
      step.meta.items.map((i) => i.studentNumber), step.meta.items.filter((i) => Array.isArray(i.identity)).map((i) => i.displayName), { hooks, alive })),
  });
  const sendImport = (o, host, c, label, plan, source) => sendSeq(o, host, 'roster', label, rosterSteps(plan), {
    // 名冊依序送出：第一個未完成的批次停住後面所有批次（M2 名冊契約；PR #15 REV-046 負責人方案 A）；可由老師結束
    scope: { principalId: o.uid, workspaceId: o.workspaceId }, freeze: freezerFor(o, c, source), stopOnFailure: true, abandonable: true, targets: rosterTarget(o, c),
  });
  /** 完整名冊 → planRosterImport 的 existing（結束的在籍不算；停用的學生也比對姓名，D-44） */
  const existingOf = (full) => full.enrollments.filter((e) => e.status !== 'ended').map((e) => ({
    seatNo: e.seatNo, studentId: e.studentId, status: e.status, enrollmentId: e.enrollmentId, version: e.version,
    displayName: full.students[e.studentId]?.displayName ?? '（找不到學生資料）', studentNumber: full.students[e.studentId]?.studentNumber ?? null,
  }));

  /** 班級的共同前置：班級讀取、無法存取、封存 */
  function withClass(st, r, title, body) {
    const v = classData(r);
    if (v.status === 'loading') return h('section', { className: 'panel' }, heading(title), loading());
    if (v.status === 'error') return h('section', { className: 'panel' }, heading(title), failed(v.failure));
    if (v.value.kind !== 'class') return viewInaccessible();
    return body(v.value.class);
  }

  // ───────────── R1 名冊 ─────────────
  function viewRoster(st, r) {
    return withClass(st, r, '名冊', (cls) => {
      const title = `${cls.name}｜名冊`;
      const ro = rosterData(r);
      const back = h('a', { className: 'btn', href: classHref(r.workspaceId, r.classId) }, '回到班級');
      if (ro.status !== 'ok') return panel('roster', title, operationsArea(st), ro.status === 'error' ? failed(ro.failure) : loading('名冊載入中…'), h('div', { className: 'actions' }, back));
      const full = ro.value;
      const list = existingOf(full).sort((a, b) => (a.status === b.status ? a.seatNo - b.seatNo : a.status === 'active' ? -1 : 1));
      const editable = cls.status === 'active';
      const rows = list.map((e) => {
        const cell = h('td', {});
        if (editable && e.status === 'active') {
          const seatInput = h('input', { type: 'number', min: 1, max: 999, name: 'newSeat', className: 'input input-seat', 'aria-label': `${e.displayName} 的新座號` });
          const seatForm = target(h('form', { className: 'inline-form', 'data-testid': `seat-form-${e.enrollmentId}`, novalidate: true }), `${keyOf(r)}/${e.enrollmentId}`, full.version);
          seatForm.append(seatInput, h('button', { type: 'submit', className: 'btn', ...gate() }, '調整座號'));
          seatForm.addEventListener('submit', (ev) => {
            ev.preventDefault();
            const o = begin(seatForm);
            if (!o) return;
            const seat = Number(seatInput.value);
            if (!Number.isInteger(seat) || seat < 1 || seat > 999 || seat === e.seatNo) { seatForm.append(formError('請輸入 1–999、與目前不同的座號')); return; }
            void prepare(o, async () => {
              let latest;
              try { latest = await readAs(o, (db, hooks) => readRosterForBatch(db, o.workspaceId, r.classId, [], [], { hooks })); } catch (err) {
                if (alive(o)) { readFailed(err, o); seatForm.append(formError('無法讀取最新名冊，請稍後再試。')); }
                return;
              }
              if (!alive(o)) return;
              // REV-020：送出前以伺服器的最新名冊檢查座號；以讀到的版本送出（檢查之後被改＝衝突）
              if (latest.active.some((a) => a.seatNo === seat && a.studentId !== e.studentId)) { seatForm.append(formError(`座號 ${seat} 已有其他學生`)); return; }
              sendOp(o, seatForm, 'roster.changeSeat', `調整座號：${e.displayName} → ${seat}`, C.rosterChangeSeat({
                actor: actorOf(o), workspaceId: o.workspaceId, classId: r.classId, oldEnrollmentId: e.enrollmentId,
                newEnrollmentId: newId('E'), studentId: e.studentId, newSeatNo: seat, expectedVersion: latest.version,
              }));
            });
          });
          cell.append(seatForm, h('button', {
            type: 'button', className: 'btn btn-danger', ...gate(), 'data-testid': `deactivate-${e.enrollmentId}`,
            onClick: async () => {
              const o = begin(cell);
              if (!o) return;
              if (!(await confirmAs(o, '停用學生', `停用「${e.displayName}」（座號 ${e.seatNo}）後，這位學生不再出現在點名與作業中；資料保留。確定嗎？`, '確認停用'))) return;
              sendOp(o, cell, 'roster.deactivate', `停用：${e.displayName}`, C.rosterDeactivate({ actor: actorOf(o), workspaceId: o.workspaceId, classId: r.classId, enrollmentId: e.enrollmentId, expectedVersion: full.version }));
            },
          }, '停用'));
        }
        return h('tr', { dataset: { seat: String(e.seatNo), status: e.status } },
          h('td', {}, String(e.seatNo)), h('td', {}, e.displayName), h('td', { className: 'student-number' }, e.studentNumber ?? '—'),
          h('td', {}, STATUS_TEXT[e.status] ?? e.status), cell);
      });
      const table = h('div', { className: 'table-scroll' }, h('table', { className: 'grid roster-table', 'data-testid': 'roster-table' },
        h('caption', {}, `在籍 ${list.filter((e) => e.status === 'active').length} 人；名冊版本 ${full.version}`),
        h('thead', {}, h('tr', {}, ...['座號', '姓名', '學號', '狀態', '動作'].map((t) => h('th', { scope: 'col' }, t)))),
        h('tbody', {}, ...rows)));
      return panel('roster', title, operationsArea(st),
        editable ? h('div', { className: 'actions' }, h('a', { className: 'btn btn-primary', href: `${classHref(r.workspaceId, r.classId)}/roster/import`, 'data-testid': 'roster-import-link' }, '匯入名冊'), back)
          : h('div', {}, h('p', { className: 'notice' }, '這個班已封存，名冊不能再修改。'), h('div', { className: 'actions' }, back)),
        list.length ? table : h('p', { className: 'empty', 'data-testid': 'roster-empty' }, '名冊還沒有學生。'),
        editable ? addForm(r, full) : null);
    });
  }

  /** 手動新增一位學生（D-44 比對後以 1 人一批的匯入序列送出，REV-010、REV-020） */
  function addForm(r, full) {
    const form = target(h('form', { className: 'form', 'data-testid': 'roster-add-form', novalidate: true }), keyOf(r), full.version);
    const seat = h('input', { type: 'number', min: 1, max: 999, name: 'seatNo', className: 'input input-seat' });
    const name = textInput('displayName', '', { maxlength: 50, autocomplete: 'off' });
    const number = textInput('studentNumber', '', { maxlength: 20, autocomplete: 'off', inputmode: 'text' });
    form.append(h('h2', { className: 'section-title' }, '新增學生'), field('座號', seat), field('姓名', name), field('學號（選填）', number, '1–20 字英數字；開頭的 0 會保留'),
      h('div', { className: 'actions' }, h('button', { type: 'submit', className: 'btn btn-primary', ...gate() }, '新增')));
    form.addEventListener('submit', (ev) => {
      ev.preventDefault();
      const o = begin(form);
      if (!o) return;
      const row = Object.freeze({ seatNo: Number(seat.value), displayName: name.value.trim(), studentNumber: number.value.trim() || null });
      void prepare(o, async () => {
        let known;
        let latest;
        // 以伺服器的最新名冊比對（PR #15 REV-045：不用畫面上可能已過時的名冊）
        try {
          [latest, known] = await readAs(o, (db, hooks) => Promise.all([
            readRosterFull(db, o.workspaceId, r.classId, { hooks }),
            findStudentsByNumber(db, o.workspaceId, row.studentNumber ? [row.studentNumber] : [], { hooks }),
          ]));
        } catch (err) {
          if (alive(o)) { readFailed(err, o); form.append(formError('無法讀取最新名冊，請稍後再試。')); }
          return;
        }
        if (!alive(o)) return;
        const existing = existingOf(latest);
        let plan = planRosterImport({ rows: [row], existing, knownNumbers: known, batchSize: 1 });
        if (plan.pending.length) {
          const c = plan.pending[0].candidates.map((x) => candidateText(x, [row])).join('、');
          if (!(await confirmAs(o, '名冊中已有相同的座號或姓名', `名冊中已有：${c}。要新增的是不同的學生嗎？（D-44：沒有學號時由老師判斷）`, '是不同的學生，新增'))) return;
          // 決定綁定對話框中顯示的候選人（REV-045-R2）
          plan = planRosterImport({ rows: [row], existing, knownNumbers: known, decisions: { 0: bindDecision(plan.pending[0], 'different') }, batchSize: 1 });
        }
        const problem = plan.errors[0] ?? plan.duplicates[0];
        if (problem) { form.append(formError(ROW_TEXT[problem.code]?.(problem, [row]) ?? '無法新增')); return; }
        if (sendImport(o, form, r.classId, `新增學生：${row.displayName}`, plan, 'manual')) form.reset();
      });
    });
    return form;
  }

  // ───────────── R2 匯入名冊 ─────────────
  function viewImport(st, r) {
    return withClass(st, r, '匯入名冊', (cls) => {
      const title = `${cls.name}｜匯入名冊`;
      const back = h('a', { className: 'btn', href: `${classHref(r.workspaceId, r.classId)}/roster` }, '回到名冊');
      if (cls.status !== 'active') return panel('roster-import', title, h('p', { className: 'notice' }, '這個班已封存，名冊不能再修改。'), h('div', { className: 'actions' }, back));
      const cur = imp && imp.key === keyOf(r) && imp.epoch === session.context().epoch ? imp : null;
      const body = !cur ? sourceStep(r) : cur.stage === 'map' ? mapStep(r, cur) : previewStep(r, cur);
      return panel('roster-import', title, operationsArea(st), body, h('div', { className: 'actions' }, back));
    });
  }

  /** 第 1 步：選擇來源（Excel／CSV 檔或貼上） */
  function sourceStep(r) {
    const form = target(h('form', { className: 'form', 'data-testid': 'import-source', novalidate: true }), keyOf(r), 'pending');
    form.addEventListener('submit', (e) => e.preventDefault());
    const file = h('input', { type: 'file', name: 'file', className: 'input', accept: '.xlsx,.csv,.txt' });
    const paste = h('textarea', { name: 'paste', className: 'input textarea', rows: 8, placeholder: '1\t王小明\t0012345\n2\t李小華' });
    const start = (table, source, extra = {}) => {
      impN += 1;
      imp = { key: keyOf(r), epoch: session.context().epoch, stage: 'map', source, table, mapping: detectColumns(table), decisions: {}, token: impN, ...extra };
      bump();
    };
    const readFile = async () => {
      form.querySelector(':scope > .form-error')?.remove();
      const f = file.files?.[0];
      if (!f) { form.append(formError('請先選擇檔案。')); return; }
      const bad = checkFile({ name: f.name, size: f.size });
      if (bad) { form.append(formError(bad.hint === 'xls' ? '不支援舊版 .xls，請在 Excel 中另存為 .xlsx 再匯入。' : PARSE_TEXT[bad.code])); return; }
      const epoch = session.context().epoch;
      try {
        if (f.name.toLowerCase().endsWith('.xlsx')) {
          const { readSheet } = await import('read-excel-file/browser'); // D-58：只有匯入 Excel 時才載入
          const { table, numericCells } = await readXlsxTable(f, readSheet);
          if (epoch !== session.context().epoch) return;
          start(table, 'import', { fileName: f.name, encoding: null, numericCells });
        } else {
          const { table, encoding, issues } = readCsv(new Uint8Array(await f.arrayBuffer()));
          if (epoch !== session.context().epoch) return;
          // 編碼錯誤、雙引號沒有關閉：擋下，不以猜測的內容匯入（PR #15 REV-048）
          if (issues.length) { form.append(formError(issues.map((i) => PARSE_TEXT[i.code]).join(' '))); return; }
          start(table, 'import', { fileName: f.name, encoding, numericCells: [] });
        }
      } catch {
        if (epoch === session.context().epoch) form.append(formError('無法讀取這個檔案。請確認是 .xlsx 或 .csv，且沒有設定密碼。'));
      }
    };
    form.append(
      h('h2', { className: 'section-title' }, '1. 選擇來源'),
      h('p', { className: 'hint' }, `檔案只在這台裝置的瀏覽器中讀取，不會上傳。一次最多 ${MAX_ROWS} 人、檔案 2 MB 以內。學號欄請設為「文字」格式，才能保留開頭的 0。`),
      field('名冊檔案（.xlsx、.csv）', file),
      h('div', { className: 'actions' }, h('button', { type: 'button', className: 'btn btn-primary', 'data-testid': 'import-read-file', onClick: () => { void readFile(); } }, '讀取檔案')),
      field('或貼上名冊（每行：座號 姓名［學號］，以 Tab、逗號或空白分隔）', paste),
      h('div', { className: 'actions' }, h('button', {
        type: 'button', className: 'btn', 'data-testid': 'import-read-paste', onClick: () => {
          form.querySelector(':scope > .form-error')?.remove();
          const table = parsePasted(paste.value).filter((x) => x.length);
          if (!table.length) { form.append(formError('請先貼上名冊。')); return; }
          start(table, 'paste', { fileName: null, encoding: null });
        },
      }, '讀取貼上的內容')));
    return form;
  }

  /** 第 2 步：欄位對應 */
  function mapStep(r, cur) {
    const form = target(h('form', { className: 'form', 'data-testid': 'import-mapping', novalidate: true }), keyOf(r), `t${cur.token}`);
    form.addEventListener('submit', (e) => e.preventDefault());
    const width = Math.max(1, ...cur.table.map((row) => row.length));
    const head = cur.table[0] ?? [];
    const opts = [['', '（沒有）'], ...Array.from({ length: width }, (_, i) => [String(i), `第 ${i + 1} 欄${head[i] ? `（${String(head[i]).slice(0, 10)}）` : ''}`])];
    const seatSel = select('seatCol', opts, cur.mapping.seat >= 0 ? cur.mapping.seat : '', { 'aria-label': '座號欄' });
    const nameSel = select('nameCol', opts, cur.mapping.name >= 0 ? cur.mapping.name : '', { 'aria-label': '姓名欄' });
    const numSel = select('numberCol', opts, cur.mapping.number ?? '', { 'aria-label': '學號欄' });
    const headerBox = h('input', { type: 'checkbox', name: 'hasHeader', checked: cur.mapping.hasHeader });
    const toNum = (v) => (v === '' ? null : Number(v));
    const preview = () => {
      form.querySelector(':scope > .form-error')?.remove();
      const mapping = { hasHeader: headerBox.checked, seat: toNum(seatSel.value) ?? -1, name: toNum(nameSel.value) ?? -1, number: toNum(numSel.value) };
      const parsed = toRosterRows(cur.table, mapping, { numericCells: cur.numericCells ?? [] });
      if (parsed.issues.length) { form.append(formError(parsed.issues.map((i) => PARSE_TEXT[i.code]).join(' '))); return; }
      const o = begin(form);
      if (!o) return;
      void prepare(o, async () => {
        let full;
        let known;
        try {
          full = await readAs(o, (db, hooks) => readRosterFull(db, o.workspaceId, r.classId, { hooks }));
          known = await readAs(o, (db, hooks) => findStudentsByNumber(db, o.workspaceId, parsed.rows.map((x) => x.studentNumber), { hooks }));
        } catch (err) {
          if (alive(o)) { readFailed(err, o); form.append(formError('無法讀取目前的名冊，請稍後再試。')); }
          return;
        }
        if (!alive(o) || imp !== cur) return;
        // 新的預覽＝新的 token：先前對學號的確認（numberAck）不沿用（PR #15 REV-048）
        imp = { ...cur, stage: 'preview', mapping, rows: parsed.rows, warnings: parsed.warnings, existing: existingOf(full), known, decisions: {}, token: ++impN, numberAck: null };
        bump();
      });
    };
    form.append(
      h('h2', { className: 'section-title' }, '2. 欄位對應'),
      h('p', { className: 'hint', 'data-testid': 'import-source-info' }, [
        cur.fileName ? `檔案：${cur.fileName}` : '來源：貼上的內容',
        cur.encoding ? `採用編碼：${cur.encoding === 'big5' ? 'Big5（繁體中文）' : 'UTF-8'}` : null,
        `共 ${cur.table.length} 列`,
      ].filter(Boolean).join('｜')),
      h('label', { className: 'radio' }, headerBox, '第一列是標題'),
      field('座號欄', seatSel), field('姓名欄', nameSel), field('學號欄（選填）', numSel),
      h('div', { className: 'actions' },
        h('button', { type: 'button', className: 'btn btn-primary', ...gate(), 'data-testid': 'import-preview', onClick: preview }, '預覽'),
        h('button', { type: 'button', className: 'btn', onClick: () => { imp = null; bump(); } }, '重新選擇來源')));
    return form;
  }

  /** 第 3 步：預覽與確認（D-44 的逐筆選擇） */
  function previewStep(r, cur) {
    const form = target(h('form', { className: 'form', 'data-testid': 'import-preview-form', novalidate: true }), keyOf(r), `t${cur.token}`);
    form.addEventListener('submit', (e) => e.preventDefault());
    const plan = planRosterImport({ rows: cur.rows, existing: cur.existing, knownNumbers: cur.known, decisions: cur.decisions });
    // 需要老師選擇的列（不論是否已選）：已選的也保留選項，可以改選。已選的列以「去掉這一列的選擇」重新計算候選人
    // （同一份來源中的同名列，要等前面的列決定新增後才成為候選人；REV-045）
    const asked = new Map(plan.pending.map((d) => [d.index, d]));
    for (const k of Object.keys(cur.decisions).map(Number)) {
      const { [k]: _, ...others } = cur.decisions;
      const d = planRosterImport({ rows: cur.rows, existing: cur.existing, knownNumbers: cur.known, decisions: others }).pending.find((x) => x.index === k);
      if (d) asked.set(k, d);
    }
    const byIndex = new Map();
    for (const e of plan.errors) if (!byIndex.has(e.index)) byIndex.set(e.index, { kind: 'error', d: e });
    for (const d of plan.pending) byIndex.set(d.index, { kind: 'pending', d });
    for (const d of plan.duplicates) byIndex.set(d.index, { kind: 'skip', d });
    const lines = cur.rows.map((row, i) => {
      const s = byIndex.get(i) ?? { kind: 'new' };
      let result;
      const ask = asked.get(i);
      if (ask && s.kind !== 'error') {
        const c = ask.candidates.map((x) => candidateText(x, cur.rows)).join('、');
        const radio = (v, label) => h('label', { className: 'radio' },
          // 只有仍然有效的決定（綁定的候選人與現在相同）才顯示為已選（REV-045-R2）
          h('input', { type: 'radio', name: `decision-${i}`, value: v, checked: !waiting && cur.decisions[i]?.choice === v, onChange: () => { if (imp !== cur) return; cur.decisions[i] = bindDecision(ask, v); bump(); } }), label);
        const waiting = plan.pending.find((x) => x.index === i);
        result = h('div', {}, `${ask.candidates.some((x) => x.rowIndex !== undefined) ? '名冊或本次來源中已有' : '名冊中已有'} ${c}：`, radio('same', '同一人（不新增）'), radio('different', '不同人（新增）'),
          waiting?.stale ? h('p', { className: 'form-error', 'data-testid': 'decision-stale' }, '候選人已變更（前面的列或名冊改變），原本的選擇不再適用，請重新選擇。') : null);
      } else if (s.kind === 'new') result = '新增';
      else result = ROW_TEXT[s.d.code]?.(s.d, cur.rows) ?? s.d.code;
      return h('tr', { dataset: { row: String(row.rowNo), status: s.kind } },
        h('td', {}, String(row.rowNo)), h('td', {}, Number.isNaN(row.seatNo) ? '—' : String(row.seatNo)), h('td', {}, row.displayName || '—'),
        h('td', { className: 'student-number' }, row.studentNumber ?? '—'), h('td', {}, result));
    });
    // Excel 的學號是數字儲存格：老師必須明確確認預覽中的學號（PR #15 REV-048 負責人方案 A）；確認綁定這一次預覽（token）
    const numeric = cur.warnings.find((w) => w.code === 'NUMERIC_STUDENT_NUMBER');
    const acked = !numeric || cur.numberAck === cur.token;
    const blocked = plan.errors.length ? `有 ${new Set(plan.errors.map((e) => e.index)).size} 列需要修正來源後再匯入。`
      : plan.pending.length ? `還有 ${plan.pending.length} 列需要選擇「同一人」或「不同人」。`
        : !plan.items.length ? '沒有要新增的學生。'
          : !acked ? '請先核對學號（Excel 的數字儲存格），勾選確認後才能匯入。' : null;
    const confirm = h('button', {
      type: 'button', className: 'btn btn-primary', ...gate(), 'data-testid': 'import-confirm',
      onClick: () => {
        const o = begin(form);
        if (!o || imp !== cur) return;
        // 確認時一次凍結整個計畫（批次、operationId、學生與在籍 ID；REV-010）
        if (numeric && cur.numberAck !== cur.token) return;
        const final = planRosterImport({ rows: cur.rows, existing: cur.existing, knownNumbers: cur.known, decisions: cur.decisions });
        if (final.errors.length || final.pending.length || !final.items.length) return;
        sendImport(o, form, r.classId, `匯入名冊（${final.items.length} 人）`, final, cur.source === 'paste' ? 'paste' : 'import');
      },
    }, `確認匯入 ${plan.items.length} 人`);
    if (blocked) confirm.dataset.blocked = '1';
    form.append(...[
      h('h2', { className: 'section-title' }, '3. 預覽與確認'),
      h('p', { 'data-testid': 'import-summary', role: 'status' },
        `新增 ${plan.items.length} 人｜不新增 ${plan.duplicates.length} 人｜需要選擇 ${plan.pending.length} 列｜錯誤 ${new Set(plan.errors.map((e) => e.index)).size} 列`),
      ...cur.warnings.filter((w) => w.code !== 'NUMERIC_STUDENT_NUMBER').map((w) => h('p', { className: 'notice notice-unknown', 'data-testid': 'import-warning' },
        w.code === 'NUMBER_LENGTH_VARIES' ? `學號長度不一致（${w.lengths.join('、')} 字）。如果學號應該有開頭的 0，請在 Excel 中把學號欄設為「文字」格式後重新匯入。` : w.code)),
      numeric ? numberCheck(cur, numeric) : null,
      h('div', { className: 'table-scroll' }, h('table', { className: 'grid', 'data-testid': 'import-rows' },
        h('thead', {}, h('tr', {}, ...['來源列', '座號', '姓名', '學號', '結果'].map((t) => h('th', { scope: 'col' }, t)))),
        h('tbody', {}, ...lines))),
      blocked ? h('p', { className: 'notice', 'data-testid': 'import-blocked' }, blocked) : null,
      h('div', { className: 'actions' }, confirm, h('button', { type: 'button', className: 'btn', onClick: () => { imp = { ...cur, stage: 'map', token: ++impN }; bump(); } }, '回到欄位對應'))]
      // DOM 的 append 會把 null 變成文字「null」：只加入實際的節點（PR #15 第 2 輪）
      .filter((x) => x !== null && x !== undefined));
    if (blocked) confirm.disabled = true;
    return form;
  }

  /** Excel 學號是數字儲存格的警告與確認（REV-048）：不補零、不猜測；預覽中顯示的值就是會寫入的學號 */
  function numberCheck(cur, w) {
    const rowList = w.rowNos.length > 10 ? `${w.rowNos.slice(0, 10).join('、')} 等 ${w.rowNos.length} 列` : w.rowNos.join('、');
    const box = h('input', {
      type: 'checkbox', name: 'numberAck', 'data-testid': 'import-number-ack', checked: cur.numberAck === cur.token,
      onChange: (e) => { if (imp === cur) { cur.numberAck = e.target.checked ? cur.token : null; bump(); } },
    });
    return h('div', { className: 'notice notice-unknown', 'data-testid': 'import-number-warning' },
      h('p', {}, `第 ${rowList} 列的學號在 Excel 中是「數字」儲存格。開頭的 0 不會存在檔案中（例如顯示為 0012345 的學號，檔案中是 12345），`
        + '網站不會自動補 0，也不會猜測。請核對下表「學號」欄是否正確；不正確時，請在 Excel 中把學號欄設為「文字」格式、重新輸入後再匯入。'),
      h('label', { className: 'radio' }, box, '我已核對下表的學號，內容正確'));
  }

  return { viewRoster, viewImport, reset };
}

