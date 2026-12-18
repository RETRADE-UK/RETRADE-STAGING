// Staging-only service. User JWTs are verified with Auth; cron uses a private DB token.
import webpush from "npm:web-push@3.6.7";
import {
  monitorInput,
  subscriptionInput,
  comparatorInput,
} from "../../../worker/monitors/src/service-validation.mjs";
import {
  createVintedSource,
  scanCatalog,
  retryAt,
} from "../../../worker/monitors/src/adapters/vinted-source.mjs";
import { matchListing } from "../../../worker/monitors/src/engine/match.mjs";
import { buildFeed } from "../../../worker/monitors/src/feed.mjs";
import { canon } from "../../../worker/monitors/src/contracts.mjs";
import { checkSession, sessionMessages } from "../../../worker/monitors/src/session-check.mjs";
import { managedPublicConnection, persistPublicSession, publicConnectionDiagnostics, publicMessages, publicFailureMessage } from "../../../worker/monitors/src/public-connection.mjs";
import { createPublicSession } from "../../../worker/monitors/src/adapters/vinted-public-session.mjs";
import { automaticScan } from "../../../worker/monitors/src/automatic.mjs";
import { runMonitorTick } from "../../../worker/monitors/src/tick.mjs";
import { parseVintedSearchUrl, buildVintedSearchParams } from "../../../worker/monitors/src/search-link.mjs";
import { groupSourcePriceScope } from "../../../worker/monitors/src/recipe-source.mjs";
import { cameraPresetManifest } from "../../../worker/monitors/src/camera-presets.mjs";
import { demoHistoryInput, demoHistoryPage, demoSourceStatus } from "../../../worker/monitors/src/demo-feed.mjs";
import { resaleGuideForListing } from "../../../worker/monitors/src/engine/resale-guide.mjs";
import { sharedPushOperations, sharedPushInput, sharedPushStatus, prepareSharedAlerts, deliverSharedAlerts, drainPushQueues } from "../../../worker/monitors/src/shared-alerts.mjs";
const url = Deno.env.get("SUPABASE_URL")!;
const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const stagingOrigins = new Set(["https://test.retrade-uk.com", "https://retrade-staging.pages.dev"]);
const corsHeaders = {
  "Access-Control-Allow-Headers":
    "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  Vary: "Origin",
};
async function db(
  path: string,
  body?: unknown,
  method = body === undefined ? "GET" : "POST",
) {
  const r = await fetch(url + "/rest/v1/" + path, {
    method,
    headers: {
      apikey: service,
      Authorization: "Bearer " + service,
      "Content-Type": "application/json",
      Prefer: "return=representation",
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  });
  if (!r.ok) {
    const e = await r.json().catch(() => ({}));
    throw new Error(
      e.code === "P0001" ? e.message : "Monitor storage is unavailable",
    );
  }
  return r.status === 204 ? null : r.json();
}
const rpc = (name: string, args: unknown = {}) => db("rpc/" + name, args);
const eq = (s: string) => encodeURIComponent(s);
async function own(user: string, id: unknown) {
  if (typeof id !== "string" || !/^[a-f0-9-]{36}$/.test(id))
    throw new TypeError("Invalid monitor");
  const rows = await db(
    "monitor_recipes?id=eq." + eq(id) + "&user_id=eq." + eq(user),
  );
  if (!rows.length) throw new TypeError("Monitor not found");
  return rows[0];
}
async function config() {
  const c = await rpc("monitor_config");
  return c.vapid
    ? c
    : rpc("monitor_config", { p_vapid: webpush.generateVAPIDKeys() });
}
async function sendPush(c: any, {subscription, payload, id, ttl = 300}: any) {
  subscriptionInput(subscription);
  // Both explicitly opted-in audiences use the same pinned Web Push transport.
  const req = webpush.generateRequestDetails(subscription, JSON.stringify(payload), {
    vapidDetails: {subject: "https://test.retrade-uk.com", ...c.vapid},
    TTL: ttl, urgency: "normal", topic: id.replaceAll("-", ""),
  });
  const response = await fetch(req.endpoint, {
    method: "POST", headers: req.headers, body: req.body, redirect: "error",
    signal: AbortSignal.timeout(7000),
  });
  await response.body?.cancel();
  if (response.status === 404 || response.status === 410) return true;
  if (!response.ok) {
    const error: any = new Error("Push provider HTTP " + response.status);
    error.retryAt = retryAt(response.headers.get("retry-after"), Date.now(), 120000);
    throw error;
  }
  return false;
}
async function deliverPersonalBatch(c: any, jobs: any[]) {
  for (const job of jobs) {
    try {
      const [sub] = await db(
        "monitor_push_subscriptions?id=eq." + job.subscription_id,
      );
      if (!sub) continue;
      if (job.monitor_id) {
        const [m] = await db(
          "monitor_recipes?id=eq." +
            job.monitor_id +
            "&user_id=eq." +
            sub.user_id,
        );
        if (
          !m ||
          !m.enabled ||
          m.archived ||
          !m.notifications ||
          m.revision !== job.revision
        ) {
          await db("monitor_outbox?id=eq." + job.id, undefined, "DELETE");
          continue;
        }
      }
      const expired = await sendPush(c, {subscription: sub.subscription, id: job.id,
        payload: {...job.payload, listingId: job.listing_id || null, receipt: {id: job.id, token: job.receipt_token}}});
      if (expired) {
        await db(
          "monitor_push_subscriptions?id=eq." + sub.id,
          undefined,
          "DELETE",
        );
        continue;
      }
      await db(
        "monitor_outbox?id=eq." + job.id,
        { state: "sent", sent_at: new Date().toISOString(), error: null },
        "PATCH",
      );
    } catch (e) {
      await db(
        "monitor_outbox?id=eq." + job.id,
        {
          state: job.attempts >= 5 ? "failed" : "pending",
          error: "Push delivery failed; automatic retry pending",
          next_attempt_at: new Date(
            Math.max(
              (e as any).retryAt || 0,
              Date.now() + Math.min(3600000, 60000 * 2 ** job.attempts),
            ),
          ).toISOString(),
        },
        "PATCH",
      );
    }
  }
}
async function pushBatch(c: any) {
  return drainPushQueues({rpc,
    personal: (jobs: any[]) => deliverPersonalBatch(c, jobs),
    shared: (jobs: any[]) => deliverSharedAlerts({rpc, jobs, send: (job: any) => sendPush(c, job)}),
    prepare: () => prepareSharedAlerts({rpc}),
  });
}
async function sendSharedTest(c: any, jobId: string) {
  const jobs = await rpc("monitor_shared_push_claim", {p_limit: 1, p_only: jobId});
  if (!Array.isArray(jobs) || jobs.length > 1 || jobs.some((job: any) => job.id !== jobId))
    throw new Error("Monitor shared alert test is unavailable");
  await deliverSharedAlerts({rpc, jobs, send: (job: any) => sendPush(c, job)});
}
async function checkOwnedCatalogue(userId: string,input: any) {
  const monitor=input.id?await own(userId,input.id):(await db("monitor_recipes?user_id=eq."+eq(userId)+"&archived=eq.false&order=created_at.asc&limit=1"))[0];
  if(!monitor || monitor.archived) throw new TypeError("Create a monitor before checking catalogue access.");
  const searchText=monitor.recipe.searchUrl?undefined:input.op==='catalogueSample'?input.searchText:monitor.recipe.searchTerms[0];
  if(!monitor.recipe.searchUrl && !monitor.recipe.searchTerms.includes(searchText)) throw new TypeError("Choose a saved search from this monitor.");
  const claim=await rpc("monitor_session_claim",{p_user:userId});
  if(!claim.accepted) return {status:'rate_limited',message:'Please wait before checking again.',retryAt:claim.retryAt,connection:await rpc('monitor_connection_status',{p_user:userId})};
  const managed=await managedPublicConnection({rpc,request:fetch,userId,manual:true});
  if(!managed.session) {
    await rpc('monitor_session_finish',{p_user:userId,p_check:claim.checkId,p_monitor:monitor.id,p_revision:monitor.revision,
      p_status:'unavailable',p_http:null,p_received:0,p_items:[],p_retry:managed.retryAt||null});
    return {status:'unavailable',saved:0,message:managed.diagnostics?.challengeSignal?publicFailureMessage({status:managed.httpStatus,diagnostics:managed.diagnostics}):publicMessages[managed.state as keyof typeof publicMessages]||publicMessages.unavailable,
      ...(input.op==='catalogueCheck'?{diagnostics:{stage:'renewal',httpStatus:managed.httpStatus||null,failure:managed.diagnostics||null}}:{}),
      retryAt:managed.retryAt||claim.retryAt,connection:await rpc('monitor_connection_status',{p_user:userId})};
  }
  const peers=await db('monitor_recipes?user_id=eq.'+eq(userId)+'&archived=eq.false&enabled=eq.true');
  peers.push(monitor);
  // Manual URL checks inspect the exact saved filters. A widened URL would
  // contradict its own immutable price fields; only keyword diagnostics share
  // their peer price scope. Automatic scans widen query parameters separately.
  const sourceRecipe=monitor.recipe.searchUrl?monitor.recipe:{...monitor.recipe,...groupSourcePriceScope(peers,monitor)};
  const result=await checkSession({request:fetch,publicSession:managed.session,recipe:monitor.recipe,sourceRecipe,searchText,candidateLinkSearch:true});
  if(result.httpStatus===200 && !await persistPublicSession({rpc,userId,generation:managed.generation,session:managed.session}))
    throw new Error('Catalogue connection changed during the check. Refresh its status.');
  const saved=await rpc('monitor_saved_session_finish',{p_user:userId,p_generation:managed.generation,p_check:claim.checkId,
    p_monitor:monitor.id,p_revision:monitor.revision,p_status:result.status,p_http:result.httpStatus,p_received:result.received,
    p_items:input.op==='catalogueSample'?result.items:[],p_retry:result.retryAt?new Date(result.retryAt).toISOString():null});
  if(!saved) throw new Error('Monitor changed during the check. Refresh its status.');
  // A failed manual check must pause an already running collector too.
  if(!['sample_received','empty'].includes(result.status)) await rpc('monitor_public_failure',{
    p_user:userId,p_generation:managed.generation,p_status:result.status==='rate_limited'?'rate_limited':'blocked',
    p_message:result.httpStatus?publicFailureMessage({status:result.httpStatus,diagnostics:result.diagnostics}):'Catalogue check could not be verified. Monitoring is paused.',
    p_retry:result.retryAt?new Date(result.retryAt).toISOString():null,p_stop:true,p_http:result.httpStatus,p_requests:1});
  return {status:result.status,received:result.received,saved:saved.saved,checkedAt:saved.checkedAt,retryAt:saved.retryAt,
    ...(input.op==='catalogueCheck'?{diagnostics:{stage:'catalogue',httpStatus:result.httpStatus,failure:result.diagnostics??null}}:{}),
    message:result.status==='sample_received'?'Catalogue access verified. Public searches work without your Vinted account token.':
      result.status==='blocked'||result.status==='access_rejected'?publicFailureMessage({status:result.httpStatus,diagnostics:result.diagnostics}):sessionMessages[result.status as keyof typeof sessionMessages],
    connection:await rpc('monitor_connection_status',{p_user:userId})};
}
async function tick(c: any) {
  return runMonitorTick({
    rpc,
    scan: (token: string) => automaticScan({rpc, request: fetch, token, candidateLinkSearch: true}),
    push: () => pushBatch(c),
  });
}
async function body(req: Request) {
  const reader = req.body?.getReader();
  if (!reader) throw new TypeError("Missing request");
  let text = "",
    n = 0;
  const decoder = new TextDecoder();
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      n += value.length;
      if (n > 20000) throw new TypeError("Request too large");
      text += decoder.decode(value, { stream: true });
    }
    text += decoder.decode();
    return JSON.parse(text);
  } finally {
    await reader.cancel().catch(() => {});
  }
}
Deno.serve(async (req) => {
  const origin = req.headers.get("origin");
  if (origin && !stagingOrigins.has(origin)) return new Response(null, {status:403});
  const cors = {...corsHeaders, "Access-Control-Allow-Origin":origin || "https://test.retrade-uk.com"};
  const reply = (data: unknown, status = 200) =>
    Response.json(data, { status, headers: { ...cors, "Cache-Control": "no-store" } });
  if (url !== "https://dvnrxmdejxfuazmpnudj.supabase.co")
    return reply({ error: "Staging binding required" }, 503);
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  if (req.method !== "POST") return reply({ error: "POST required" }, 405);
  let sharedRequest = false;
  try {
    const input = await body(req);
    sharedRequest = sharedPushOperations.has(input?.op);
    if (input.op === "pushReceipt") {
      if (!/^[a-f0-9-]{36}$/.test(input.id || "") || !/^[a-f0-9-]{36}$/.test(input.token || "") || !['received','displayed','failed'].includes(input.status)
          || (input.channel !== undefined && input.channel !== 'shared'))
        return reply({ error: "Invalid receipt" }, 400);
      await rpc(input.channel === 'shared' ? "monitor_shared_push_receipt" : "monitor_push_receipt",
        {p_id:input.id,p_token:input.token,p_status:input.status});
      return reply({ok:true});
    }
    if (["tick", "sourceCheck", "catalogueCheck", "connectionDiagnostics"].includes(input.op)) {
      const suppliedToken = req.headers.get("x-monitor-token");
      if (!suppliedToken) return reply({error: "Unauthorized"}, 401);
      let c: any;
      try { c = await config(); }
      catch {
        console.error(JSON.stringify({event: "monitor_operator_failure", stage: "configuration", authorised: false}));
        return reply({error: "Monitor service is unavailable.", stage: "configuration"}, 503);
      }
      if (suppliedToken !== c.token)
        return reply({ error: "Unauthorized" }, 401);
      if (input.op === "connectionDiagnostics") {
        if (!/^[a-f0-9-]{36}$/.test(input.userId || "")) throw new TypeError("Owner required");
        return reply(await publicConnectionDiagnostics({rpc,userId:input.userId}));
      }
      if (input.op === "catalogueCheck") {
        if (!/^[a-f0-9-]{36}$/.test(input.userId || "")) throw new TypeError("Owner required");
        return reply(await checkOwnedCatalogue(input.userId,input));
      }
      if (input.op === "sourceCheck") {
        // Explicit operator diagnostic only. Never clears the activation gate,
        // starts jobs, retries a refusal or accepts an arbitrary destination.
        try {
          const linkSearch=input.searchUrl?parseVintedSearchUrl(input.searchUrl):null;
          if (linkSearch) buildVintedSearchParams(linkSearch);
          const {session}=await createPublicSession({request:fetch});
          const source = createVintedSource({ request: fetch, publicSession:session, timeoutMs: 10000, candidateLinkSearch:true });
          const page = await source.searchPage({ ...(linkSearch?{linkSearch}:{searchText:"Canon",minPricePence:0,maxPricePence:16000}),perPage:50 });
          const prices=page.listings.map(x=>x.itemPricePence).filter(x=>Number.isSafeInteger(x));
          return reply({ reachable: true, count: page.rawCount, conditions:page.listings.filter(x=>x.condition).length,
            minPricePence:prices.length?Math.min(...prices):null,maxPricePence:prices.length?Math.max(...prices):null,
            currencies:[...new Set(page.listings.map(x=>x.currency))],
            checkedAt: new Date().toISOString() });
        } catch (error) {
          return reply({ reachable: false, httpStatus: (error as any).status ?? null,
            reason: (error as any).code || "contract_failure", checkedAt: new Date().toISOString() });
        }
      }
      try {
        const outcome = await tick(c);
        return reply(outcome.body, outcome.status);
      } catch {
        console.error(JSON.stringify({event: "monitor_tick_failure", stage: "orchestration", authorised: true}));
        return reply({ok: false, error: "Monitor tick failed.", stage: "orchestration"}, 503);
      }
    }
    const token = req.headers.get("authorization") || "";
    if (!token.startsWith("Bearer "))
      return reply({ error: "Sign in to use monitors" }, 401);
    const auth = await fetch(url + "/auth/v1/user", {
      headers: { apikey: service, Authorization: token },
      signal: AbortSignal.timeout(8000),
    });
    if (!auth.ok)
      return reply({ error: "Session expired. Sign in again." }, 401);
    const user = await auth.json();
    if (!user.id) return reply({ error: "Unauthorized" }, 401);
    const anonymous = user.is_anonymous === true;
    if (sharedPushOperations.has(input.op)) {
      const args = sharedPushInput(input);
      if (input.op === 'sharedPushConfig') {
        const c = await config();
        if (typeof c.vapid?.publicKey !== 'string' || !c.vapid.publicKey)
          throw new Error('Monitor shared alerts are unavailable');
        return reply({available: true, publicKey: c.vapid.publicKey});
      }
      if (input.op === 'sharedPushSubscribe') return reply(sharedPushStatus(await rpc('monitor_shared_push_subscribe', {
        p_user: user.id, p_subscription: args.subscription,
      })));
      if (input.op === 'sharedPushUnsubscribe') return reply(sharedPushStatus(await rpc('monitor_shared_push_unsubscribe', {
        p_user: user.id, p_endpoint: args.endpoint,
      })));
      if (input.op === 'sharedPushStatus') return reply(sharedPushStatus(await rpc('monitor_shared_push_status', {
        p_user: user.id, p_endpoint: args.endpoint,
      })));
      const queued = await rpc('monitor_shared_push_test', {p_user: user.id, p_endpoint: args.endpoint});
      if (queued?.rateLimited) return reply({error: 'Please wait before sending another test.',
        ...(typeof queued.retryAt === 'string' && Number.isFinite(Date.parse(queued.retryAt)) ? {retryAt: queued.retryAt} : {})}, 429);
      if (queued?.jobId === null) return reply({error: 'Enable shared listing alerts on this device first.'}, 409);
      if (typeof queued?.jobId !== 'string' || !/^[a-f0-9-]{36}$/.test(queued.jobId))
        throw new Error('Monitor shared alert test is unavailable');
      await sendSharedTest(await config(), queued.jobId);
      const status = sharedPushStatus(await rpc('monitor_shared_push_status', {p_user: user.id, p_endpoint: args.endpoint}));
      return reply({ok: true, message: 'Test requested for this device. Delivery details distinguish provider acceptance from device acknowledgement.',
        delivery: status.delivery});
    }
    if (anonymous) {
      // Populated staging accounts consume one explicitly published projection.
      // They never inherit the collector's recipes, account state or credentials.
      if (input.op === "bootstrap" || input.op === "status") {
        if (Object.keys(input).some(key => key !== "op")) throw new TypeError("Invalid shared feed request");
        return reply({demoFeed:{enabled:true,readOnly:true,alertsAvailable:true},monitors:[],anonymous:true,
          source:demoSourceStatus(await rpc("monitor_demo_feed_status"))});
      }
      if (input.op === "demoHistory") {
        const args = demoHistoryInput(input);
        let next = args.p_cursor;
        for (let pageNumber = 0; pageNumber < 3; pageNumber++) {
          const page = demoHistoryPage(await rpc("monitor_demo_history", {p_query:args.p_query,p_cursor:next}));
          // Advisory values use only the already-sanitized public listing, never
          // the collector owner's configuration, stored score or private costs.
          page.rows = page.rows.map((row:any) => ({...row, resaleGuide:resaleGuideForListing(row.listing)}));
          if (page.rows.length || !page.nextCursor || pageNumber === 2) return reply(page);
          if (next && next.at === page.nextCursor.at && next.id === page.nextCursor.id)
            throw new Error("Monitor shared feed pagination is unavailable");
          next = page.nextCursor;
        }
      }
      return reply({error:"This test account has a read-only shared listing feed."},403);
    }
    if (input.op === "demoHistory")
      return reply({error:"The shared preview is available in staging test accounts."},403);
    if (input.op === "parseSearchUrl") {
      const search=parseVintedSearchUrl(input.url);
      buildVintedSearchParams(search); // Refuse any facet the catalogue cannot carry.
      const facets=Object.fromEntries(Object.entries(search).filter(([key])=>key.endsWith('Ids')));
      return reply({search:{canonicalUrl:search.canonicalUrl,searchText:search.searchText,
        minPricePence:search.minPricePence,maxPricePence:search.maxPricePence,facets}});
    }
    if (input.op === "cameraPresets") return reply(cameraPresetManifest());
    if (input.op === "installCameraPresets") {
      const manifest=cameraPresetManifest();
      const previous=await db("monitor_recipes?user_id=eq."+user.id+"&select=id,preset_key");
      const keys=new Set(previous.map((m:any)=>m.preset_key));
      const missing=manifest.presets.filter(tier=>!keys.has(tier.key));
      if (previous.length+missing.length>30) throw new TypeError("Monitor limit reached (30). The camera set needs "+missing.length+" free slots.");
      for (const tier of missing) await rpc("monitor_save",{p_user:user.id,p_id:null,p_revision:null,
        p_data:monitorInput({...tier.data,enabled:false,notifications:false},{candidateLinkSearch:true}),p_preset:tier.key});
      return reply({created:missing.length,existing:manifest.presets.length-missing.length,
        message:missing.length?"Added "+missing.length+" paused camera monitors. Review their rules, then enable the searches you want.":"The camera starter set is already saved. Existing settings were kept."});
    }
    if (input.op === "connectionAutomatic") {
      if (anonymous || typeof input.enabled !== 'boolean') return reply({error:'Registered account and enabled setting required'},403);
      if (input.enabled) await rpc("monitor_trial_start",{p_user:user.id});
      else await rpc("monitor_connection_automatic",{p_user:user.id,p_enabled:false});
      return reply({connection:await rpc("monitor_connection_status",{p_user:user.id}),message:input.enabled?'12-hour trial scheduled. Waiting for the first successful scan; the initial baseline is silent.':'Automatic searches paused.'});
    }
    if (input.op === "connectionDisconnect") {
      if (anonymous) return reply({ error: "Sign in with a registered staging account to connect Vinted." }, 403);
      await rpc("monitor_connection_disconnect", { p_user: user.id });
      return reply({ connection: await rpc("monitor_connection_status", { p_user: user.id }), message: "Catalogue session and any saved Vinted credentials deleted. Monitoring is paused." });
    }
    if (["catalogueTest", "catalogueSample"].includes(input.op)) {
      if (anonymous) return reply({error:"Sign in with a registered staging account to check catalogue access."},403);
      return reply(await checkOwnedCatalogue(user.id,input));
    }
    if (["connectionTest", "savedSessionCheck", "sessionCheck"].includes(input.op))
      return reply({error:"Monitor setup has changed. Refresh RETRADE and use Check catalogue access; account tokens are no longer required."},409);
    if (input.op === "bootstrap" || input.op === "status") {
      const c = await config();
      // Opening the page must not install searches or consume a user's slots.
      const monitors = await db(
        "monitor_recipes?user_id=eq." + user.id + "&order=created_at.asc",
      );
      const subscriptions = await db(
        "monitor_push_subscriptions?user_id=eq." + user.id + "&select=id",
      );
      const connection = anonymous ? {state:'disconnected',stored:false,automatic:false} : await rpc("monitor_connection_status", {p_user:user.id});
      const connectedSource = connection.stored || connection.scanCheckedAt ? {
        status: connection.automatic ? (connection.state !== 'verified' ? 'degraded' : connection.scanStatus === 'ready' ? 'ready' : connection.scanStatus === 'waiting' ? 'starting' : 'degraded') : connection.canStart ? 'paused' : 'blocked',
        message: connection.automatic ? connection.scanMessage || 'Waiting for the next scheduled scan.' : connection.canStart ? 'Catalogue access verified. Start the 12-hour trial when ready.' : connection.state !== 'verified' ? 'Catalogue access needs a check in Settings.' : connection.searchStatus==='access_rejected' ? sessionMessages.access_rejected : connection.scanMessage || 'Waiting for the first scheduled scan.',
        checkedAt: connection.scanCheckedAt || connection.checkedAt, retryAt: connection.scanRetryAt,
        automatic:connection.automatic, intervalSeconds:60, trialEndsAt:connection.trialEndsAt
      } : null;
      if (connectedSource?.automatic && connectedSource.checkedAt && Date.parse(connectedSource.checkedAt)<Date.now()-180000 && connectedSource.status==='ready') {
        connectedSource.status='degraded';connectedSource.message='Scheduled scans are stale. The last successful check was more than three minutes ago.';
      }
      const cameraPolicy = cameraPresetManifest().policy;
      return reply({
        monitors,
        capabilities: { productSearches:true, sessionCheck: true, persistentConnection: true, publicCatalogue:true, automaticMonitoring: true, savedSearchUrls:true, cameraPresets:true, sharedAlerts:true },
        connection,
        pushDevices: anonymous ? [] : await rpc("monitor_push_status",{p_user:user.id}),
        canonModels: canon.models.map((model: any) => model.id),
        cameraPolicy: {
          highSpendThresholdPence: cameraPolicy.highSpendThresholdPence,
          highSpendMinProfitPence: cameraPolicy.highSpendMinProfitPence,
        },
        anonymous,
        pushKey: c.vapid.publicKey,
        devices: subscriptions.length,
        source: connectedSource || {
          status: c.source_status,
          message: c.source_message,
          checkedAt: c.checked_at,
          retryAt: c.retry_at,
        },
      });
    }
    if (input.op === "save") {
      const data = monitorInput(input,{candidateLinkSearch:true});
      if (anonymous) {
        data.enabled = false;
        data.notifications = false;
      }
      if (input.id) await own(user.id, input.id);
      return reply({
        monitor: await rpc("monitor_save", {
          p_user: user.id,
          p_id: input.id || null,
          p_revision: input.revision || null,
          p_data: data,
        }),
      });
    }
    if (input.op === "device") {
      if (typeof input.endpoint !== "string" || input.endpoint.length > 2048)
        throw new TypeError("Invalid device");
      const rows = await db("monitor_push_subscriptions?user_id=eq." + user.id +
        "&endpoint=eq." + eq(input.endpoint) + "&select=id&limit=1");
      return reply({ registered: rows.length === 1 });
    }
    if (input.op === "history") {
      const m = await own(user.id, input.id);
      if (!['all','new','saved'].includes(input.filter) || typeof input.query !== 'string' || input.query.length > 100)
        throw new TypeError("Invalid history filter");
      const c = input.cursor;
      if (c != null && (typeof c !== 'object' || typeof c.at !== 'string' || c.at.length > 40 || !Number.isFinite(Date.parse(c.at)) || typeof c.id !== 'string' || !/^[1-9]\d{0,19}$/.test(c.id)))
        throw new TypeError("Invalid history cursor");
      const history = await rpc("monitor_history", {p_user:user.id,p_monitor:m.id,p_filter:input.filter,p_query:input.query,p_cursor:c || null});
      history.rows = history.rows.flatMap((row:any) => {
        const result = matchListing(row.listing,m.recipe);
        if (result.status !== 'match') return [];
        const camera = !m.recipe.productType || m.recipe.productType === 'camera';
        // Keep the original decision. Include any new owner-defined warnings
        // when assessing a past listing after an edit to a product search.
        const warnings = m.recipe.productType && result.warnings.length
          ? [...new Set([...(row.result?.warnings || []), ...result.warnings])] : null;
        return [{...row, ...(warnings ? {result:{...row.result,warnings}} : {}),
          resaleGuide:camera ? resaleGuideForListing(row.listing) : null}];
      });
      return reply(history);
    }
    if (input.op === "itemState") {
      const m = await own(user.id, input.id);
      if (typeof input.listingId !== 'string' || !/^[1-9]\d{0,19}$/.test(input.listingId) ||
          (input.saved !== undefined && typeof input.saved !== 'boolean') ||
          (input.read !== undefined && typeof input.read !== 'boolean') ||
          (input.saved === undefined && input.read === undefined)) throw new TypeError("Invalid listing action");
      await rpc("monitor_set_item_state", {p_user:user.id,p_monitor:m.id,p_listing:input.listingId,p_saved:input.saved ?? null,p_read:input.read ?? null});
      return reply({ok:true});
    }
    if (input.op === "feed") {
      const m = await own(user.id, input.id);
      const snapshot = await rpc("monitor_feed_snapshot", {
        p_user: user.id, p_monitor: m.id, p_revision: m.revision,
      });
      snapshot.matches = snapshot.matches.filter((row:any) => matchListing(row.listing,m.recipe).status === 'match')
        .map((row:any) => ({...row, resaleGuide:resaleGuideForListing(row.listing)}));
      return reply(buildFeed(snapshot));
    }

    if (input.op === "compare") {
      const m = await own(user.id, input.id);
      const x = comparatorInput(input);
      await rpc("monitor_compare", {
        p_user: user.id,
        p_monitor: m.id,
        p_revision: m.revision,
        p_listing: x.listingId,
        p_at: x.observedAt,
      });
      return reply({ ok: true });
    }
    if (input.op === "subscribe") {
      if (anonymous)
        return reply(
          { error: "Use a registered staging account for phone notifications" },
          403,
        );
      const subscription = subscriptionInput(input.subscription);
      // Explicit opt-in rebinds this browser endpoint; old queued deliveries cascade away.
      await rpc("monitor_subscribe", {
        p_user: user.id,
        p_subscription: subscription,
      });
      return reply({ ok: true });
    }
    if (input.op === "unsubscribe") {
      if (typeof input.endpoint !== "string")
        throw new TypeError("Missing device");
      await db(
        "monitor_push_subscriptions?user_id=eq." +
          user.id +
          "&endpoint=eq." +
          eq(input.endpoint),
        undefined,
        "DELETE",
      );
      return reply({ ok: true });
    }
    if (input.op === "testPush") {
      if (anonymous)
        return reply(
          { error: "Use a registered staging account for phone notifications" },
          403,
        );
      const subs = await db("monitor_push_subscriptions?user_id=eq." + user.id +
        (input.all === true ? "" : "&endpoint=eq." + eq(String(input.endpoint))));
      if (!subs.length) throw new TypeError("Enable notifications on this device first");
      const ids: string[] = [];
      for (const sub of subs) {
        const recent = await db("monitor_outbox?subscription_id=eq." + sub.id + "&monitor_id=is.null&next_attempt_at=gt." + eq(new Date(Date.now()-60000).toISOString()) + "&limit=1");
        if (recent.length) continue;
        const [job] = await db("monitor_outbox", {subscription_id:sub.id,payload:{userId:user.id,
          title:"RETRADE · Test notification",body:"Your device received a RETRADE test. Tap to open staging.",tag:"monitor-test-"+crypto.randomUUID()}});
        ids.push(job.id);
      }
      if (!ids.length) return reply({error:"Wait a few minutes before sending another test."},429);
      // Preserve the personal test's existing personal-only drain. It must not
      // enqueue or trigger shared-audience listing deliveries as a side effect.
      await deliverPersonalBatch(await config(), await rpc("monitor_push_claim"));
      return reply({ok:true,message:"Test requested for " + ids.length + " device(s). Delivery details below distinguish provider acceptance from device acknowledgement.",
        pushDevices:await rpc("monitor_push_status",{p_user:user.id})});
    }

    return reply({ error: "Unknown operation" }, 400);
  } catch (e) {
    const message = (e as Error).message;
    // Shared device routes have a fixed public error surface. A database or
    // transport diagnostic must not disclose an endpoint, key or owner field.
    if (sharedRequest) {
      if (message === 'Monitor push device limit reached (5)')
        return reply({error: 'The five-device limit is reached. Disable alerts on another device first.'}, 409);
      return reply({error: e instanceof TypeError
        ? 'Invalid shared alert request. Refresh this device and retry.'
        : 'Shared alerts are unavailable. Please retry.'}, e instanceof TypeError ? 400 : 503);
    }
    return reply(
      {
        error:
          message.includes("Monitor") || e instanceof TypeError
            ? message
            : "Monitor request failed. Please retry.",
      },
      400,
    );
  }
});
