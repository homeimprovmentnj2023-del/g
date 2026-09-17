# Google Ads conversion tracking — book.pristinebathrefinishing.com

Two separate systems. Don't confuse them:

- **Conversion tracking** (this file) — tells Google Ads which clicks turned into
  bookings, so bidding can optimize. Requires tags ON the landing page.
- **Customer Match** (`backend/src/customer-match.js`, branch
  `claude/facebook-google-ads-conversion-x05o4r`) — uploads past customers as an
  audience for targeting. Does NOT report conversions.

## 1. Base tag — every page, high in `<head>`

Replace `AW-XXXXXXXXX` with your conversion ID.

```html
<script async src="https://www.googletagmanager.com/gtag/js?id=AW-XXXXXXXXX"></script>
<script>
  window.dataLayer = window.dataLayer || [];
  function gtag(){dataLayer.push(arguments);}
  gtag('js', new Date());
  gtag('config', 'AW-XXXXXXXXX', { 'allow_enhanced_conversions': true });
</script>
```

## 2. Booking submitted — the primary conversion

Fire on SUCCESS (after the booking is confirmed), never on page load.

```html
<script>
function reportBooking(url) {
  var fired = false;
  var go = function () { if (!fired) { fired = true; if (url) window.location = url; } };
  gtag('event', 'conversion', {
    'send_to': 'AW-XXXXXXXXX/BOOKING_LABEL',
    'value': 250.0,              // your average job value
    'currency': 'USD',
    'event_callback': go
  });
  setTimeout(go, 1000);          // don't trap the user if the tag is slow
  return false;
}
</script>
```

The `event_callback` + timeout pattern matters: without it, a redirect can kill
the request before it sends and you silently lose conversions.

## 3. Phone calls — do not skip this

Most bath-refinishing traffic calls instead of filling a form. If you only track
the form, Google optimizes toward the smaller half of your leads.

```html
<a href="tel:+19735551234"
   onclick="gtag('event','conversion',{'send_to':'AW-XXXXXXXXX/CALL_LABEL'});">
  (973) 555-1234
</a>
```

Better: use a **Google forwarding number** (Ads > Assets > Calls) so calls from
ads are tracked server-side and attributed without JS.

## 4. Enhanced conversions for leads

Send hashed contact info with the conversion so Google can match bookings back
to ad clicks even when cookies fail. This recovers a meaningful share of
conversions on mobile Safari.

```html
<script>
gtag('set', 'user_data', {
  'email': userEmail,                 // plain text; gtag hashes it client-side
  'phone_number': userPhoneE164       // must be E.164: +19735551234
});
</script>
```

`backend/src/normalize.js` on the Customer Match branch already produces E.164
phone + normalized email — same normalization rules apply here.

## 5. Where to get the IDs

Google Ads > Goals > Conversions > Summary > (your action) > Tag setup >
Install the tag yourself. The snippet shows `AW-XXXXXXXXX/AbC-D_efGhIjK`:
the part before `/` is the conversion ID, after `/` is the label. Every
conversion action has its OWN label. Booking and call are different actions.

## 6. Verify it actually works

1. Chrome DevTools > Network > filter `google-ads` or `/collect` — submit a test
   booking, confirm a request fires with your conversion label in it.
2. Install **Google Tag Assistant** (tagassistant.google.com) > Connect to the
   URL > walk through a booking > check the conversion event appears.
3. Google Ads > Conversions — status must read **"Recording conversions"**.
   "No recent conversions" or "Tag inactive" after 24h means it is not working.
4. Confirm the conversion action is set to **Primary** (only primary actions
   drive bidding) and counting is **One** for leads, not Every.

## 7. If the booking page is a third-party tool

`book.` on a subdomain usually means a hosted scheduler (Calendly, Housecall Pro,
Jobber, Booker). Check first whether it lets you inject custom HTML / a GTM
container. If it does not:

- use that platform's own Google Ads integration if it has one, or
- move the conversion to the step you DO control (the click that opens the
  booking widget) and accept it counts intent, not completion, or
- import offline conversions from your booking records via GCLID.

Cross-domain note: if ads land on `pristinebathrefinishing.com` and booking
happens on `book.pristinebathrefinishing.com`, same root domain, cookies carry
over fine. If booking is on `calendly.com` or similar, you need cross-domain
linking configured or attribution breaks.

## Common mistakes that silently cost money

- Tag on page load instead of on booking success -> every visitor counts as a
  conversion, bidding optimizes toward nothing.
- Only the form tracked, calls untracked.
- Same label reused for two different conversion actions.
- Redirect fires before the tag sends (see the callback pattern above).
- Conversion action left as Secondary, so it never influences bidding.
