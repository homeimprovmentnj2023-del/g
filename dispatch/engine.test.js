const test = require('node:test');
const assert = require('node:assert');
const E = require('./engine');
const config = require('./config.example');

const at = (date, time, tz = 'America/New_York') => E.toInstant(date, time, tz);
const MIN = 60000;

// Tuesday, January 5 2027, 9 AM in New York.
const NOW = at('2027-01-05', '09:00');
const JOB = { id: 'j1', address: '1 Test St, Newark', zip: '07102', date: '2027-01-07', start: '12:00', end: '14:00', service: 'Bathtub reglazing', price: 349, phone: '201-555-0100' };

function run(start = NOW) {
  const s = { state: E.emptyState(), now: start, last: [] };
  s.do = (event) => {
    const r = E.handle(s.state, event, s.now, config);
    s.state = r.state; s.last = r.messages; return r.messages;
  };
  s.book = (over = {}) => s.do({ type: 'job_confirmed', job: { ...JOB, ...over } });
  s.tap = (action, techId, jobId = 'j1') => s.do({ type: 'owner_action', jobId, action, techId });
  s.reply = (techId, text) => s.do({ type: 'tech_reply', techId, text });
  s.wait = (min) => { s.now += min * MIN; return s.do({ type: 'tick' }); };
  s.status = (id = 'j1') => s.state.jobs[id].status;
  return s;
}
const toTech = (m) => m.filter((x) => x.to === 'technician');
const toOwner = (m) => m.filter((x) => x.to === 'owner');

test('a new job asks the owner and sends nothing to technicians', () => {
  const s = run(); const m = s.book();
  assert.equal(toTech(m).length, 0);
  assert.match(m[0].text, /Suggested: Tech A/);
  assert.deepEqual(m[0].buttons.map((b) => b.label), ['Send to Tech A', 'Send to Tech B', 'Someone else', 'Hold']);
});

test('tap, then accept', () => {
  const s = run(); s.book(); const m = toTech(s.tap('send', 'b'));
  assert.equal(m.length, 1); assert.equal(m[0].techId, 'b'); assert.equal(m[0].channel, 'whatsapp');
  assert.match(m[0].text, /12 PM to 2 PM/); assert.match(m[0].text, /\$349/);
  assert.doesNotMatch(m[0].text, /555-0100/);
  s.reply('b', '1'); assert.equal(s.status(), 'accepted');
  assert.equal(s.wait(60).length, 0);
});

test('a decline goes back to the owner and suggests someone else', () => {
  const s = run(); s.book(); s.tap('send', 'a'); const m = s.reply('a', '2');
  assert.equal(s.status(), 'needs_owner');
  assert.match(toOwner(m)[0].text, /Suggested: Tech B/);
});

test('no answer in 15 minutes closes the offer and asks the owner again', () => {
  const s = run(); s.book(); s.tap('send', 'a');
  assert.equal(s.wait(14).length, 0);
  const m = s.wait(1);
  assert.match(toTech(m)[0].text, /no longer open/); assert.equal(toOwner(m).length, 1);
  s.reply('a', '1'); assert.equal(s.status(), 'needs_owner', 'a late 1 must not take the job');
});

test('the owner gets one reminder after 30 minutes', () => {
  const s = run(); s.book();
  assert.equal(s.wait(29).length, 0); assert.match(s.wait(1)[0].text, /Reminder/); assert.equal(s.wait(300).length, 0);
});

test('hold stops reminders and can still be sent', () => {
  const s = run(); s.book(); s.tap('hold'); assert.equal(s.wait(300).length, 0);
  s.tap('send', 'a'); assert.equal(s.status(), 'offered');
});

test('week rule: this week now, next week on Sunday at 6 PM', () => {
  let s = run(); s.book({ date: '2027-01-10' }); assert.equal(s.status(), 'needs_owner', 'Sunday is still this week');
  s = run(); assert.equal(s.book({ date: '2027-01-11' }).length, 0); assert.equal(s.status(), 'waiting');
  s.now = at('2027-01-10', '17:59'); assert.equal(s.do({ type: 'tick' }).length, 0);
  s.now = at('2027-01-10', '18:00'); assert.equal(s.do({ type: 'tick' }).length, 1); assert.equal(s.status(), 'needs_owner');
});

test('a job for tomorrow goes out now, even on a Sunday morning', () => {
  const s = run(at('2027-01-10', '09:00')); s.book({ date: '2027-01-11' }); assert.equal(s.status(), 'needs_owner');
  s.book({ id: 'j2', date: '2027-01-12' }); assert.equal(s.status('j2'), 'waiting');
});

test('missing or wrong details never reach the technician step', () => {
  for (const bad of [{ address: '' }, { zip: '' }, { zip: '0710' }, { date: '' }, { date: '2027-02-30' }, { start: '' }, { end: '11:00' }, { date: '2027-01-04' }]) {
    const s = run(); const m = s.book(bad);
    assert.equal(s.status(), 'needs_info', JSON.stringify(bad)); assert.equal(m[0].buttons.length, 0);
    assert.equal(toTech(s.tap('send', 'a')).length, 0);
  }
});

test('fixing the details sends the card', () => {
  const s = run(); s.book({ date: '' }); s.book(); assert.equal(s.status(), 'needs_owner');
});

test('ZIP picks the area; Los Angeles does not go to San Jose', () => {
  const s = run();
  assert.match(s.book({ id: 'sj', zip: '95112' })[0].text, /Tech E/);
  assert.match(s.book({ id: 'ch', zip: '60614' })[0].text, /Tech D/);
  assert.match(s.book({ id: 'tp', zip: '33602' })[0].text, /Tech C/);
  const la = s.book({ id: 'la', zip: '90012' })[0];
  assert.match(la.text, /No technician in this area/);
  assert.deepEqual(la.buttons.map((b) => b.action), ['more', 'hold']);
  assert.equal(s.tap('more', null, 'la')[0].buttons.length, 6);
});

test('local time: a San Jose job at 2 PM is 5 PM in New York', () => {
  assert.equal(at('2027-01-07', '14:00', 'America/Los_Angeles'), at('2027-01-07', '17:00'));
  assert.equal(at('2027-07-07', '14:00', 'America/Chicago'), at('2027-07-07', '15:00'));
  const s = run(at('2027-01-07', '16:00')); s.book({ zip: '95112' });
  assert.equal(s.status(), 'needs_owner', 'not in the past yet in San Jose');
});

test('a technician with an overlapping job is not suggested; back to back is fine', () => {
  const s = run(); s.book(); s.tap('send', 'a'); s.reply('a', '1');
  const m = s.book({ id: 'j2', zip: '10001', start: '13:00', end: '15:00' });
  assert.match(m[0].text, /Suggested: Tech B/); assert.ok(m[0].buttons.some((b) => b.label === 'Send to Tech A (busy)'));
  assert.match(s.book({ id: 'j3', start: '14:00', end: '16:00' })[0].text, /Suggested: Tech A/);
});

test('repeat bookings are ignored', () => {
  const s = run(); s.book(); assert.equal(s.book().length, 0);
  s.tap('send', 'a'); s.reply('a', '1'); assert.equal(s.book().length, 0); assert.equal(s.status(), 'accepted');
});

test('a changed time asks the same technician to confirm again', () => {
  const s = run(); s.book(); s.tap('send', 'a'); s.reply('a', '1');
  const m = s.book({ start: '14:00', end: '16:00' });
  assert.match(toTech(m)[0].text, /CHANGED job[\s\S]*2 PM to 4 PM/); assert.equal(s.status(), 'offered');
});

test('a change the technician cannot do releases them and asks the owner', () => {
  const s = run(); s.book(); s.tap('send', 'a'); s.reply('a', '1');
  const m = s.book({ zip: '33602' });
  assert.match(toTech(m)[0].text, /no longer yours/); assert.match(toOwner(m)[0].text, /Tech C/); assert.equal(s.status(), 'needs_owner');
});

test('cancelling tells the technician', () => {
  const s = run(); s.book(); s.tap('send', 'a'); s.reply('a', '1');
  const m = s.do({ type: 'job_cancelled', jobId: 'j1' });
  assert.match(toTech(m)[0].text, /CANCELLED/); assert.equal(toTech(s.tap('send', 'b')).length, 0);
});

test('double taps and old cards do not send twice', () => {
  const s = run(); s.book(); s.tap('send', 'a');
  const m = s.tap('send', 'b'); assert.equal(toTech(m).length, 0); assert.match(m[0].text, /already sent to Tech A/);
});

test('two open offers need the job number', () => {
  const s = run(); s.book(); s.book({ id: 'j2', date: '2027-01-08' }); s.tap('send', 'a'); s.tap('send', 'a', 'j2');
  assert.match(s.reply('a', '1')[0].text, /Add the job number/);
  s.reply('a', '1 102'); assert.equal(s.status('j2'), 'accepted'); assert.equal(s.status('j1'), 'offered');
});

test('other replies are passed to the owner, not guessed', () => {
  const s = run(); s.book(); s.tap('send', 'a');
  const m = s.reply('a', '12 is better for me'); assert.match(toOwner(m)[0].text, /12 is better/); assert.equal(s.status(), 'offered');
});

test('a technician cannot answer for another one', () => {
  const s = run(); s.book(); s.tap('send', 'a'); s.reply('b', '1'); assert.equal(s.status(), 'offered');
});

test('a failed message goes back to the owner', () => {
  const s = run(); s.book(); s.tap('send', 'a');
  const m = s.do({ type: 'send_failed', jobId: 'j1', techId: 'a' }); assert.match(m[0].text, /FAILED/); assert.equal(s.status(), 'needs_owner');
});

const toCust = (m) => m.filter((x) => x.to === 'customer');
const accepted = (s) => { s.book(); s.tap('send', 'a'); s.reply('a', '1'); return s; };
const tickAt = (s, date, time, tz) => { s.now = at(date, time, tz); return s.do({ type: 'tick' }); };

test('the customer is texted at 10 AM the day before, once', () => {
  const s = run(); s.book(); s.tap('send', 'a'); assert.equal(toCust(s.reply('a', '1')).length, 0);
  assert.equal(toCust(tickAt(s, '2027-01-06', '09:59')).length, 0);
  const m = toCust(tickAt(s, '2027-01-06', '10:00'));
  assert.equal(m.length, 1); assert.equal(m[0].phone, '201-555-0100'); assert.match(m[0].text, /tomorrow, Thu, Jan 7, between 12 PM and 2 PM/);
  assert.equal(toCust(s.wait(60)).length, 0);
});

test('no technician yet: the owner is warned and the customer is texted on accept', () => {
  const s = run(); s.book(); const m = tickAt(s, '2027-01-06', '10:00');
  assert.equal(toCust(m).length, 0); assert.ok(m.some((x) => /not been texted yet/.test(x.text)));
  s.tap('send', 'a'); assert.equal(toCust(s.reply('a', '1')).length, 1);
});

test('customer texts use the job local time and stay inside texting hours', () => {
  let s = run(); s.book({ zip: '95112' }); s.tap('send', 'e'); s.reply('e', '1');
  assert.equal(toCust(tickAt(s, '2027-01-06', '10:00')).length, 0);
  assert.equal(toCust(tickAt(s, '2027-01-06', '10:00', 'America/Los_Angeles')).length, 1);
  s = run(at('2027-01-06', '21:30')); accepted(s); assert.equal(toCust(s.last).length, 0);
  assert.match(toCust(tickAt(s, '2027-01-07', '08:00'))[0].text, /today/);
});

test('a changed job is texted again after the technician accepts again', () => {
  const s = accepted(run()); tickAt(s, '2027-01-06', '10:00');
  assert.equal(toCust(s.book({ start: '15:00', end: '17:00' })).length, 0);
  assert.match(toCust(s.reply('a', '1'))[0].text, /3 PM and 5 PM/);
});

test('cancelled jobs are never texted, missing phones go to the owner', () => {
  let s = accepted(run()); s.do({ type: 'job_cancelled', jobId: 'j1' }); assert.equal(tickAt(s, '2027-01-06', '10:00').length, 0);
  s = run(); s.book({ phone: '' }); s.tap('send', 'a'); s.reply('a', '1');
  const m = tickAt(s, '2027-01-06', '10:00'); assert.equal(toCust(m).length, 0); assert.match(m[0].text, /no good phone/);
});

test('customer replies reach the owner', () => {
  const s = accepted(run()); tickAt(s, '2027-01-06', '10:00');
  const say = (text) => toOwner(s.do({ type: 'customer_reply', jobId: 'j1', text }))[0].text;
  assert.match(say('C'), /CONFIRMED/); assert.match(say('r'), /wants to CHANGE/); assert.match(say('Is parking ok?'), /parking/); assert.match(say('STOP'), /stop texts/);
  assert.equal(s.status(), 'accepted');
});
