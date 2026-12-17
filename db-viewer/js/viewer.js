const state = {
  tables: [],
  activeTable: null,
  activeTab: 'browse',
  tableDetails: null,
  page: 1,
  limit: 50,
  search: '',
  modalMode: 'create',
  editingRow: null
};

const els = {
  dbPathLabel: document.getElementById('dbPathLabel'),
  tableCountBadge: document.getElementById('tableCountBadge'),
  tableSearchInput: document.getElementById('tableSearchInput'),
  tableList: document.getElementById('tableList'),
  globalAlert: document.getElementById('globalAlert'),
  activeTableTitle: document.getElementById('activeTableTitle'),
  activeTableStats: document.getElementById('activeTableStats'),
  tabBrowse: document.getElementById('tabBrowse'),
  tabStructure: document.getElementById('tabStructure'),
  tabSql: document.getElementById('tabSql'),
  rowSearchInput: document.getElementById('rowSearchInput'),
  pageSizeSelect: document.getElementById('pageSizeSelect'),
  dataGrid: document.getElementById('dataGrid'),
  paginationInfo: document.getElementById('paginationInfo'),
  pageIndicator: document.getElementById('pageIndicator'),
  prevPageBtn: document.getElementById('prevPageBtn'),
  nextPageBtn: document.getElementById('nextPageBtn'),
  structureTable: document.getElementById('structureTable'),
  fkTable: document.getElementById('fkTable'),
  indexTable: document.getElementById('indexTable'),
  sqlEditor: document.getElementById('sqlEditor'),
  sqlMetaInfo: document.getElementById('sqlMetaInfo'),
  sqlResultWrap: document.getElementById('sqlResultWrap'),
  sqlResultMessage: document.getElementById('sqlResultMessage'),
  sqlResultTable: document.getElementById('sqlResultTable'),
  rowEditorModal: document.getElementById('rowEditorModal'),
  rowEditorForm: document.getElementById('rowEditorForm'),
  rowModalTitle: document.getElementById('rowModalTitle'),
  modalAlert: document.getElementById('modalAlert'),
  modalFields: document.getElementById('modalFields')
};

function showAlert(target, message, isSuccess = false) {
  if (!message) {
    target.textContent = '';
    target.classList.add('hidden');
    return;
  }
  target.textContent = message;
  target.className = isSuccess ? 'alert alert-success' : 'alert';
  target.classList.remove('hidden');
}

async function apiJson(url, options = {}) {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options
  });
  const payload = await res.json();
  if (!res.ok || !payload.success) {
    throw new Error(payload.message || `HTTP ${res.status}`);
  }
  return payload.data;
}

function createCell(text, { isNull = false, className = '' } = {}) {
  const td = document.createElement('td');
  if (className) td.className = className;
  if (isNull) {
    const span = document.createElement('span');
    span.className = 'null-val';
    span.textContent = 'NULL';
    td.appendChild(span);
  } else {
    td.textContent = String(text);
    td.title = String(text);
  }
  return td;
}

function renderSidebar() {
  const filter = els.tableSearchInput.value.trim().toLowerCase();
  const visible = state.tables.filter((t) => t.name.toLowerCase().includes(filter));
  els.tableCountBadge.textContent = String(state.tables.length);
  els.tableList.innerHTML = '';

  for (const tbl of visible) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `nav-table-btn${tbl.name === state.activeTable ? ' active' : ''}`;
    btn.dataset.table = tbl.name;

    const nameSpan = document.createElement('span');
    nameSpan.textContent = tbl.name;
    const countSpan = document.createElement('span');
    countSpan.className = 'nav-row-count';
    countSpan.textContent = String(tbl.rowCount);

    btn.append(nameSpan, countSpan);
    btn.addEventListener('click', () => selectTable(tbl.name));
    els.tableList.appendChild(btn);
  }
}

function renderBrowseGrid(details) {
  const thead = els.dataGrid.querySelector('thead');
  const tbody = els.dataGrid.querySelector('tbody');
  thead.innerHTML = '';
  tbody.innerHTML = '';

  const headRow = document.createElement('tr');
  const actionTh = document.createElement('th');
  actionTh.textContent = 'Aksi';
  headRow.appendChild(actionTh);

  for (const col of details.columns) {
    const th = document.createElement('th');
    th.textContent = col.name;
    if (col.pk > 0) {
      const pk = document.createElement('span');
      pk.className = 'pk-tag';
      pk.textContent = 'PK';
      th.appendChild(pk);
    }
    headRow.appendChild(th);
  }
  thead.appendChild(headRow);

  if (details.rows.length === 0) {
    const emptyTr = document.createElement('tr');
    const emptyTd = document.createElement('td');
    emptyTd.colSpan = Math.max(1, details.columns.length + 1);
    emptyTd.textContent = 'Tidak ada baris data yang cocok.';
    emptyTr.appendChild(emptyTd);
    tbody.appendChild(emptyTr);
  } else {
    for (const row of details.rows) {
      tbody.appendChild(buildDataRow(details, row));
    }
  }

  const totalPages = Math.max(1, Math.ceil(details.total / details.limit));
  const startIdx = details.total === 0 ? 0 : (details.page - 1) * details.limit + 1;
  const endIdx = Math.min(details.total, details.page * details.limit);

  els.activeTableStats.textContent = `${details.total} baris`;
  els.paginationInfo.textContent = `Menampilkan ${startIdx}–${endIdx} dari ${details.total} baris`;
  els.pageIndicator.textContent = `Hal ${details.page} / ${totalPages}`;
  els.prevPageBtn.disabled = details.page <= 1;
  els.nextPageBtn.disabled = details.page >= totalPages;
}

function buildDataRow(details, row) {
  const tr = document.createElement('tr');
  const actionTd = document.createElement('td');
  const wrap = document.createElement('div');
  wrap.className = 'row-actions';

  const editBtn = document.createElement('button');
  editBtn.type = 'button';
  editBtn.className = 'btn btn-secondary btn-sm';
  editBtn.textContent = 'Edit';
  editBtn.addEventListener('click', () => openRowModal('edit', row));

  const delBtn = document.createElement('button');
  delBtn.type = 'button';
  delBtn.className = 'btn btn-danger-outline btn-sm';
  delBtn.textContent = 'Hapus';
  delBtn.addEventListener('click', () => deleteRow(details, row));

  wrap.append(editBtn, delBtn);
  actionTd.appendChild(wrap);
  tr.appendChild(actionTd);

  for (const col of details.columns) {
    const val = row[col.name];
    tr.appendChild(createCell(val, { isNull: val === null || val === undefined }));
  }
  return tr;
}

function renderStructure(details) {
  const colBody = els.structureTable.querySelector('tbody');
  const fkBody = els.fkTable.querySelector('tbody');
  const idxBody = els.indexTable.querySelector('tbody');
  colBody.innerHTML = '';
  fkBody.innerHTML = '';
  idxBody.innerHTML = '';

  for (const c of details.columns) {
    const tr = document.createElement('tr');
    tr.append(
      createCell(c.cid),
      createCell(c.name),
      createCell(c.type || 'ANY'),
      createCell(c.notnull ? 'Ya' : 'Tidak'),
      createCell(c.dflt_value, { isNull: c.dflt_value === null }),
      createCell(c.pk > 0 ? `PK #${c.pk}` : '-')
    );
    colBody.appendChild(tr);
  }

  if (details.foreignKeys.length === 0) {
    const tr = document.createElement('tr');
    const td = createCell('Tidak ada foreign key');
    td.colSpan = 4;
    tr.appendChild(td);
    fkBody.appendChild(tr);
  } else {
    for (const fk of details.foreignKeys) {
      const tr = document.createElement('tr');
      tr.append(
        createCell(fk.from),
        createCell(fk.table),
        createCell(fk.to),
        createCell(`${fk.on_update} / ${fk.on_delete}`)
      );
      fkBody.appendChild(tr);
    }
  }

  if (details.indexes.length === 0) {
    const tr = document.createElement('tr');
    const td = createCell('Tidak ada index');
    td.colSpan = 3;
    tr.appendChild(td);
    idxBody.appendChild(tr);
  } else {
    for (const idx of details.indexes) {
      const tr = document.createElement('tr');
      tr.append(
        createCell(idx.name),
        createCell(idx.unique ? 'Ya' : 'Tidak'),
        createCell(idx.origin || '-')
      );
      idxBody.appendChild(tr);
    }
  }
}

async function loadMeta({ preserveSelection = true } = {}) {
  try {
    const meta = await apiJson('/api/meta');
    els.dbPathLabel.textContent = meta.dbPath;
    state.tables = meta.tables || [];

    if (!meta.exists) {
      showAlert(els.globalAlert, 'File database belum dibuat. Pastikan backend sudah berjalan atau jalankan npm run seed.');
      renderSidebar();
      return;
    }

    showAlert(els.globalAlert, '');
    if (!preserveSelection || !state.tables.some((t) => t.name === state.activeTable)) {
      state.activeTable = state.tables[0]?.name || null;
    }
    renderSidebar();
    if (state.activeTable) {
      await loadActiveTable();
    }
  } catch (err) {
    showAlert(els.globalAlert, err.message);
  }
}

async function loadActiveTable() {
  if (!state.activeTable) return;
  els.activeTableTitle.textContent = state.activeTable;
  try {
    const params = new URLSearchParams({
      page: String(state.page),
      limit: String(state.limit),
      search: state.search
    });
    const details = await apiJson(`/api/tables/${encodeURIComponent(state.activeTable)}?${params.toString()}`);
    state.tableDetails = details;
    renderBrowseGrid(details);
    renderStructure(details);
    showAlert(els.globalAlert, '');
  } catch (err) {
    showAlert(els.globalAlert, err.message);
  }
}

async function selectTable(tableName) {
  state.activeTable = tableName;
  state.page = 1;
  state.search = '';
  els.rowSearchInput.value = '';
  renderSidebar();
  await loadActiveTable();
}

function buildRowLocator(details, row) {
  if (details.primaryKeys.length > 0) {
    const pk = {};
    for (const key of details.primaryKeys) {
      pk[key] = row[key];
    }
    return { pk };
  }
  return { rowid: row.__rowid__ };
}

async function deleteRow(details, row) {
  const label = details.primaryKeys.length > 0
    ? details.primaryKeys.map((k) => `${k}=${row[k]}`).join(', ')
    : `rowid=${row.__rowid__}`;
  if (!window.confirm(`Hapus baris (${label}) dari tabel ${details.table}?`)) return;

  try {
    await apiJson(`/api/tables/${encodeURIComponent(details.table)}/rows`, {
      method: 'DELETE',
      body: JSON.stringify(buildRowLocator(details, row))
    });
    await loadMeta({ preserveSelection: true });
  } catch (err) {
    showAlert(els.globalAlert, `Gagal menghapus baris: ${err.message}`);
  }
}

function openRowModal(mode, row = null) {
  if (!state.tableDetails) return;
  state.modalMode = mode;
  state.editingRow = row;
  els.rowModalTitle.textContent = mode === 'create'
    ? `Tambah Baris ke ${state.tableDetails.table}`
    : `Edit Baris (${state.tableDetails.table})`;
  showAlert(els.modalAlert, '');
  els.modalFields.innerHTML = '';

  for (const col of state.tableDetails.columns) {
    const fieldRow = document.createElement('div');
    fieldRow.className = 'field-row';

    const labelRow = document.createElement('div');
    labelRow.className = 'field-label-row';
    const label = document.createElement('label');
    label.htmlFor = `colInput_${col.name}`;
    label.textContent = col.name + (col.pk > 0 ? ' (PK)' : '');
    const typeSpan = document.createElement('span');
    typeSpan.className = 'field-type';
    typeSpan.textContent = `${col.type || 'ANY'}${col.notnull ? ' · NOT NULL' : ''}`;
    labelRow.append(label, typeSpan);

    const wrap = document.createElement('div');
    wrap.className = 'field-input-wrap';
    const input = document.createElement('input');
    input.type = 'text';
    input.id = `colInput_${col.name}`;
    input.className = 'input-control';
    input.dataset.colName = col.name;

    const initialVal = mode === 'edit' && row ? row[col.name] : null;
    const isNullInit = mode === 'edit' ? initialVal === null || initialVal === undefined : col.pk > 0 || !col.notnull;

    input.value = initialVal === null || initialVal === undefined ? '' : String(initialVal);
    if (mode === 'create' && col.pk > 0) {
      input.placeholder = 'Kosongkan untuk auto-increment';
    }

    const nullLabel = document.createElement('label');
    nullLabel.className = 'null-toggle';
    const nullCb = document.createElement('input');
    nullCb.type = 'checkbox';
    nullCb.dataset.nullFor = col.name;
    nullCb.checked = mode === 'edit' && isNullInit;
    input.disabled = nullCb.checked;

    nullCb.addEventListener('change', () => {
      input.disabled = nullCb.checked;
    });

    nullLabel.append(nullCb, document.createTextNode('NULL'));
    wrap.append(input, nullLabel);
    fieldRow.append(labelRow, wrap);
    els.modalFields.appendChild(fieldRow);
  }

  els.rowEditorModal.showModal();
}

function parseFieldValue(rawStr, colType) {
  const upperType = String(colType || '').toUpperCase();
  if (upperType.includes('INT') && /^-?\d+$/.test(rawStr.trim())) {
    return parseInt(rawStr.trim(), 10);
  }
  if ((upperType.includes('REAL') || upperType.includes('FLOAT') || upperType.includes('NUM')) && /^-?\d+(\.\d+)?$/.test(rawStr.trim())) {
    return Number(rawStr.trim());
  }
  return rawStr;
}

async function submitRowModal(event) {
  event.preventDefault();
  if (!state.tableDetails) return;

  const data = {};
  for (const col of state.tableDetails.columns) {
    const input = els.modalFields.querySelector(`[data-col-name="${CSS.escape(col.name)}"]`);
    const nullCb = els.modalFields.querySelector(`[data-null-for="${CSS.escape(col.name)}"]`);
    if (!input || !nullCb) continue;

    if (state.modalMode === 'create' && col.pk > 0 && !nullCb.checked && input.value.trim() === '') {
      continue;
    }

    data[col.name] = nullCb.checked ? null : parseFieldValue(input.value, col.type);
  }

  try {
    if (state.modalMode === 'create') {
      await apiJson(`/api/tables/${encodeURIComponent(state.tableDetails.table)}/rows`, {
        method: 'POST',
        body: JSON.stringify({ data })
      });
    } else {
      await apiJson(`/api/tables/${encodeURIComponent(state.tableDetails.table)}/rows`, {
        method: 'PATCH',
        body: JSON.stringify({ ...buildRowLocator(state.tableDetails, state.editingRow), data })
      });
    }
    els.rowEditorModal.close();
    await loadMeta({ preserveSelection: true });
  } catch (err) {
    showAlert(els.modalAlert, err.message);
  }
}

function renderSqlResult(result) {
  els.sqlResultWrap.classList.remove('hidden');
  const thead = els.sqlResultTable.querySelector('thead');
  const tbody = els.sqlResultTable.querySelector('tbody');
  thead.innerHTML = '';
  tbody.innerHTML = '';

  if (result.mode === 'rows') {
    els.sqlMetaInfo.textContent = `${result.rowCount} baris dikembalikan (${result.durationMs} ms)`;
    showAlert(els.sqlResultMessage, '');

    const tr = document.createElement('tr');
    for (const col of result.columns) {
      const th = document.createElement('th');
      th.textContent = col;
      tr.appendChild(th);
    }
    thead.appendChild(tr);

    for (const row of result.rows) {
      const bodyTr = document.createElement('tr');
      for (const col of result.columns) {
        const val = row[col];
        bodyTr.appendChild(createCell(val, { isNull: val === null || val === undefined }));
      }
      tbody.appendChild(bodyTr);
    }
  } else {
    els.sqlMetaInfo.textContent = `Selesai dalam ${result.durationMs} ms`;
    const msg = result.multiStatement
      ? `Multi-statement SQL berhasil dijalankan (${result.durationMs} ms).`
      : `Query berhasil: ${result.changes} baris terdampak (lastInsertRowid: ${result.lastInsertRowid}).`;
    showAlert(els.sqlResultMessage, msg, true);
  }
}

async function runSqlConsole() {
  const sql = els.sqlEditor.value.trim();
  if (!sql) return;

  try {
    showAlert(els.globalAlert, '');
    const result = await apiJson('/api/query', {
      method: 'POST',
      body: JSON.stringify({ sql })
    });
    renderSqlResult(result);
    if (result.mode === 'exec') {
      await loadMeta({ preserveSelection: true });
    }
  } catch (err) {
    els.sqlResultWrap.classList.add('hidden');
    els.sqlMetaInfo.textContent = '';
    showAlert(els.globalAlert, `SQL Error: ${err.message}`);
  }
}

function switchTab(tabName) {
  state.activeTab = tabName;
  for (const btn of document.querySelectorAll('.tab-btn')) {
    const active = btn.dataset.tab === tabName;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', String(active));
  }
  els.tabBrowse.classList.toggle('hidden', tabName !== 'browse');
  els.tabStructure.classList.toggle('hidden', tabName !== 'structure');
  els.tabSql.classList.toggle('hidden', tabName !== 'sql');
}

function applySqlPreset(kind) {
  const tbl = state.activeTable || 'users';
  const presets = {
    select: `SELECT * FROM "${tbl}" LIMIT 25;`,
    tables: "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name;",
    pragma: `PRAGMA table_info("${tbl}");`,
    update: `UPDATE "${tbl}" SET /* kolom = 'nilai' */ WHERE id = 1;`
  };
  els.sqlEditor.value = presets[kind] || presets.select;
  els.sqlEditor.focus();
}

function bindEvents() {
  els.tableSearchInput.addEventListener('input', renderSidebar);
  document.getElementById('refreshAllBtn').addEventListener('click', () => loadMeta({ preserveSelection: true }));

  for (const btn of document.querySelectorAll('.tab-btn')) {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  }

  document.getElementById('rowSearchBtn').addEventListener('click', () => {
    state.search = els.rowSearchInput.value.trim();
    state.page = 1;
    loadActiveTable();
  });
  els.rowSearchInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      state.search = els.rowSearchInput.value.trim();
      state.page = 1;
      loadActiveTable();
    }
  });
  document.getElementById('rowClearSearchBtn').addEventListener('click', () => {
    els.rowSearchInput.value = '';
    state.search = '';
    state.page = 1;
    loadActiveTable();
  });
  els.pageSizeSelect.addEventListener('change', () => {
    state.limit = parseInt(els.pageSizeSelect.value, 10) || 50;
    state.page = 1;
    loadActiveTable();
  });
  els.prevPageBtn.addEventListener('click', () => {
    if (state.page > 1) {
      state.page -= 1;
      loadActiveTable();
    }
  });
  els.nextPageBtn.addEventListener('click', () => {
    state.page += 1;
    loadActiveTable();
  });

  document.getElementById('addRowBtn').addEventListener('click', () => openRowModal('create'));
  document.getElementById('closeModalBtn').addEventListener('click', () => els.rowEditorModal.close());
  document.getElementById('cancelModalBtn').addEventListener('click', () => els.rowEditorModal.close());
  els.rowEditorForm.addEventListener('submit', submitRowModal);

  for (const chip of document.querySelectorAll('[data-sql-preset]')) {
    chip.addEventListener('click', () => applySqlPreset(chip.dataset.sqlPreset));
  }
  document.getElementById('runSqlBtn').addEventListener('click', runSqlConsole);
  document.getElementById('clearSqlBtn').addEventListener('click', () => {
    els.sqlEditor.value = '';
    els.sqlResultWrap.classList.add('hidden');
    els.sqlMetaInfo.textContent = '';
  });
  els.sqlEditor.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      runSqlConsole();
    }
  });
}

bindEvents();
loadMeta({ preserveSelection: false });
