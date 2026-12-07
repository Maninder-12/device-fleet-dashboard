import {choices, filterDevices, importDevices, mergeDevices, platformLabels, sourceLabels, readCsvFile, remediationCsv, remediationRows, statuses} from './fleet.js';
import {sampleCsv} from './sample.js';

const byId = id => document.getElementById(id);
const controls = {
  search: byId('search'),
  store: byId('store-filter'),
  status: byId('status-filter'),
  platform: byId('platform-filter'),
  source: byId('provider-filter'),
  group: byId('group-filter')
};
const ownershipButtons = document.querySelectorAll('[data-ownership]');
const metricButtons = document.querySelectorAll('[data-status]');
const descriptions = {
  company: ['Company inventory', 'Company-owned devices in the current inventory.'],
  personal: ['Personal devices', 'Personally owned devices in this inventory.'],
  unknown: ['Needs review', 'devices with missing or unrecognized ownership.']
};
const state = {
  dataset: importDevices(sampleCsv),
  source: 'Demo inventory',
  sample: true,
  refreshedAt: null,
  ownership: 'company',
  page: 1,
  importRevision: 0
};

const pageSize = 10;
const missingValue = '\0';
const number = new Intl.NumberFormat('en-US');
const percent = new Intl.NumberFormat('en-US', {style: 'percent', maximumFractionDigits: 1});
const chartLabels = new Map([
  ['compliant', statuses.compliant.label],
  ['noncompliant', statuses.noncompliant.label],
  ['inGracePeriod', statuses.inGracePeriod.label],
  ['notApplicable', statuses.notApplicable.label],
  ['pendingEvaluation', statuses.pendingEvaluation.label],
  ['other', 'Other states']
]);
const chartEntries = new Map();


function element(tag, className, content) {
  const item = document.createElement(tag);
  if (className) item.className = className;
  if (content !== undefined) item.textContent = content;
  return item;
}

function scopeDevices() {
  return filterDevices(state.dataset.devices, {ownership: state.ownership});
}

function currentFilters() {
  return Object.fromEntries(Object.entries(controls).map(([key, control]) => [key, control.value]));
}

function updateOptions(control, allLabel, options) {
  const previous = control.value;
  control.replaceChildren(new Option(allLabel, ''), ...options.map(([value, label]) => new Option(label, value)));
  control.value = options.some(([value]) => value === previous) ? previous : '';
}

function refreshOptions(devices) {
  const detailed = devices.filter(device => !device.summaryOnly);
  const storeOptions = choices(detailed, 'store').map(value => [value, value]);
  const groupOptions = choices(detailed, 'groups').map(value => [value, value]);
  if (detailed.some(device => !device.store)) storeOptions.push([missingValue, 'Unassigned store']);
  if (detailed.some(device => !device.groups.length)) groupOptions.push([missingValue, 'Unassigned group']);
  const oftenUsed = new Set(['noncompliant', 'inGracePeriod', 'compliant']);
  const available = new Set(devices.map(device => device.status));
  const stateOptions = Object.entries(statuses).filter(([value]) => oftenUsed.has(value) || available.has(value))
    .map(([value, status]) => [value, status.label]);
  updateOptions(controls.store, 'All stores', storeOptions);
  updateOptions(controls.group, 'All groups', groupOptions);
  updateOptions(controls.status, 'All states', stateOptions);
  updateOptions(controls.platform, 'All platforms', choices(devices, 'platform').map(value => [value, platformLabels[value]]));
  updateOptions(controls.source, 'All sources', choices(devices, 'source').map(value => [value, sourceLabels[value]]));
}

function renderSource() {
  const sourceTag = byId('source-tag');
  const hasSummary = state.dataset.devices.some(device => device.summaryOnly);
  const hasDetails = state.dataset.devices.some(device => !device.summaryOnly);
  sourceTag.textContent = state.sample ? 'Sample data'
    : hasSummary ? (hasDetails ? 'Snapshot + imported CSV' : 'Published fleet snapshot')
    : state.refreshedAt ? 'Inventory snapshot' : 'Imported CSV';
  sourceTag.classList.toggle('imported', !state.sample);
  byId('summary-detail').hidden = !hasSummary;
  byId('source-name').textContent = state.source;
  const refreshed = byId('last-refresh');
  refreshed.hidden = !state.refreshedAt;
  if (state.refreshedAt) {
    refreshed.dateTime = state.refreshedAt.toISOString();
    refreshed.textContent = 'Snapshot built ' + new Intl.DateTimeFormat(undefined, {
      dateStyle: 'medium', timeStyle: 'short'
    }).format(state.refreshedAt);
  }
  const {devices, skipped} = state.dataset;
  byId('source-summary').textContent = number.format(devices.length) + ' devices'
    + (skipped ? ' · ' + number.format(skipped) + (skipped === 1 ? ' row skipped' : ' rows skipped') : '');
  const counts = {company: 0, personal: 0, unknown: 0};
  for (const device of devices) counts[device.ownership]++;
  for (const [ownership, count] of Object.entries(counts)) byId('count-' + ownership).textContent = number.format(count);
}

function selectComplianceStatus(status) {
  controls.status.value = status === controls.status.value ? '' : status;
  state.page = 1;
  render();
}

function initializeChart() {
  const legend = byId('chart-legend');
  for (const [status, label] of chartLabels) {
    const row = element(status === 'other' ? 'div' : 'button', 'chart-legend-row chart-' + status);
    if (status !== 'other') {
      row.type = 'button';
      row.addEventListener('click', () => selectComplianceStatus(status));
    }
    const name = element('span', 'chart-legend-label');
    const dot = element('span', 'chart-legend-dot');
    dot.setAttribute('aria-hidden', 'true');
    name.append(dot, label);
    const count = element('span', 'chart-legend-count');
    const share = element('span', 'chart-legend-share');
    row.append(name, count, share);
    legend.append(row);
    chartEntries.set(status, {row, label, count, share});
  }
}

function renderComplianceChart(total, totals, activeStatus) {
  const canvas = byId('compliance-pie');
  const drawing = canvas.getContext('2d');
  const theme = getComputedStyle(canvas);
  const center = canvas.width / 2;
  const radius = center * 0.77;
  const fullCircle = Math.PI * 2;
  let start = -Math.PI / 2;

  function strokeArc(color, from, to) {
    if (!drawing) return;
    drawing.beginPath();
    drawing.strokeStyle = color;
    drawing.arc(center, center, radius, from, to);
    drawing.stroke();
  }

  if (drawing) {
    drawing.clearRect(0, 0, canvas.width, canvas.height);
    drawing.lineWidth = center * 0.30;
    strokeArc(theme.getPropertyValue('--chart-track').trim(), 0, fullCircle);
  }

  const description = [];
  for (const [status, {row, label, count, share}] of chartEntries) {
    const quantity = totals[status];
    const ratio = total ? quantity / total : 0;
    const formattedCount = number.format(quantity);
    const formattedShare = percent.format(ratio);
    row.hidden = !quantity && ['other', 'notApplicable', 'pendingEvaluation'].includes(status);
    count.textContent = formattedCount;
    share.textContent = formattedShare;
    if (status !== 'other') row.setAttribute('aria-pressed', status === activeStatus);
    if (!row.hidden) description.push(label + ' ' + formattedCount + ' (' + formattedShare + ')');
    if (quantity > 0) {
      const end = start + fullCircle * ratio;
      strokeArc(theme.getPropertyValue('--chart-' + status).trim(), start, end);
      start = end;
    }
  }

  byId('chart-total').textContent = number.format(total);
  canvas.setAttribute('aria-label', total ? description.join(', ') : 'No devices match the current filters');
}

function renderMetrics(devices, filters) {
  const scoped = filterDevices(devices, {...filters, status: ''});
  const totals = Object.fromEntries([...chartLabels.keys()].map(status => [status, 0]));
  for (const device of scoped) {
    const status = Object.hasOwn(totals, device.status) ? device.status : 'other';
    totals[status]++;
  }
  renderComplianceChart(scoped.length, totals, filters.status);
  byId('metric-total').textContent = number.format(scoped.length);
  byId('metric-noncompliant').textContent = number.format(totals.noncompliant);
  byId('metric-grace').textContent = number.format(totals.inGracePeriod);
  byId('metric-compliant').textContent = number.format(totals.compliant);
  for (const button of metricButtons) button.setAttribute('aria-pressed', button.dataset.status === filters.status);
}

function deviceRow(device) {
  const row = element('tr');
  const name = element('td', 'device-cell');
  const details = element('div');
  details.append(element('span', 'device-title', device.name));
  details.append(element('span', 'device-detail',
    [platformLabels[device.platform], sourceLabels[device.source], device.serial || device.id].filter(Boolean).join(' · ')));
  const icon = element('span', 'device-icon');
  icon.setAttribute('aria-hidden', 'true');
  icon.append(element('span', 'glyph tablet'));
  const entry = element('div', 'device-entry');
  entry.append(icon, details);
  name.append(entry);

  const status = element('td');
  const label = device.status === 'other' ? device.rawStatus : statuses[device.status].label;
  status.append(element('span', 'status-tag ' + device.status, label));
  if (device.status === 'inGracePeriod' && device.graceUntil) {
    status.append(element('span', 'cell-note', 'Until ' + device.graceUntil));
  }
  row.append(name, element('td', '', device.store || '—'), element('td', '', device.groups.join(' · ') || '—'),
    status, element('td', '', device.lastCheckIn || '—'));
  return row;
}

function emptyRow(scopeHasDevices) {
  const row = element('tr');
  const cell = element('td', 'empty-cell');
  cell.colSpan = 5;
  cell.append(element('strong', '', scopeHasDevices ? 'No devices match these filters' : 'No devices in this ownership view'));
  cell.append(scopeHasDevices ? 'Clear or change your filters to see more devices.' : 'Choose another ownership view or import a different CSV.');
  row.append(cell);
  return row;
}

function renderTable(matches, devices, filters) {
  const pages = Math.ceil(matches.length / pageSize);
  state.page = Math.min(state.page, Math.max(pages, 1));
  const start = (state.page - 1) * pageSize;
  const end = Math.min(state.page * pageSize, matches.length);
  const rows = matches.slice(start, end).map(deviceRow);
  byId('device-rows').replaceChildren(...(rows.length ? rows : [emptyRow(devices.length > 0)]));
  byId('result-summary').textContent = matches.length
    ? 'Showing ' + number.format(start + 1) + '–' + number.format(end) + ' of ' + number.format(matches.length) + ' devices'
    : '0 devices shown';
  byId('page-label').textContent = pages ? state.page + ' / ' + pages : '0 / 0';
  byId('previous-page').disabled = state.page <= 1;
  byId('next-page').disabled = state.page >= pages;
  byId('reset-filters').disabled = !Object.values(filters).some(Boolean);
  const count = remediationRows(matches).length;
  byId('export-count').textContent = number.format(count);
  byId('export-button').disabled = !count;
  const hasSummary = matches.some(device => device.summaryOnly);
  byId('export-summary').textContent = count
    ? 'Download matching noncompliant and in-grace-period devices from loaded CSVs.'
    : 'No matching loaded CSV records require remediation.';
  byId('export-summary-note').hidden = !hasSummary;
  byId('export-summary-note').textContent = hasSummary
    ? 'Import CSVs for a device-level remediation list.'
    : '';
}

function render() {
  const devices = scopeDevices();
  const filters = currentFilters();
  renderMetrics(devices, filters);
  renderTable(filterDevices(devices, filters), devices, filters);
}

function setScope(ownership) {
  state.ownership = ownership;
  for (const button of ownershipButtons) button.setAttribute('aria-pressed', button.dataset.ownership === ownership);
  const [scope, description] = descriptions[ownership];
  byId('overview-scope').textContent = scope;
  byId('inventory-description').textContent = description;
  refreshOptions(scopeDevices());
}

function resetFilters() {
  for (const input of Object.values(controls)) input.value = '';
  state.page = 1;
}

function useDataset(dataset, source, sample, refreshedAt = null) {
  state.dataset = dataset;
  state.source = source;
  state.sample = sample;
  state.refreshedAt = refreshedAt;
  resetFilters();
  setScope('company');
  renderSource();
  render();
}

function notify(message, error = false) {
  const notice = byId('notice');
  notice.textContent = message;
  notice.hidden = !message;
  notice.classList.toggle('error', error);
}

byId('import-button').addEventListener('click', () => byId('csv-file').click());
byId('csv-file').addEventListener('change', async event => {
  const file = event.target.files[0];
  event.target.value = '';
  if (!file) return;
  const revision = ++state.importRevision;
  notify('Reading ' + file.name + '…');
  try {
    const source = await readCsvFile(file);
    if (revision !== state.importRevision) return;
    const dataset = importDevices(source);
    const prior = state.sample ? [] : state.dataset.devices;
    const merged = mergeDevices(prior, dataset.devices);
    const label = choices(merged, 'source').map(value => sourceLabels[value]).join(' + ');
    useDataset({...dataset, devices: merged}, label, false);
    const needsReview = dataset.devices.filter(device => device.ownership === 'unknown').length;
    const skipped = dataset.skipped;
    const noCompany = !dataset.devices.some(device => device.ownership === 'company');
    const messages = ['CSV imported.'];
    if (skipped) messages.push(number.format(skipped) + (skipped === 1 ? ' row did' : ' rows did') + ' not identify a supported device.');
    if (needsReview) messages.push(number.format(needsReview) + (needsReview === 1 ? ' device has' : ' devices have') + ' unverified ownership.');
    if (noCompany) messages.push('Open Personal or Needs review to view the imported devices.');
    notify(messages.join(' '));
  } catch (error) {
    if (revision === state.importRevision) notify('Import failed. ' + error.message, true);
  }
});

byId('sample-button').addEventListener('click', () => {
  state.importRevision++;
  useDataset(importDevices(sampleCsv), 'Demo inventory', true);
  notify('Sample inventory loaded.');
});

for (const button of ownershipButtons) {
  button.addEventListener('click', () => {
    if (state.ownership === button.dataset.ownership) return;
    setScope(button.dataset.ownership);
    state.page = 1;
    render();
  });
}

for (const button of metricButtons) {
  button.addEventListener('click', () => selectComplianceStatus(button.dataset.status));
}

for (const [key, input] of Object.entries(controls)) {
  input.addEventListener(key === 'search' ? 'input' : 'change', () => {
    state.page = 1;
    render();
  });
}
byId('reset-filters').addEventListener('click', () => {
  resetFilters();
  render();
});
byId('previous-page').addEventListener('click', () => {
  state.page--;
  render();
});
byId('next-page').addEventListener('click', () => {
  state.page++;
  render();
});

byId('export-button').addEventListener('click', () => {
  const matches = filterDevices(scopeDevices(), currentFilters());
  if (!remediationRows(matches).length) return;
  const contents = remediationCsv(matches);
  const url = URL.createObjectURL(new Blob([contents], {type: 'text/csv;charset=utf-8'}));
  const link = element('a');
  link.href = url;
  link.download = 'device-remediation-' + state.ownership + (state.sample ? '-sample' : '') + '.csv';
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});

const guide = byId('guide');
for (const id of ['guide-button', 'compact-guide']) byId(id).addEventListener('click', () => guide.showModal());
byId('close-guide').addEventListener('click', () => guide.close());

function selectNav() {
  const current = location.hash === '#inventory' ? 'inventory-link' : 'overview-link';
  for (const id of ['inventory-link', 'overview-link']) {
    const link = byId(id);
    link.classList.toggle('selected', current === id);
    if (current === id) link.setAttribute('aria-current', 'location');
    else link.removeAttribute('aria-current');
  }
}

window.addEventListener('hashchange', selectNav);
selectNav();
initializeChart();
const snapshot = JSON.parse(byId('dashboard-snapshot').textContent);
if (snapshot) {
  try {
    const refreshedAt = new Date(snapshot.fetchedAt);
    if (!Number.isFinite(refreshedAt.getTime())) throw new Error('Missing refresh timestamp');
    const dataset = importDevices(snapshot.csv, {allowEmpty: true});
    const label = choices(dataset.devices, 'source').map(value => sourceLabels[value]).join(' + ') || 'Device inventory';
    useDataset(dataset, label, false, refreshedAt);
  } catch {
    useDataset({devices: [], skipped: 0}, 'Device inventory', false);
    notify('The inventory snapshot could not be read.', true);
  }
} else {
  useDataset(state.dataset, state.source, state.sample);
}
