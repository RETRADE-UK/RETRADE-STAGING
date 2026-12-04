# Opt-in alerts for the shared camera feed

## User-visible need

The populated staging account can now browse real public camera finds, but the
existing phone-alert route belongs to each registered monitor owner. A new
account does not inherit the running collector, and a permission prompt alone
does not attach that account to its listings.

This change gives each authenticated staging user an explicit, device-specific
subscription to **new shared camera listings**. It uses the existing collector
and public feed. It does not create another search engine or require a native
application.

## Product and platform choice

Continue with the existing installable web application. Its manifest, root
service worker and standards-based Web Push transport already exist. A native
application can be considered later for distribution or device features; it is
not a prerequisite for delivering these listing alerts.

The user-facing sequence is:

1. On iPhone or iPad, add the staging website to the Home Screen and open that
   installed web app. Supported Android and desktop browsers can request Web
   Push permission in their normal web-app context.
2. Choose **Enable listing alerts**, then explicitly allow the operating-system
   or browser permission prompt.
3. Choose **Send test alert** on that device and check the actual notification.
4. New eligible listings found after consent can generate alerts. The existing
   history is not sent as a backlog. **Disable alerts** stops this shared feed
   on the current device.

Permission is never requested on page load. Unsupported, blocked, not yet
registered, enabled and failed requests remain distinct. The dummy account shows
the shared-alert card in Finds. Registered accounts have a clearly separate
shared-alert card in Settings, so an upgraded identity keeps access to its own
opt-out without changing personal monitor preferences.

Platform references checked on 4 December 2026:

- [WebKit: Web Push for Home Screen web apps](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/)
  documents iOS/iPadOS support, installation and direct-user-interaction consent.
- [Google: Build a push notification client](https://web.dev/articles/push-notifications-client-codelab)
  documents requesting permission after an explicit user action.
- [MDN: Push API](https://developer.mozilla.org/en-US/docs/Web/API/Push_API)
  describes server-to-service-worker delivery when the application is not open.

## Ownership and consent boundary

Shared recipients and delivery records are private, separate from the existing
personal monitor subscriptions and outbox. A shared opt-in never joins the
collector owner's notification audience. The service verifies Auth first and
pins every device operation to that user; browser requests cannot select an
owner, source monitor or arbitrary notification payload.

An explicit endpoint rebind across accounts fences the old account's delivery
records across the shared and personal stores. Same-user personal subscriptions
and unrelated endpoints are preserved. Shared opt-out affects only the shared
server audience; it must not silently remove a personal monitor subscription.

The HTTP operations are `sharedPushConfig`, `sharedPushStatus`,
`sharedPushSubscribe`, `sharedPushUnsubscribe` and `sharedPushTest`. They serve
only the caller's device. The public configuration returns a public VAPID key,
never its private key or an operator token. Test alerts are explicit and target
the current device only. Device status does not expose another recipient's
endpoint, subscription key or delivery record.

## Collection, delivery and storage

Use the approved shared-feed sources and the same public camera classification
as the visible feed. Only originally observed, non-baseline listings after the
device's consent time and the source's completed baseline are candidates.
Cross-category and cross-revision copies
must not create duplicate alerts or extend the original listing expiry.
Benchmark recipes retain their feed-only contract and cannot produce shared
alerts. All eleven approved active sources were verified as non-benchmark during
implementation; no recipe flag was changed to add this audience.

The private queue and seen ledger retain listing identities rather than copying
listing JSON for every viewer. Candidate evaluation, fanout and delivery are
bounded. Shared and personal deliveries share the existing total send budget;
no extra Vinted collection request is introduced by enabling an alert.

The service classifies at most fifty unique public projections per cycle, with
round-robin progress across five selected devices and reuse of identical rows.
Pending work is capped at fifty jobs per device and one thousand overall. The
existing five-send budget reserves capacity for both audiences and lends unused
capacity to the other. Provider-requested retry delays remain intact.

Dispatch rechecks the recipient, consent generation, approved source, current
eligibility and original expiry. Public notification text is constructed from
the safe projection; private recipes, owner identifiers, credentials and buying
thresholds never enter it. A listing alert opens its validated numeric Vinted
UK item. A labelled test reopens RETRADE. Neither action buys an item.

The existing five-minute retention process also prunes shared delivery records.
Full listing content retains the original seven-day lifetime. Reopening the app,
enabling another phone or retrying delivery must not reset that lifetime.
The provider's own delivery TTL is also capped by the original listing expiry,
up to five minutes, so an offline phone cannot receive an already expired find.

## Acknowledgement contract

Shared encrypted pushes carry `receipt: { id, token, channel: 'shared' }`.
The service worker includes `channel: 'shared'` in its `pushReceipt` request.
Personal receipts omit the channel and retain their previous route. Unknown
channels must not fall back to personal acknowledgement.

The display distinguishes queued, provider-accepted, device-received,
display-requested and failed states. A successful `showNotification` request is
useful device evidence; it is not proof that a person saw a banner. Focus modes,
device settings and the user's actual phone remain part of physical acceptance.

## Verification and rollout

Ship through a reviewed exact-head PR with the existing safety, browser and
compatibility gates, followed by the actual-merge Pages gates. Apply the new
staging-only migration before the reviewed monitor service, preserve the
existing Auth and gateway configuration, and keep every new shared audience
inactive until a real user opts in.

Regression coverage must exercise own-device isolation, cross-account endpoint
transfer, same-user personal preservation, default-off and future-only behavior,
deduplication, original expiry, source revocation, dispatch fencing, bounded work,
retry/receipt semantics, disable/re-enable and frontend permission/disposal races.
Browser and provider tests use synthetic data and mocked transport. They never
contact an actual notification recipient.

Hosted versions, CI results, runtime checks and live UI acceptance belong in the
release PR. Physical phone receipt remains pending until the user enables alerts
and confirms the notification on the intended device. No production promotion
or native-app distribution is included in this release.
