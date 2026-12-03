// Authorised tick orchestration. Only allowlisted counters and diagnostic fields
// cross this boundary; provider errors, credentials and listing data never do.
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const diagnosticStages = new Set(['configuration', 'renewal', 'scan', 'budget']);
const counter = (value, maximum) => Number.isSafeInteger(value) && value >= 0 && value <= maximum ? value : null;
const boolean = value => typeof value === 'boolean' ? value : null;
const zeroMetrics = () => ({requests: 0, committed: 0, renewals: 0, limited: 0});
const unknownMetrics = () => ({requests: null, committed: null, renewals: null, limited: null});

export function boundedTickDiagnostics(input) {
  const rows = new Map();
  for (const source of Array.isArray(input) ? input : []) {
    if (!source || typeof source !== 'object' || typeof source.monitorId !== 'string' || !uuid.test(source.monitorId)) continue;
    const id = source.monitorId.toLowerCase();
    if (!rows.has(id) && rows.size >= 5) continue;
    const previous = rows.get(id) || {};
    const candidates = counter(source.candidates, 500);
    const matched = counter(source.matched ?? source.reasons?.match, 500);
    const coverage = boolean(source.coverageComplete);
    const row = {
      ...previous,
      monitorId: id,
      priceMode: ['shared', 'isolated'].includes(source.priceMode) ? source.priceMode : previous.priceMode || 'unknown',
      candidates: candidates ?? previous.candidates ?? null,
      matched: matched !== null && (candidates === null || matched <= candidates) ? matched : previous.matched ?? null,
      providerRequests: counter(source.providerRequests, 6) ?? previous.providerRequests ?? null,
      coverageComplete: coverage ?? previous.coverageComplete ?? null,
      limited: source.limited === true || coverage === false || (Array.isArray(source.incomplete) && source.incomplete.length > 0) || previous.limited === true,
      committed: boolean(source.committed) ?? previous.committed ?? null,
    };
    if (row.candidates !== null && row.matched !== null && row.matched > row.candidates) row.matched = null;
    if (diagnosticStages.has(source.stage)) row.stage = source.stage;
    else if (candidates !== null) row.stage = 'scan';
    if (Number.isInteger(source.httpStatus) && source.httpStatus >= 100 && source.httpStatus <= 599) row.httpStatus = source.httpStatus;
    rows.set(id, row);
  }
  return [...rows.values()];
}

function summarizeScan(scan) {
  if (!scan || typeof scan !== 'object' || scan.error) throw new TypeError('Invalid scan outcome');
  const requests = counter(scan.requests, 6);
  const committed = counter(scan.committed, 5);
  const renewals = counter(scan.renewals, 5);
  if ([requests, committed, renewals].includes(null)) throw new TypeError('Invalid scan counters');
  const diagnostics = boundedTickDiagnostics(scan.diagnostics);
  return {metrics: {requests, committed, renewals, limited: diagnostics.filter(row => row.limited).length}, diagnostics};
}

export function logTickFailure(event) {
  // This fixed shape is the fallback when the database cannot record itself.
  console.error(JSON.stringify(event));
}

export async function runMonitorTick({rpc, scan, push, token = crypto.randomUUID(), runId = crypto.randomUUID(), now = Date.now, log = logTickFailure}) {
  const startedAt = new Date(now()).toISOString();
  const failures = [];
  let acquired = false, leaseAttempted = false, busy = false;
  let metrics = zeroMetrics(), diagnostics = [], telemetryRecorded = false;
  const failed = stage => {
    if (!failures.includes(stage)) failures.push(stage);
    try { log({event: 'monitor_tick_failure', runId, stage}); } catch { /* Logging must not skip cleanup. */ }
  };
  try {
    if (await rpc('monitor_tick_record_start', {p_id: runId}) !== true) failed('telemetry_start');
  } catch { failed('telemetry_start'); }

  try {
    leaseAttempted = true;
    const leased = await rpc('monitor_tick_lease', {p_token: token});
    if (leased === false) busy = true;
    else if (leased === true) acquired = true;
    else throw new TypeError('Invalid lease outcome');
  } catch { failed('lease'); }

  if (acquired) {
    metrics = unknownMetrics();
    try {
      const summary = summarizeScan(await scan(token));
      metrics = summary.metrics; diagnostics = summary.diagnostics;
    } catch { failed('scan'); }
    // Pending push jobs retain their existing opportunity to run after a scan
    // failure; a source refusal/backoff remains owned by automaticScan.
    try { await push(); } catch { failed('push'); }
  }

  // An indeterminate acquisition may have succeeded remotely. Token fencing
  // makes cleanup safe; a definite busy result must leave the other lease alone.
  if (leaseAttempted && !busy) {
    try { await rpc('monitor_release_claims', {p_token: token}); } catch { failed('release_claims'); }
    try { await rpc('monitor_tick_release', {p_token: token}); } catch { failed('release_tick'); }
  }
  const primaryStage = () => failures.find(stage => !stage.startsWith('telemetry_')) || failures[0] || null;
  try {
    telemetryRecorded = await rpc('monitor_tick_record_finish', {
      p_id: runId, p_started_at: startedAt,
      p_outcome: failures.length ? 'failed' : busy ? 'busy' : 'succeeded',
      p_stage: primaryStage(), p_metrics: metrics, p_diagnostics: diagnostics, p_failures: [...failures],
    }) === true;
    if (!telemetryRecorded) failed('telemetry_finish');
  } catch { failed('telemetry_finish'); }

  if (failures.length) return {status: 503, body: {
    ok: false, error: 'Monitor tick failed.', stage: primaryStage(), failures, runId,
    ...metrics, diagnostics, telemetryRecorded,
  }};
  return {status: 200, body: busy ? {busy: true, runId} : {ok: true, ...metrics, diagnostics, runId}};
}
