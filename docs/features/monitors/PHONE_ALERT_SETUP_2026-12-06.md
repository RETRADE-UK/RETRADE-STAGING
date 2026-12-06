# Phone notification setup

## Problem and scope

The existing staging collector, Web Push sender, service worker and separate
shared-camera audience are already deployed. The missing user-facing step is a
working, visible opt-in on the actual phone. A read-only staging check at 09:18
GMT on 6 December found zero shared subscribers. The existing personal audience
had one Apple subscription, registered on 7 October, and eight retained
provider-accepted jobs with no device receipt or display acknowledgement. This
does not establish that the phone still has that installation or saw a banner.

The Enable handlers previously requested permission in the tap, then awaited
worker/subscription reads and, for shared alerts, a server configuration request
before calling `PushManager.subscribe`. Apple documents calling subscription
directly from the gesture. This change prepares those dependencies first so the
browser subscription itself starts in the Enable event handler.

## Client ownership

`src/features/monitors/page.js` retains ownership of personal and shared device
setup. Preparation reads the service worker, existing origin subscription and
the relevant public VAPID configuration. It never requests permission, creates
a subscription, changes a monitor preference or sends a notification.

Enable remains an explicit user choice and is available only after preparation.
Creating the subscription invokes the browser's permission flow directly from
that choice. The server must then confirm registration before the UI presents
the corresponding audience as enabled. Permission alone is insufficient.

Preparation failures expose an explicit retry. iPhone/iPad browser tabs show
installation guidance: Safari, Share, Add to Home Screen, Open as Web App, then
launch the new icon. The installed app can have a different login session, so
users may need to sign in there. Other supported browsers use the same opt-in
without that installation step.

Registered users can reach alert settings from a compact shortcut in Finds.
Their shared controls remain separate from personal monitor alerts in Settings;
the populated anonymous test account retains its shared controls in Finds.
Existing current-device test and disable actions retain their audience boundary.
The personal control is now explicitly labelled **Disable personal alerts**.
Both audience opt-outs remove only their own server registration and retain the
origin's browser subscription, so stopping personal alerts cannot break an
enabled shared feed.

An in-flight permission prompt may resolve after navigation or sign-out. The
browser owns that prompt; the disposed view must not enroll the resulting
subscription into a different account or update detached UI. Existing cloud
authentication and request cancellation checks remain in force.

## Cookies and consent

Notification permission is distinct from a website cookie choice. Neither
RETRADE cookies nor marketplace session cookies enable Web Push. This release
adds no cookie collection, account-token field, tracking consent or automatic
permission prompt. The existing public catalogue connection is unchanged.

## Validation and release

The browser fixtures simulate a gesture that expires before the next microtask.
Both personal and shared subscription creation must run while that gesture is
active. Tests also cover delayed/failed configuration, retry, iPhone tab versus
installed mode, blocked/unsupported contexts, no automatic enrollment or test,
server registration failure, shared disable isolation, stale status responses,
and sign-out during the browser permission flow. All transport is synthetic.

Run the repository safety/build and browser/compatibility gates on the exact PR
head and actual merge. The cache generation is `20261206-alert-layout-staging`.
This is a frontend release: no migration, service deployment, collection reset,
notification preference mutation or production change is required.

Visual review of the first CI screenshots caught a wide-screen installation
layout defect after PR 119 merged. The helper must span the shared card's full
grid width, while desktop actions keep their own column and mobile actions
return to normal stacked placement. The iOS installation fixture now checks
heading readability, helper width and placement as well as permission state.

Physical acceptance remains a separate final step: on the intended iPhone open
the Home Screen app, enable the desired audience, allow the OS prompt and tap
Send test alert. Check provider acceptance, device receipt, display request and
the user's observed banner separately. No automated fixture proves iPhone
delivery. Hosted release evidence belongs in the PR after deployment.

## Platform references checked on 6 December 2026

- [Apple Web Push requirements](https://developer.apple.com/documentation/usernotifications/sending-web-push-notifications-in-web-apps-and-browsers): subscription immediately from a user gesture and server registration of the returned endpoint/keys.
- [Apple iPhone web-app installation](https://support.apple.com/guide/iphone/open-as-web-app-iphea86e5236/27/ios/27): Add to Home Screen and Open as Web App.
- [WebKit Home Screen push](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/): permission, push delivery and Focus behavior.
- [WebKit Safari 26](https://webkit.org/blog/17333/webkit-features-in-safari-26-0/): current Home Screen web-app behavior.
