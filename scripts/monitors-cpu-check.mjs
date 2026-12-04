#!/usr/bin/env node
/** Offline CPU comparison; no timing gate and no provider/database access.
 * Example:
 * node scripts/monitors-cpu-check.mjs --baseline-ref=26ead1485371480787f478fe82d620e5b2787046 \
 *   --output=docs/features/monitors/CPU_CHECK_2026-12-03.json
 * Fresh child processes load temporary snapshots of the local module graph.
 * One cold batch plus four warm batches exercise each 100-item/five-monitor mix.
 */
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile, writeFile, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const script = fileURLToPath(import.meta.url);
const root = path.resolve(path.dirname(script), '..');
const observedAt = '2026-12-03T22:57:00.000Z';
const epoch = Date.parse(observedAt);
const titles = [
  'Canon EOS 600D camera with 18-55mm lens', 'Sony Alpha A6000 body only',
  'Nikon D3500 with 18-55 lens', 'Canon 700D with 18-55 and 55-250 lenses',
  'Canon EOS M50 Mark II camera', 'Sony DSC-RX100 IV compact camera',
  'Panasonic Lumix TZ80 digital camera', 'Fujifilm X-T20 body only',
  'Olympus OM-D E-M10 Mark II camera', 'Kodak Pixpro FZ55 digital camera',
  'Canon IXUS 185 compact camera', 'Canon PowerShot SX620 HS camera',
  'Sony Alpha A7 III body only', 'Vintage digital camera silver unbranded',
  'Aputure Amaran 200d S LED Video Light', 'Battery charger for Canon EOS 700D',
  'Canon 750D empty box only', 'Nikon D5100 camera faulty shutter',
  'Canon EOS 1200D fully working with 18-55mm lens', 'Digital camera and bag bundle'
];
const entryPaths = [
  'worker/monitors/src/engine/match.mjs', 'worker/monitors/src/automatic.mjs',
  'worker/monitors/src/camera-presets.mjs', 'worker/monitors/src/adapters/vinted-normalize.mjs',
  'worker/monitors/src/connection.mjs'
];
const scenarios = ['five_distinct_bands', 'mixed_overlap', 'five_overlapping_camera_rules', 'automatic_five_overlapping_rules'];
const option = (name, fallback) => process.argv.find(arg => arg.startsWith(name + '='))?.slice(name.length + 1) ?? fallback;
const digest = value => createHash('sha256').update(value).digest('hex');
const canonical = value => JSON.stringify(value, function (key, entry) {
  return entry && typeof entry === 'object' && !Array.isArray(entry)
    ? Object.fromEntries(Object.keys(entry).sort().map(name => [name, entry[name]])) : entry;
});
const median = values => {
  const sorted = [...values].sort((a, b) => a - b), i = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[i] : (sorted[i - 1] + sorted[i]) / 2;
};
const cpuMs = start => { const delta = process.cpuUsage(start); return (delta.user + delta.system) / 1000; };
const rawItem = (id, middle) => ({
  id, title: titles[(id - 1) % titles.length],
  price: { amount: (middle ? 150 : [35, 75, 150, 250, 420][(id - 1) % 5]).toFixed(2), currency_code: 'GBP' },
  status_title: 'Very good',
  item_box: { item_id: id, first_line: titles[(id - 1) % titles.length].split(' ')[0], second_line: 'Very good' },
  photo: { url: `https://images1.vinted.net/t/${id}.jpeg` },
  user: { id: 1000 + id, login: `synthetic_seller_${id}`, feedback_count: 25, feedback_reputation: 1 }
});

async function child() {
  globalThis.fetch = async () => { throw new Error('Network access is forbidden in this benchmark'); };
  Date.now = () => epoch;
  const snapshot = option('--snapshot'), scenario = option('--scenario');
  const warmRuns = Number(option('--warm-runs', '4'));
  const module = relative => import(pathToFileURL(path.join(snapshot, relative)).href);
  const importUsage = process.cpuUsage(), importStart = performance.now();
  const [{ matchListing }, { createRecipe, canonBenchmark }, presets, { normalizeListing }, automatic, connection] = await Promise.all([
    module(entryPaths[0]), module('worker/monitors/src/contracts.mjs'), module(entryPaths[2]), module(entryPaths[3]),
    ...(scenario.startsWith('automatic_') ? [module(entryPaths[1]), module(entryPaths[4])] : [Promise.resolve(null), Promise.resolve(null)])
  ]);
  const initializationCpuMs = cpuMs(importUsage), initializationWallMs = performance.now() - importStart;
  const middle = scenario !== 'five_distinct_bands';
  const raw = Array.from({ length: 100 }, (_, i) => rawItem(i + 1, middle));
  const rows = raw.map(item => normalizeListing(item, { observedAt }));
  const bands = presets.cameraTierPresets().map(preset => preset.data.recipe);
  const review = presets.cameraReviewPreset().data.recipe;
  const middleRecipe = bands.find(recipe => recipe.minPricePence <= 15000 && recipe.maxPricePence >= 15000);
  const overlapping = Array.from({ length: 5 }, (_, i) => createRecipe({
    ...review, cameraMode: i % 2 ? 'models' : 'review', minProfitPence: i * 1000
  }));
  const recipes = scenario === 'five_distinct_bands' ? bands : scenario === 'mixed_overlap' ? [
    review, middleRecipe, createRecipe({ ...middleRecipe, sourcePriceMode: 'isolated' }),
    createRecipe({ ...review, searchUrl: review.searchUrl + '&brand_ids[]=217414' }),
    createRecipe({ ...canonBenchmark(), benchmark: false, minPricePence: 0, maxPricePence: 50000, bundleMode: 'require' })
  ] : overlapping;
  if (recipes.length !== 5) throw new Error('Expected five monitors');
  const inputHash = digest(canonical({ rows, recipes, observedAt }));
  let run;
  if (!automatic) {
    run = () => recipes.map(recipe => rows.map(listing => matchListing(listing, recipe)));
  } else {
    const user = '00000000-0000-4000-8000-000000000100';
    const key = Buffer.alloc(32, 42).toString('base64');
    const session = { mode: 'public', version: 1, anonId: 'synthetic-anonymous-id', cookies: [{
      name: 'access_token_web', value: 'synthetic-public-token', domain: 'vinted.co.uk', hostOnly: false, path: '/', expiresAt: epoch + 3600000
    }] };
    const ciphertext = await connection.seal(session, key, user);
    const monitors = recipes.map((recipe, i) => ({
      id: `00000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`, user_id: user, revision: 1, recipe,
      last_success_at: new Date(epoch - 600000 + i * 1000).toISOString()
    }));
    run = async () => {
      let providerCalls = 0;
      const commits = [];
      const rpc = async (name, args) => {
        if (name === 'monitor_auto_claim') return [...monitors];
        if (name === 'monitor_connection_worker') return { mode: 'public', state: 'verified', generation: 'synthetic-generation', ciphertext, expiresAt: new Date(epoch + 3600000).toISOString() };
        if (name === 'monitor_connection_key') return key;
        if (name === 'monitor_public_session_save') return true;
        if (name === 'monitor_catalog_commit') { commits.push(args); return true; }
        throw new Error('Unexpected synthetic RPC: ' + name);
      };
      const request = async url => {
        if (url.origin !== 'https://api.vinted.co.uk' || url.pathname !== '/svc-catalogue/items' || ++providerCalls > 6)
          throw new Error('Unexpected synthetic transport call');
        const offset = (Number(url.searchParams.get('page')) - 1) * 50;
        return Response.json({ items: raw.slice(offset, offset + 50) });
      };
      const result = await automatic.automaticScan({ rpc, request, token: 'synthetic-lease', now: () => epoch, candidateLinkSearch: true });
      if (providerCalls !== 2 || commits.length !== 5 || commits.some(commit => commit.p_seen.length !== 100))
        throw new Error('Synthetic scan changed request, claim or coverage shape');
      // Model the existing RPC JSON serialization as part of the measured work.
      return JSON.parse(JSON.stringify({ result, commits, providerCalls }));
    };
  }
  const batches = [];
  let resultHash = null, matched = null;
  for (let i = 0; i <= warmRuns; i++) {
    const usage = process.cpuUsage(), at = performance.now();
    const result = await run();
    const batchCpuMs = cpuMs(usage), wallMs = performance.now() - at;
    const hash = digest(canonical(result));
    if (resultHash && resultHash !== hash) throw new Error('Repeated batches changed their output');
    resultHash = hash;
    matched = automatic ? result.commits.reduce((sum, commit) => sum + commit.p_items.length, 0)
      : result.flat().filter(value => value.status === 'match').length;
    batches.push({ kind: i ? 'warm' : 'cold', cpuMs: batchCpuMs, wallMs });
  }
  process.stdout.write(JSON.stringify({ scenario, inputHash, resultHash, matched, initializationCpuMs, initializationWallMs,
    batches, cumulativeCpuMs: initializationCpuMs + batches.reduce((sum, batch) => sum + batch.cpuMs, 0) }));
}

async function snapshotModules(directory, ref = null) {
  const hashes = {}, queue = [...entryPaths];
  while (queue.length) {
    const relative = queue.shift();
    if (hashes[relative]) continue;
    const source = ref ? (await exec('git', ['show', `${ref}:${relative}`], { cwd: root, maxBuffer: 8 * 1024 * 1024 })).stdout
      : await readFile(path.join(root, relative), 'utf8');
    hashes[relative] = digest(source);
    const destination = path.join(directory, relative);
    await mkdir(path.dirname(destination), { recursive: true });
    await writeFile(destination, source);
    if (relative.endsWith('.mjs')) {
      for (const match of source.matchAll(/(?:import|export)\s+[^;]*?\bfrom\s*['"](\.[^'"]+)['"]|import\s*['"](\.[^'"]+)['"]/g)) {
        const dependency = path.posix.normalize(path.posix.join(path.posix.dirname(relative), match[1] || match[2]));
        if (!dependency.startsWith('worker/monitors/src/')) throw new Error('Unexpected dependency outside monitor source');
        queue.push(dependency);
      }
    }
  }
  return Object.fromEntries(Object.entries(hashes).sort(([a], [b]) => a.localeCompare(b)));
}

async function main() {
  const baselineInput = option('--baseline-ref', '26ead1485371480787f478fe82d620e5b2787046');
  const coldProcesses = Number(option('--cold-processes', '3')), warmRuns = Number(option('--warm-runs', '4'));
  if (![coldProcesses, warmRuns].every(value => Number.isSafeInteger(value) && value >= 1 && value <= 10))
    throw new Error('Use 1–10 cold processes and warm batches');
  const baselineRef = (await exec('git', ['rev-parse', '--verify', '--end-of-options', baselineInput + '^{commit}'], { cwd: root })).stdout.trim();
  const temporary = await mkdtemp(path.join(tmpdir(), 'retrade-monitor-cpu-'));
  const runs = { baseline: {}, candidate: {} };
  try {
    const sourceHashes = {
      baseline: await snapshotModules(path.join(temporary, 'baseline'), baselineRef),
      candidate: await snapshotModules(path.join(temporary, 'candidate'))
    };
    for (const scenario of scenarios) {
      for (let repeat = 0; repeat < coldProcesses; repeat++) for (const version of ['baseline', 'candidate']) {
        const output = await exec(process.execPath, [script, '--child', `--snapshot=${path.join(temporary, version)}`,
          `--scenario=${scenario}`, `--warm-runs=${warmRuns}`], { cwd: root, maxBuffer: 4 * 1024 * 1024 });
        const sample = JSON.parse(output.stdout);
        (runs[version][scenario] ??= []).push(sample);
        process.stdout.write(`${scenario} ${version} process ${repeat + 1}/${coldProcesses}: cold ${sample.batches[0].cpuMs.toFixed(1)} ms CPU; total ${sample.cumulativeCpuMs.toFixed(1)} ms\n`);
      }
    }
    const summarize = samples => ({
      initializationCpuMs: median(samples.map(sample => sample.initializationCpuMs)),
      coldBatchCpuMs: median(samples.map(sample => sample.batches[0].cpuMs)),
      coldImportAndFirstBatchCpuMs: median(samples.map(sample => sample.initializationCpuMs + sample.batches[0].cpuMs)),
      warmBatchCpuMs: median(samples.flatMap(sample => sample.batches.slice(1).map(batch => batch.cpuMs))),
      maximumBatchCpuMs: Math.max(...samples.flatMap(sample => sample.batches.map(batch => batch.cpuMs))),
      cumulativeCpuMs: median(samples.map(sample => sample.cumulativeCpuMs)),
      maximumCumulativeCpuMs: Math.max(...samples.map(sample => sample.cumulativeCpuMs)),
      matched: samples[0].matched, inputHash: samples[0].inputHash, resultHash: samples[0].resultHash
    });
    const comparisons = scenarios.map(scenario => {
      const baseline = summarize(runs.baseline[scenario]), candidate = summarize(runs.candidate[scenario]);
      const samples = [...runs.baseline[scenario], ...runs.candidate[scenario]];
      const outputsEqual = samples.every(sample => sample.inputHash === baseline.inputHash && sample.resultHash === baseline.resultHash);
      return { scenario, outputsEqual, baseline, candidate,
        warmCpuRatio: baseline.warmBatchCpuMs / candidate.warmBatchCpuMs,
        coldCpuRatio: baseline.coldImportAndFirstBatchCpuMs / candidate.coldImportAndFirstBatchCpuMs };
    });
    const report = {
      version: 1, generatedAt: new Date().toISOString(), baselineRef,
      runtime: { node: process.version, platform: process.platform, architecture: process.arch },
      configuration: { coldProcesses, warmRuns, totalBatchesPerProcess: warmRuns + 1, listingsPerMonitor: 100, monitors: 5,
        fixedAssessmentTime: observedAt, catalogueRequestCap: 6, claimCount: 5 },
      limitations: [
        'Synthetic offline CPU evidence from local Node, not a hosted Edge runtime guarantee.',
        'No provider, database, Discord, network-latency or delivery-latency measurement.',
        'Cumulative CPU includes module initialization and measured batches; fixture setup and result-hash verification are excluded.',
        'No brittle timing pass/fail threshold; any output inequality fails the command.'
      ],
      sourceHashes, comparisons, runs
    };
    const output = option('--output');
    if (output) {
      const destination = path.resolve(root, output);
      await mkdir(path.dirname(destination), { recursive: true });
      await writeFile(destination, JSON.stringify(report, null, 2) + '\n');
      process.stdout.write('Report: ' + destination + '\n');
    } else process.stdout.write(JSON.stringify(report, null, 2) + '\n');
    if (comparisons.some(comparison => !comparison.outputsEqual)) throw new Error('Baseline and candidate outputs differ');
  } finally { await rm(temporary, { recursive: true, force: true }); }
}

if (process.argv.includes('--child')) await child();
else await main();
