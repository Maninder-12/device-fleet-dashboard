const fields = {
  name: ['Device Name', 'Managed Device Name', 'Name'],
  managementName: ['Managed Device Name', 'Management Name', 'Device Management Name'],
  serial: ['Serial Number', 'Serial', 'Device Serial Number'],
  id: ['Device ID', 'Intune Device ID', 'Managed Device ID'],
  compliance: ['Compliance State', 'Compliant State', 'Compliance Status', 'Compliance', 'Device Compliance'],
  source: ['Management Source', 'MDM Provider'],
  visibility: ['Record Visibility'],
  enrollment: ['Enrollment Type'],
  ownership: ['Ownership', 'Owner Type', 'Device Ownership', 'Managed Device Owner Type', 'Ownership Type'],
  model: ['Model', 'Device Model', 'Hardware Model', 'Product Name'],
  platform: ['OS', 'Operating System', 'Platform', 'OS Description', 'Device OS'],
  deviceType: ['Device Type', 'Form Factor'],
  store: ['Store', 'Store Name', 'Store Code', 'Location', 'Site', 'Branch'],
  groups: ['Device Group', 'Device Groups', 'Device Group Name', 'Group', 'Groups', 'Group Name', 'Entra Groups'],
  category: ['Device Category', 'Device Category Name', 'Category Name', 'Category'],
  lastCheckIn: ['Last Check-in', 'Last Contact', 'Last Sync', 'Last Sync Date Time', 'Last Check-in Date Time', 'Last Seen On', 'Last Seen'],
  graceUntil: ['In Grace Period Until', 'Grace Period Until', 'Compliance Grace Period Expiration', 'Compliance Grace Period Expiration Date Time']
};

const storeNames = {
  EM: 'East Meadow', GV: 'Greenvale', HQ: 'HQ', MAS: 'Massapequa', MEL: 'Melville',
  MP: 'Morris Plains', MV: 'Melville', NB: 'North Babylon', PW: 'Port Washington', RM: 'Ramsey',
  TF: 'Tinton Falls', YH: 'Yorktown Heights', YT: 'Yorktown Heights'
};
const key = value => value.toLowerCase().replace(/[^a-z0-9]/g, '');
const storesByKey = new Map(Object.entries(storeNames).flatMap(([code, store]) => [
  [key(code), store], [key(store), store]
]));
const storeCodes = new Set([...Object.keys(storeNames), 'LV', 'MS', 'PJ', 'SM', 'ST', 'SV']);
const storePatterns = [...new Set(Object.values(storeNames))]
  .map(store => ({store, pattern: new RegExp('\\b' + store.replaceAll(' ', '[\\s_-]+') + '\\b', 'i')}));
const unnamed = /^(unknown|unassigned|not assigned|not available|n\/a|none|null|--)$/i;
const collator = new Intl.Collator('en', {numeric: true, sensitivity: 'base'});

export const statuses = {
  noncompliant: {label: 'Noncompliant', next: 'Review failed compliance policies in Intune.'},
  inGracePeriod: {label: 'In grace period', next: 'Review the grace period deadline in Intune.'},
  compliant: {label: 'Compliant'},
  unknown: {label: 'Unknown'},
  notEvaluated: {label: 'Not evaluated'},
  pendingEvaluation: {label: 'Pending evaluation'},
  notApplicable: {label: 'Not applicable'},
  conflict: {label: 'Conflict'},
  error: {label: 'Error'},
  configManager: {label: 'Config Manager'},
  other: {label: 'Other'}
};

const statusAliases = new Map(Object.entries(statuses).flatMap(([id, entry]) => [
  [key(id), id], [key(entry.label), id]
]).concat([
  ['ingrace', 'inGracePeriod'], ['graceperiod', 'inGracePeriod'],
  ['notcompliant', 'noncompliant'], ['complianceerror', 'error'], ['na', 'notApplicable']
]));

export function parseCsv(text) {
  const input = text.replace(/^\uFEFF/, '').replace(/^(?:[ \t]*\r?\n)+/, '');
  if (!input.trim()) throw new Error('This CSV is empty.');
  const separator = input.match(/^sep=([,;\t])\r?\n/i);
  const source = separator ? input.slice(separator[0].length) : input;
  const header = source.match(/^(?:"(?:[^"]|"")*"|[^"\r\n])*/)?.[0] ?? '';
  const unquoted = header.replace(/"(?:[^"]|"")*"/g, '');
  const delimiter = separator?.[1] ?? [',', ';', '\t'].reduce((best, candidate) =>
    unquoted.split(candidate).length > unquoted.split(best).length ? candidate : best, ',');
  const records = [];
  let record = [];
  let value = '';
  let quoted = false;
  let closed = false;

  const finishCell = () => {
    record.push(value.trim());
    value = '';
    closed = false;
  };
  const finishRecord = () => {
    finishCell();
    if (record.some(Boolean)) records.push(record);
    record = [];
  };

  for (let index = 0; index < source.length; index++) {
    const character = source[index];
    if (quoted) {
      if (character !== '"') {
        value += character;
      } else if (source[index + 1] === '"') {
        value += '"';
        index++;
      } else {
        quoted = false;
        closed = true;
      }
    } else if (character === delimiter) {
      finishCell();
    } else if (character === '\n' || character === '\r') {
      finishRecord();
      if (character === '\r' && source[index + 1] === '\n') index++;
    } else if (closed) {
      if (!/\s/.test(character)) throw new Error('Unexpected text after a closing quote in the CSV.');
    } else if (character === '"' && !value.trim()) {
      value = '';
      quoted = true;
    } else {
      value += character;
    }
  }
  if (quoted) throw new Error('A quoted field is missing its closing quote.');
  finishRecord();
  if (!records.length) throw new Error('This CSV is empty.');
  return records;
}

export async function readCsvFile(file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le'
    : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : 'utf-8';
  try {
    return new TextDecoder(encoding, {fatal: true}).decode(bytes);
  } catch {
    if (encoding === 'utf-8') return new TextDecoder('windows-1252').decode(bytes);
    throw new Error('This file could not be decoded. Save it as CSV UTF-8 and reimport it.');
  }
}

function matchFields(headers) {
  const normalized = headers.map(key);
  return Object.fromEntries(Object.entries(fields).map(([field, aliases]) => {
    const preferred = ['compliance', 'ownership'].includes(field)
      ? [...aliases.flatMap(alias => [alias + ' loc', alias + ' localized']), ...aliases]
      : aliases;
    return [field, preferred.map(alias => normalized.indexOf(key(alias))).filter(index => index >= 0)];
  }));
}

function valueFor(row, indexes) {
  for (const index of indexes) if (row[index]) return row[index];
  return '';
}

function getStore(explicit, names) {
  if (explicit && !unnamed.test(explicit)) return storesByKey.get(key(explicit)) ?? explicit;
  for (const name of names) {
    const fullName = storePatterns.find(({pattern}) => pattern.test(name));
    if (fullName) return fullName.store;
    const code = name.match(/\bUG\s*\d+\s*[-_–—]?\s*([a-z]{2,3})(?=[\s_–—-]|$)/i)?.[1];
    if (code && storeCodes.has(code.toUpperCase())) return storesByKey.get(key(code)) ?? code.toUpperCase();
  }
  return '';
}

function getGroups(group, category, names) {
  const explicit = group.split(/[;|\r\n]+/).map(item => item.trim())
    .filter(item => item && !unnamed.test(item));
  if (explicit.length) return [...new Set(explicit)];
  if (category && !unnamed.test(category)) return [category];
  const detected = [];
  const name = names.join(' ');
  if (/\bzipline\b|\bbakery[\s_-]+recipes?\b/i.test(name)) detected.push('Zipline');
  if (/\bclipboard\b/i.test(name)) detected.push('Clipboard');
  return detected;
}

function getOwnership(value) {
  if (['personal', 'personallyowned', 'byod', 'employeeowned', 'userowned'].includes(key(value))) return 'personal';
  if (['company', 'corporate', 'companyowned', 'corporateowned', 'organizationowned', 'organisationowned']
    .includes(key(value))) return 'company';
  return 'unknown';
}

export const platformLabels = {ipad: 'iPad', android: 'Android'};
export const sourceLabels = {intune: 'Intune', scalefusion: 'Scalefusion'};

function getPlatform({name, managementName, model, platform, deviceType}) {
  if (/\bandroid/i.test(platform)) return 'android';
  const hint = [model, platform, deviceType].join(' ');
  if (/\b(?:ipad|ipados)(?:\b|(?=\d))/i.test(hint)) return 'ipad';
  if (/\bandroid/i.test(hint)) return 'android';
  if (/\b(?:iphone|ipod|macos|macbook|windows|linux|chromeos)(?:\b|(?=\d))/i.test(hint)) return '';
  return /\bipad(?:\b|(?=\d))|^pad\s*[-–—]\s*ug\s*\d/i.test(name + ' ' + managementName) ? 'ipad' : '';
}

function getSource(value, fallback) {
  const normalized = key(value);
  if (normalized === 'scalefusion') return 'scalefusion';
  if (normalized === 'intune' || normalized === 'microsoftintune') return 'intune';
  return fallback;
}

export function importDevices(text, {allowEmpty = false} = {}) {
  const [headers, ...records] = parseCsv(text);
  const columns = matchFields(headers);
  const headerKeys = new Set(headers.map(key));
  const fallbackSource = ['lastseenon', 'enrollmenttype', 'compliancestatus'].every(field => headerKeys.has(field))
    ? 'scalefusion' : 'intune';
  if (!columns.name.length || !columns.compliance.length) {
    throw new Error('Include the device name and compliance status columns from Intune or Scalefusion.');
  }
  if (!records.length && !allowEmpty) throw new Error('The CSV contains headers but no device rows.');

  const devices = [];
  let skipped = 0;
  for (const record of records) {
    const values = Object.fromEntries(Object.entries(columns)
      .map(([field, indexes]) => [field, valueFor(record, indexes)]));
    const platform = getPlatform(values);
    if (!values.name || !platform) {
      skipped++;
      continue;
    }
    const names = [values.name, values.managementName].filter(Boolean);
    const source = getSource(values.source, fallbackSource);
    devices.push({
      name: values.name,
      serial: values.serial,
      id: values.id,
      platform,
      source,
      summaryOnly: key(values.visibility) === 'summary',
      store: getStore(values.store, names),
      groups: getGroups(values.groups, values.category, names),
      ownership: getOwnership(values.ownership || (source === 'scalefusion' ? values.enrollment : '')),
      status: values.compliance ? statusAliases.get(key(values.compliance)) ?? 'other' : 'unknown',
      rawStatus: values.compliance,
      lastCheckIn: values.lastCheckIn,
      graceUntil: values.graceUntil
    });
  }
  if (!devices.length && !allowEmpty) throw new Error('No iPad or Android devices were identified. Include the OS or device model.');
  const groups = new Map();
  const stores = new Map();
  for (const device of devices) {
    device.groups = [...new Set(device.groups.map(group => {
      if (!groups.has(group.toLowerCase())) groups.set(group.toLowerCase(), group);
      return groups.get(group.toLowerCase());
    }))];
    if (!stores.has(device.store.toLowerCase())) stores.set(device.store.toLowerCase(), device.store);
    device.store = stores.get(device.store.toLowerCase());
  }
  devices.sort(compareDevices);
  return {devices, skipped};
}

function priority(status) {
  if (status === 'noncompliant') return 0;
  if (status === 'inGracePeriod') return 1;
  if (status === 'compliant') return 3;
  return 2;
}

function compareDevices(first, second) {
  return priority(first.status) - priority(second.status)
    || collator.compare(first.store || '\uffff', second.store || '\uffff')
    || collator.compare(first.name, second.name);
}

export function mergeDevices(previous, incoming) {
  const sources = new Set(incoming.map(device => device.source));
  return [...previous.filter(device => !sources.has(device.source)), ...incoming].sort(compareDevices);
}

export function filterDevices(devices, {ownership, store, group, status, platform, source, search}) {
  const term = search?.trim().toLowerCase();
  return devices.filter(device =>
    (!ownership || device.ownership === ownership)
    && (!store || device.store === (store === '\0' ? '' : store))
    && (!group || (group === '\0' ? !device.groups.length : device.groups.includes(group)))
    && (!status || device.status === status)
    && (!platform || device.platform === platform)
    && (!source || device.source === source)
    && (!term || [device.name, device.serial, device.id, device.store, ...device.groups]
      .some(value => value.toLowerCase().includes(term))));
}

export function choices(devices, field) {
  const values = devices.flatMap(device => device[field]);
  return [...new Set(values.filter(Boolean))].sort(collator.compare);
}

export function remediationRows(devices) {
  return devices.filter(device => !device.summaryOnly && statuses[device.status].next);
}

function csvCell(value) {
  const text = String(value ?? '');
  const safe = /^[\s\uFEFF]*[=+\-@]|^[\t\r\n]/.test(text) ? "'" + text : text;
  return '"' + safe.replaceAll('"', '""') + '"';
}

export const ownershipLabels = {company: 'Company', personal: 'Personal', unknown: 'Unverified'};

export function remediationCsv(devices) {
  const headers = ['Store', 'Device Name', 'Platform', 'Management Source', 'Serial Number', 'Device ID', 'Device Group',
    'Ownership', 'Compliance State', 'Last Check-in', 'Grace Period Until', 'Follow-up'];
  const records = remediationRows(devices).map(device => [
    device.store, device.name, platformLabels[device.platform], sourceLabels[device.source],
    device.serial, device.id, device.groups.join('; '),
    ownershipLabels[device.ownership], device.status === 'inGracePeriod' ? 'InGracePeriod' : 'Noncompliant',
    device.lastCheckIn, device.status === 'inGracePeriod' ? device.graceUntil : '',
    device.source === 'scalefusion' ? 'Review device compliance in Scalefusion.' : statuses[device.status].next
  ]);
  return '\uFEFF' + [headers, ...records].map(row => row.map(csvCell).join(',')).join('\r\n') + '\r\n';
}
