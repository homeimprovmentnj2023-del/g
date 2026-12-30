# Dispatch

Sends confirmed jobs to technicians after the owner approves each one, then texts the
customer the day before.

**Status: not connected to anything.** This is the decision logic, its tests and a
test page with made-up jobs. It sends no messages and does not touch holi.

| File | What it is |
|---|---|
| `engine.js` | All the rules. No network code, so it can run in Node, a browser or an n8n Code node |
| `config.example.js` | Areas, ZIP codes, timings and placeholder technicians |
| `engine.test.js` | Tests: `node --test dispatch/engine.test.js` |
| `index.html` | Test page to tap through the flow |

## Still needed before going live

- Receive bookings, changes and cancellations from holi (n8n), each with a stable id
- Telegram buttons for the owner
- A text and WhatsApp provider, including carrier registration and WhatsApp template approval
- Storage for the state, with one event handled at a time, and a run of `tick` every minute
- Matching incoming replies to a technician or customer by phone number
- Customer permission to be texted, collected when they book

This repository is public. Keep real names, phone numbers, addresses and keys out of it.
