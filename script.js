(() => {
  // --- State ---
  let rawRows = [];        // parsed rows (array of objects)
  let headers = [];        // CSV headers
  let summary = [];        // [{ name, count, sum }]
  let excludedSet = new Set(["completed","complete","finished","finish","done","closed"]);
  let chosenCols = { name: "", status: "", value: "" };
  let hasValueCol = false;

  // --- Elements ---
  const fileInput = document.getElementById('fileInput');
  const dropzone = document.getElementById('dropzone');
  const fileInfo = document.getElementById('fileInfo');
  const parseStatus = document.getElementById('parseStatus');

  const nameColSel = document.getElementById('nameCol');
  const statusColSel = document.getElementById('statusCol');
  const valueColSel = document.getElementById('valueCol');
  const stripValueSel = document.getElementById('stripValue');

  const excludedInput = document.getElementById('excludedInput');
  const chips = document.getElementById('chips');

  const processBtn = document.getElementById('processBtn');
  const exportCsvBtn = document.getElementById('exportCsvBtn');
  const resetBtn = document.getElementById('resetBtn');

  const metricTotal = document.getElementById('metricTotal');
  const metricExcluded = document.getElementById('metricExcluded');
  const metricCounted = document.getElementById('metricCounted');
  const metricUnique = document.getElementById('metricUnique');

  const notes = document.getElementById('notes');
  const tableWrap = document.getElementById('tableWrap');
  const tbody = document.getElementById('tbody');
  const thValue = document.getElementById('thValue');
  const totalValueCell = document.getElementById('totalValue');
  const totalJobsCell = document.getElementById('totalJobs');
  const noStatusWarning = document.getElementById('noStatusWarning');

  // --- Persistence ---
  const SETTINGS_KEY = "jobs_summary_settings_v1";

  function saveSettings() {
    const payload = {
      chosenCols,
      excluded: Array.from(excludedSet),
      stripValue: stripValueSel.value
    };
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(payload));
    } catch { /* ignore */ }
  }

  function loadSettings() {
    try {
      const raw = localStorage.getItem(SETTINGS_KEY);
      if (!raw) return;
      const obj = JSON.parse(raw);
      if (obj?.excluded?.length) {
        excludedSet = new Set(obj.excluded.map(s => String(s).toLowerCase()));
      }
      if (obj?.chosenCols) {
        chosenCols = { ...chosenCols, ...obj.chosenCols };
      }
      if (obj?.stripValue) {
        stripValueSel.value = obj.stripValue;
      }
    } catch { /* ignore */ }
  }

  loadSettings();
  renderExcludedChips();

  // --- Helpers ---
  function sanitizeHeader(h) { return String(h ?? "").trim(); }
  function sanitizeStatus(s) {
    return String(s ?? "").toLowerCase().trim();
  }
  function shouldExcludeStatus(statusStr) {
    if (!statusStr) return false;
    const s = sanitizeStatus(statusStr);
    for (const ex of excludedSet) {
      if (!ex) continue;
      if (s.includes(ex)) return true;
    }
    return false;
  }
  function numFromValue(val) {
    if (val == null || val === "") return 0;
    const s = String(val);
    if (stripValueSel.value === "true") {
      // remove $, commas, spaces
      const cleaned = s.replace(/[\$,]/g, "").trim();
      const n = Number(cleaned);
      return Number.isFinite(n) ? n : 0;
    }
    const n = Number(s);
    return Number.isFinite(n) ? n : 0;
  }
  function formatNumber(n) {
    return new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 }).format(n);
  }
  function guessNameHeader(hs) {
    const re = /(name|tech|technician|employee|assigned|assignee|worker|lead|owner|person)/i;
    return hs.find(h => re.test(h)) ?? hs[0] ?? "";
  }
  function guessStatusHeader(hs) {
    const re = /(status|state|stage|progress|job\s*status)/i;
    return hs.find(h => re.test(h)) ?? "";
  }
  function guessValueHeader(hs) {
    const re = /(hours|value|amount|price|pay|cost|total|sum)/i;
    return hs.find(h => re.test(h)) ?? "";
  }

  function populateSelectOptions(select, hs, selected) {
    select.innerHTML = "";
    const opt0 = document.createElement('option');
    opt0.value = "";
    opt0.textContent = "(None)";
    select.appendChild(opt0);

    hs.forEach(h => {
      const opt = document.createElement('option');
      opt.value = h;
      opt.textContent = h;
      if (selected && selected === h) opt.selected = true;
      select.appendChild(opt);
    });
  }

  function renderExcludedChips() {
    chips.innerHTML = "";
    Array.from(excludedSet).sort().forEach(token => {
      const el = document.createElement('span');
      el.className = 'chip';
      el.innerHTML = `<span>${token}</span><button title="Remove" data-token="${token}">×</button>`;
      chips.appendChild(el);
    });
  }

  chips.addEventListener('click', (e) => {
    if (e.target.tagName === 'BUTTON' && e.target.dataset.token) {
      excludedSet.delete(e.target.dataset.token);
      renderExcludedChips();
      saveSettings();
    }
  });

  excludedInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      const v = excludedInput.value.trim().toLowerCase();
      if (v) {
        excludedSet.add(v);
        excludedInput.value = "";
        renderExcludedChips();
        saveSettings();
      }
    }
  });

  [nameColSel, statusColSel, valueColSel, stripValueSel].forEach(sel => {
    sel.addEventListener('change', () => {
      chosenCols.name = nameColSel.value;
      chosenCols.status = statusColSel.value;
      chosenCols.value = valueColSel.value;
      hasValueCol = Boolean(chosenCols.value);
      saveSettings();
    });
  });

  resetBtn.addEventListener('click', () => {
    rawRows = [];
    headers = [];
    summary = [];
    fileInput.value = "";
    fileInfo.textContent = "No file loaded yet.";
    parseStatus.textContent = "";
    processBtn.disabled = true;
    exportCsvBtn.disabled = true;
    tableWrap.classList.add('hidden');
    noStatusWarning.classList.add('hidden');
    notes.textContent = "";
    metricTotal.textContent = "Total rows: 0";
    metricExcluded.textContent = "Excluded (status): 0";
    metricCounted.textContent = "Counted rows: 0";
    metricUnique.textContent = "Unique names: 0";
  });

  // --- Drag & drop ---
  function handleFiles(files) {
    if (!files || !files.length) return;
    const file = files[0];
    fileInfo.textContent = `Loaded: ${file.name} (${formatNumber(file.size)} bytes)`;
    parseCsv(file);
  }

  dropzone.addEventListener('dragover', (e) => {
    e.preventDefault();
    dropzone.classList.add('dragover');
  });
  dropzone.addEventListener('dragleave', () => dropzone.classList.remove('dragover'));
  dropzone.addEventListener('drop', (e) => {
    e.preventDefault();
    dropzone.classList.remove('dragover');
    handleFiles(e.dataTransfer.files);
  });
  dropzone.addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', () => handleFiles(fileInput.files));

  // --- CSV Parsing ---
  function parseCsv(file) {
    parseStatus.textContent = "Parsing...";
    Papa.parse(file, {
      header: true,
      skipEmptyLines: true,
      transformHeader: sanitizeHeader,
      dynamicTyping: false, // we’ll parse value column ourselves
      complete: (res) => {
        if (res.errors && res.errors.length) {
          parseStatus.textContent = `Parsed with ${res.errors.length} issue(s). First: ${res.errors[0].message}`;
        } else {
          parseStatus.textContent = "Parsed OK.";
        }
        rawRows = res.data || [];
        headers = extractHeaders(rawRows);
        setupColumnSelectors(headers);
        processBtn.disabled = false;
      },
      error: (err) => {
        parseStatus.textContent = `Parse error: ${err?.message || err}`;
        processBtn.disabled = true;
      }
    });
  }

  function extractHeaders(rows) {
    const set = new Set();
    for (const r of rows) {
      Object.keys(r || {}).forEach(k => set.add(sanitizeHeader(k)));
    }
    return Array.from(set);
  }

  function setupColumnSelectors(hs) {
    // Guess selections (use saved if still present in headers)
    const guessedName = hs.includes(chosenCols.name) ? chosenCols.name : guessNameHeader(hs);
    const guessedStatus = hs.includes(chosenCols.status) ? chosenCols.status : guessStatusHeader(hs);
    const guessedValue = hs.includes(chosenCols.value) ? chosenCols.value : guessValueHeader(hs);

    chosenCols = { name: guessedName, status: guessedStatus, value: guessedValue };
    hasValueCol = Boolean(chosenCols.value);

    populateSelectOptions(nameColSel, hs, chosenCols.name);
    populateSelectOptions(statusColSel, hs, chosenCols.status);
    populateSelectOptions(valueColSel, hs, chosenCols.value);

    // save
    saveSettings();

    // UX note
    if (!chosenCols.status) {
      notes.textContent = "No obvious status column detected. You can choose one to enable exclusion.";
    } else {
      notes.textContent = `Using status: “${chosenCols.status}”.`;
    }
  }

  // --- Processing ---
  processBtn.addEventListener('click', () => {
    if (!rawRows.length) return;
    const nameKey = chosenCols.name || "";
    const statusKey = chosenCols.status || "";
    const valueKey = chosenCols.value || "";

    const counts = new Map(); // name → { count, sum }
    let total = 0;
    let excluded = 0;

    for (const row of rawRows) {
      total += 1;
      const statusVal = statusKey ? row[statusKey] : undefined;
      const exclude = statusKey ? shouldExcludeStatus(statusVal) : false;

      if (exclude) {
        excluded += 1;
        continue;
      }

      let name = String(row[nameKey] ?? "").trim();
      if (!name) name = "(Unassigned)";

      const curr = counts.get(name) || { count: 0, sum: 0 };
      curr.count += 1;
      if (valueKey) {
        curr.sum += numFromValue(row[valueKey]);
      }
      counts.set(name, curr);
    }

    // Build summary array and sort by count desc, then name asc
    summary = Array.from(counts.entries()).map(([name, data]) => ({
      name,
      count: data.count,
      sum: data.sum
    })).sort((a, b) => {
      if (b.count !== a.count) return b.count - a.count;
      return a.name.localeCompare(b.name);
    });

    // Render table
    renderTable();

    // Metrics
    metricTotal.textContent = `Total rows: ${formatNumber(total)}`;
    metricExcluded.textContent = `Excluded (status): ${formatNumber(excluded)}`;
    metricCounted.textContent = `Counted rows: ${formatNumber(total - excluded)}`;
    metricUnique.textContent = `Unique names: ${formatNumber(summary.length)}`;

    // Status/notes
    if (!statusKey) {
      noStatusWarning.classList.remove('hidden');
    } else {
      noStatusWarning.classList.add('hidden');
    }

    exportCsvBtn.disabled = summary.length === 0;
  });

  function renderTable() {
    const useValue = Boolean(chosenCols.value);
    // Toggle value column visibility
    thValue.classList.toggle('hidden', !useValue);
    totalValueCell.classList.toggle('hidden', !useValue);

    tbody.innerHTML = "";
    let totalJobs = 0;
    let totalValue = 0;

    for (const row of summary) {
      const tr = document.createElement('tr');
      const tdName = document.createElement('td');
      const tdCount = document.createElement('td');
      tdName.textContent = row.name;
      tdCount.textContent = formatNumber(row.count);
      tr.appendChild(tdName);
      tr.appendChild(tdCount);

      if (useValue) {
        const tdSum = document.createElement('td');
        tdSum.textContent = formatNumber(row.sum);
        tr.appendChild(tdSum);
        totalValue += row.sum;
      }

      tbody.appendChild(tr);
      totalJobs += row.count;
    }

    totalJobsCell.textContent = formatNumber(totalJobs);
    if (useValue) totalValueCell.textContent = formatNumber(totalValue);

    tableWrap.classList.toggle('hidden', summary.length === 0);

    // Update notes
    const parts = [];
    if (chosenCols.name) parts.push(`Name: “${chosenCols.name}”`);
    if (chosenCols.status) parts.push(`Status: “${chosenCols.status}”`);
    if (chosenCols.value) parts.push(`Value: “${chosenCols.value}”`);
    notes.textContent = parts.length ? `Columns → ${parts.join("  •  ")}` : "Columns not set.";
  }

  // --- Export CSV ---
  exportCsvBtn.addEventListener('click', () => {
    if (!summary.length) return;
    const includeValue = Boolean(chosenCols.value);

    let csv = "Name,Jobs";
    if (includeValue) csv += ",SumValue";
    csv += "\n";

    for (const row of summary) {
      const name = row.name.replace(/"/g, '""');
      const count = row.count;
      if (includeValue) {
        csv += `"${name}",${count},${row.sum}\n`;
      } else {
        csv += `"${name}",${count}\n`;
      }
    }

    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const ts = new Date().toISOString().slice(0,19).replace(/[:T]/g,'-');
    a.href = url;
    a.download = `jobs-summary-${ts}.csv`;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    }, 0);
  });

  // Initial info
  if (excludedSet.size) {
    // already rendered chips on load
  } else {
    // Seed defaults if somehow empty
    ["completed","complete","finished","finish","done","closed"].forEach(s => excludedSet.add(s));
    renderExcludedChips();
  }
})();