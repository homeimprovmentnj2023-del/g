/*
 * Dispatch engine: decides what happens to a confirmed job.
 *
 * It has no network or database code. handle(state, event, now) returns the new
 * state plus a list of messages for the caller to deliver, so the same file runs
 * in Node, in the browser demo and in an n8n Code node.
 *
 * Rule that must never break: a job is only offered to a technician the owner
 * tapped. The one follow-up is an update to a technician who already has the job.
 * The customer is only texted once a technician has accepted.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.DispatchEngine = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const MIN = 60 * 1000;

  // ---------- dates ----------

  // Offset of a time zone from UTC, in ms, at a given instant.
  function tzOffset(ms, tz) {
    const p = {};
    new Intl.DateTimeFormat('en-US', {
      timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric',
      hour: 'numeric', minute: 'numeric', second: 'numeric',
    }).formatToParts(new Date(ms)).forEach((x) => { p[x.type] = Number(x.value); });
    return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(ms / 1000) * 1000;
  }

  // "2027-01-05" + "14:00" on the wall clock of a time zone -> instant in ms.
  function toInstant(date, time, tz) {
    const guess = Date.parse(date + 'T' + time + ':00Z');
    const first = guess - tzOffset(guess, tz);
    return guess - tzOffset(first, tz);
  }

  function localDate(ms, tz) {
    return new Date(ms + tzOffset(ms, tz)).toISOString().slice(0, 10);
  }

  function addDays(date, n) {
    return new Date(Date.parse(date + 'T00:00:00Z') + n * 24 * 60 * MIN).toISOString().slice(0, 10);
  }

  function isDate(s) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s || '')) return false;
    const t = Date.parse(s + 'T00:00:00Z');
    return !isNaN(t) && new Date(t).toISOString().slice(0, 10) === s;
  }

  function isTime(s) { return /^([01]\d|2[0-3]):[0-5]\d$/.test(s || ''); }

  function dayLabel(date) {
    return new Date(date + 'T00:00:00Z').toLocaleDateString('en-US',
      { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' });
  }

  function clock(time) {
    const h = Number(time.slice(0, 2)), m = time.slice(3);
    return (h % 12 || 12) + (m === '00' ? '' : ':' + m) + (h < 12 ? ' AM' : ' PM');
  }

  // ---------- jobs ----------

  function findArea(zip, config) {
    return config.areas.find((a) => a.zipPrefixes.includes(String(zip || '').slice(0, 3))) || null;
  }

  function problems(job, area, now) {
    const out = [];
    if (!String(job.address || '').trim()) out.push('address is missing');
    if (!/^\d{5}$/.test(job.zip || '')) out.push('ZIP code is missing or wrong');
    if (!isDate(job.date)) out.push('date is missing or wrong');
    if (!isTime(job.start) || !isTime(job.end)) out.push('time is missing or wrong');
    else if (job.end <= job.start) out.push('end time is not after the start time');
    if (!out.length && area && toInstant(job.date, job.end, area.tz) <= now) out.push('date is in the past');
    return out;
  }

  // When the owner should be asked: now for this week or tomorrow, otherwise the
  // evening before the job's Monday-to-Sunday week starts.
  function releaseAt(job, area, config, now) {
    const tz = area ? area.tz : config.ownerTz;
    if (job.date <= addDays(localDate(now, tz), 1)) return now;
    const weekday = (new Date(job.date + 'T00:00:00Z').getUTCDay() + 6) % 7; // Monday = 0
    const sunday = addDays(job.date, -weekday - 1);
    return Math.max(now, toInstant(sunday, config.weeklyReleaseTime, config.ownerTz));
  }

  function span(job, config) {
    const area = findArea(job.zip, config);
    const tz = area ? area.tz : config.ownerTz;
    return [toInstant(job.date, job.start, tz), toInstant(job.date, job.end, tz)];
  }

  // Busy = already holds, or has been offered, another job at an overlapping time.
  function isBusy(state, techId, job, config) {
    const [s, e] = span(job, config);
    return Object.values(state.jobs).some((other) => {
      if (other.id === job.id || other.techId !== techId) return false;
      if (other.status !== 'offered' && other.status !== 'accepted') return false;
      const [os, oe] = span(other, config);
      return os < e && s < oe;
    });
  }

  function candidates(state, job, config, everyone) {
    const area = findArea(job.zip, config);
    return config.technicians
      .filter((t) => t.active !== false && (everyone || (area && t.areas.includes(area.id))))
      .map((t) => ({ tech: t, busy: isBusy(state, t.id, job, config), saidNo: job.declined.includes(t.id) }))
      .sort((a, b) => (a.busy + a.saidNo) - (b.busy + b.saidNo));
  }

  // ---------- messages ----------

  function details(job, config, forTech) {
    const lines = [
      dayLabel(job.date) + ', ' + clock(job.start) + ' to ' + clock(job.end) + ' (local time)',
      job.address + ', ' + job.zip,
      job.service + (job.price && (!forTech || config.showPriceToTechnician) ? ', $' + job.price : ''),
    ];
    if (job.phone && (!forTech || config.showCustomerPhoneToTechnician)) lines.push('Customer: ' + job.phone);
    if (job.notes) lines.push('Notes: ' + job.notes);
    return lines.join('\n');
  }

  function ownerCard(state, job, config, heading, everyone) {
    const list = candidates(state, job, config, everyone);
    const best = list.find((c) => !c.busy && !c.saidNo);
    const lines = [heading + ' #' + job.number, details(job, config, false)];
    if (best && !everyone) lines.push('Suggested: ' + best.tech.name);
    else if (!list.length) lines.push('No technician in this area.');
    else if (!best) lines.push('Nobody is free at this time.');
    const buttons = list.map((c) => ({
      label: 'Send to ' + c.tech.name + (c.saidNo ? ' (said no)' : c.busy ? ' (busy)' : ''),
      action: 'send', techId: c.tech.id,
    }));
    if (!everyone && list.length < config.technicians.length) buttons.push({ label: 'Someone else', action: 'more' });
    buttons.push({ label: 'Hold', action: 'hold' });
    return { to: 'owner', jobId: job.id, text: lines.join('\n'), buttons };
  }

  const toOwner = (job, text) => ({ to: 'owner', jobId: job && job.id, text, buttons: [] });
  const toTech = (tech, job, text) => ({
    to: 'technician', techId: tech.id, channel: tech.channel, jobId: job && job.id, text, buttons: [],
  });

  const toCustomer = (job, text) => ({ to: 'customer', channel: 'sms', phone: job.phone, jobId: job.id, text, buttons: [] });

  // ---------- steps ----------

  // The day-before text. Runs after every event, so a job accepted late still
  // gets its text right away, and never outside texting hours.
  function customerTexts(ctx, isTick) {
    const { config, now, out } = ctx;
    for (const job of Object.values(ctx.state.jobs)) {
      if (job.customerDone || !['needs_owner', 'offered', 'accepted', 'held'].includes(job.status)) continue;
      const area = findArea(job.zip, config);
      const tz = area ? area.tz : config.ownerTz;
      const today = localDate(now, tz);
      if (now < toInstant(addDays(job.date, -1), config.customerTextTime, tz)) continue;
      if (now >= toInstant(job.date, job.start, tz)) continue;
      if (now < toInstant(today, config.textingHours[0], tz) || now >= toInstant(today, config.textingHours[1], tz)) continue;
      if (job.status !== 'accepted') {
        if (isTick && !job.customerWarned && now - job.askedAt >= config.ownerReminderMinutes * MIN) {
          job.customerWarned = true;
          out.push(toOwner(job, 'The customer for job #' + job.number + ' has not been texted yet, because no technician has accepted it.'));
        }
        continue;
      }
      job.customerDone = true;
      if (job.phone.replace(/\D/g, '').length < 10) {
        out.push(toOwner(job, 'Job #' + job.number + ' has no good phone number, so the customer was not texted. Please message them.'));
        continue;
      }
      out.push(toCustomer(job, 'Hi, this is ' + config.businessName + '. We\'ll be there ' + (job.date === today ? 'today' : 'tomorrow') + ', '
        + dayLabel(job.date) + ', between ' + clock(job.start) + ' and ' + clock(job.end) + ' to get the job done.\n'
        + job.address + '\nReply C to confirm, or R if you need to change it. Reply STOP to stop texts.'));
      out.push(toOwner(job, 'The customer for job #' + job.number + ' was texted.'));
    }
  }

  function customerReply(ctx, ev) {
    const job = ctx.state.jobs[ev.jobId];
    if (!job) return;
    const text = String(ev.text || '').trim();
    const word = text.toLowerCase().replace(/[.!]+$/, '');
    if (word === 'stop') { // the text provider also blocks the number
      job.customerDone = true;
      ctx.out.push(toOwner(job, 'The customer for job #' + job.number + ' asked to stop texts. The job is still on.'));
    } else if (word === 'c') {
      ctx.out.push(toOwner(job, 'The customer CONFIRMED job #' + job.number + '.'));
      ctx.out.push(toCustomer(job, 'Thank you, you\'re confirmed.'));
    } else if (word === 'r') {
      ctx.out.push(toOwner(job, 'The customer wants to CHANGE job #' + job.number + '. Please contact them. The technician has not been told.'));
      ctx.out.push(toCustomer(job, 'No problem. We\'ll contact you to find a new time.'));
    } else ctx.out.push(toOwner(job, 'The customer for job #' + job.number + ' wrote: ' + text));
  }

  function askOwner(ctx, job, heading) {
    job.status = 'needs_owner';
    job.askedAt = job.askedAt || ctx.now;
    job.techId = null;
    job.offerExpiresAt = null;
    job.remindAt = ctx.now + ctx.config.ownerReminderMinutes * MIN;
    ctx.out.push(ownerCard(ctx.state, job, ctx.config, heading));
  }

  function route(ctx, job, heading) {
    const area = findArea(job.zip, ctx.config);
    const bad = problems(job, area, ctx.now);
    job.techId = null;
    job.offerExpiresAt = null;
    job.remindAt = null;
    job.releaseAt = null;
    if (bad.length) {
      job.status = 'needs_info';
      ctx.out.push(toOwner(job, 'Job #' + job.number + ' needs a fix before it can go out: ' + bad.join(', ') + '.'));
      return;
    }
    const at = releaseAt(job, area, ctx.config, ctx.now);
    if (at > ctx.now) {
      job.status = 'waiting';
      job.releaseAt = at;
      return;
    }
    askOwner(ctx, job, heading);
  }

  function offer(ctx, job, tech, heading) {
    job.status = 'offered';
    job.techId = tech.id;
    job.remindAt = null;
    job.offerExpiresAt = ctx.now + ctx.config.technicianReplyMinutes * MIN;
    ctx.out.push(toTech(tech, job, heading + ' #' + job.number + '\n' + details(job, ctx.config, true)
      + '\nReply 1 to accept, 2 if you can\'t'));
  }

  const FIELDS = ['address', 'zip', 'date', 'start', 'end', 'service', 'price', 'phone', 'notes'];

  function jobConfirmed(ctx, data) {
    const { state, config, out } = ctx;
    if (!data || !data.id) throw new Error('job needs an id');
    const existing = state.jobs[data.id];
    if (!existing) {
      const job = { id: data.id, number: state.nextNumber++, declined: [], status: 'new', askedAt: null };
      FIELDS.forEach((f) => { job[f] = data[f] == null ? '' : String(data[f]); });
      state.jobs[job.id] = job;
      route(ctx, job, 'New job');
      return;
    }

    // Same booking again: ignore exact repeats, otherwise treat it as a change.
    const changed = FIELDS.filter((f) => data[f] != null && String(data[f]) !== existing[f]);
    if (!changed.length && existing.status !== 'cancelled') return;
    const tech = techById(config, existing.techId);
    const hadTech = tech && (existing.status === 'offered' || existing.status === 'accepted');
    const wasHeld = existing.status === 'held';
    changed.forEach((f) => { existing[f] = String(data[f]); });
    if (changed.some((f) => ['address', 'zip', 'date', 'start', 'end'].includes(f)) || existing.status === 'cancelled') {
      existing.declined = [];
      existing.customerDone = existing.customerWarned = false; // the old text is now wrong
    }

    if (hadTech) {
      const area = findArea(existing.zip, config);
      const fits = !problems(existing, area, ctx.now).length && area && tech.areas.includes(area.id)
        && !isBusy(state, tech.id, existing, config);
      if (fits) {
        offer(ctx, existing, tech, 'CHANGED job');
        out.push(toOwner(existing, 'Job #' + existing.number + ' changed. ' + tech.name + ' was asked to confirm again.\n'
          + details(existing, config, false)));
        return;
      }
      out.push(toTech(tech, existing, 'Job #' + existing.number + ' changed and is no longer yours. Please don\'t go.'));
    }
    if (wasHeld) {
      out.push(ownerCard(state, existing, config, 'Held job changed'));
      return;
    }
    route(ctx, existing, 'Job changed');
  }

  function jobCancelled(ctx, id) {
    const job = ctx.state.jobs[id];
    if (!job || job.status === 'cancelled') return;
    const tech = techById(ctx.config, job.techId);
    if (tech) ctx.out.push(toTech(tech, job, 'Job #' + job.number + ' is CANCELLED. Please don\'t go.'));
    job.status = 'cancelled';
    job.techId = job.offerExpiresAt = job.remindAt = job.releaseAt = null;
    ctx.out.push(toOwner(job, 'Job #' + job.number + ' was cancelled.' + (tech ? ' ' + tech.name + ' was told.' : '')));
  }

  function ownerAction(ctx, ev) {
    const { state, config, out } = ctx;
    const job = state.jobs[ev.jobId];
    if (!job) return;
    // Old cards stay in the chat, so a tap can arrive after the job moved on.
    if (job.status !== 'needs_owner' && job.status !== 'held') {
      const tech = techById(config, job.techId);
      const why = { offered: 'was already sent to ' + (tech && tech.name), accepted: 'was already accepted by ' + (tech && tech.name),
        cancelled: 'was cancelled', needs_info: 'still needs a fix', waiting: 'is waiting for its week' }[job.status];
      out.push(toOwner(job, 'Nothing sent: job #' + job.number + ' ' + why + '.'));
      return;
    }
    if (ev.action === 'more') {
      out.push(ownerCard(state, job, config, 'All technicians for job', true));
    } else if (ev.action === 'hold') {
      job.status = 'held';
      job.remindAt = null;
      out.push(toOwner(job, 'Job #' + job.number + ' is on hold. Tap a name on its card when you\'re ready.'));
    } else if (ev.action === 'send') {
      const tech = techById(config, ev.techId);
      if (!tech || tech.active === false) return;
      if (problems(job, findArea(job.zip, config), ctx.now).length) { route(ctx, job, 'Job'); return; }
      offer(ctx, job, tech, 'New job');
      out.push(toOwner(job, 'Job #' + job.number + ' sent to ' + tech.name + '.'));
    }
  }

  function techReply(ctx, ev) {
    const { state, config, out } = ctx;
    const tech = techById(config, ev.techId);
    if (!tech) return;
    const m = /^\s*([12])(?:\s+#?(\d+))?\s*[.!]?\s*$/.exec(ev.text || '');
    const open = Object.values(state.jobs).filter((j) => j.status === 'offered' && j.techId === tech.id);
    if (!m) {
      out.push(toOwner(null, tech.name + ' wrote: ' + ev.text));
      if (open.length) out.push(toTech(tech, null, 'I passed that to the office. Reply 1 to accept, 2 if you can\'t.'));
      return;
    }
    let job;
    if (m[2]) job = open.find((j) => j.number === Number(m[2]));
    else if (open.length > 1) {
      const n = open.map((j) => j.number);
      out.push(toTech(tech, null, 'You have ' + n.length + ' jobs waiting: ' + n.map((x) => '#' + x).join(', ')
        + '. Add the job number, for example: ' + m[1] + ' ' + n[0]));
      return;
    } else job = open[0];
    if (!job) {
      out.push(toTech(tech, null, 'That job is not open for you right now. The office will contact you if they need you.'));
      out.push(toOwner(null, tech.name + ' replied ' + ev.text.trim() + ', but has no open job.'));
      return;
    }
    if (m[1] === '1') {
      job.status = 'accepted';
      job.offerExpiresAt = null;
      out.push(toTech(tech, job, 'Confirmed. Job #' + job.number + ' is yours.'));
      out.push(toOwner(job, tech.name + ' accepted job #' + job.number + '.'));
    } else {
      job.declined.push(tech.id);
      out.push(toTech(tech, job, 'OK, job #' + job.number + ' goes to someone else.'));
      askOwner(ctx, job, tech.name + ' can\'t do job');
    }
  }

  function tick(ctx) {
    for (const job of Object.values(ctx.state.jobs)) {
      const tech = techById(ctx.config, job.techId);
      if (job.status === 'waiting' && job.releaseAt <= ctx.now) route(ctx, job, 'New job');
      else if (job.status === 'offered' && job.offerExpiresAt <= ctx.now) {
        ctx.out.push(toTech(tech, job, 'Job #' + job.number + ' is no longer open because we got no answer. Please don\'t go.'));
        askOwner(ctx, job, 'No answer from ' + tech.name + ' for job');
      } else if (job.status === 'needs_owner' && job.remindAt && job.remindAt <= ctx.now) {
        job.remindAt = null; // one reminder per card
        ctx.out.push(ownerCard(ctx.state, job, ctx.config, 'Reminder: pick a technician for job'));
      }
    }
  }

  function sendFailed(ctx, ev) {
    const job = ctx.state.jobs[ev.jobId];
    if (job && ev.to === 'customer') {
      ctx.out.push(toOwner(job, 'The text to the customer for job #' + job.number + ' FAILED. Please contact them.'));
      return;
    }
    const tech = techById(ctx.config, ev.techId);
    if (!job || !tech || job.techId !== tech.id) return;
    if (job.status === 'offered') askOwner(ctx, job, 'Message to ' + tech.name + ' FAILED for job');
    else ctx.out.push(toOwner(job, 'A message to ' + tech.name + ' about job #' + job.number + ' failed. Please call them.'));
  }

  function techById(config, id) { return config.technicians.find((t) => t.id === id) || null; }

  function emptyState() { return { nextNumber: 101, jobs: {} }; }

  function handle(state, event, now, config) {
    const ctx = { state: JSON.parse(JSON.stringify(state)), now, config, out: [] };
    switch (event.type) {
      case 'job_confirmed': jobConfirmed(ctx, event.job); break;
      case 'job_cancelled': jobCancelled(ctx, event.jobId); break;
      case 'owner_action': ownerAction(ctx, event); break;
      case 'tech_reply': techReply(ctx, event); break;
      case 'customer_reply': customerReply(ctx, event); break;
      case 'send_failed': sendFailed(ctx, event); break;
      case 'tick': tick(ctx); break;
      default: throw new Error('unknown event: ' + event.type);
    }
    customerTexts(ctx, event.type === 'tick');
    return { state: ctx.state, messages: ctx.out };
  }

  return { handle, emptyState, toInstant, localDate, findArea };
});
