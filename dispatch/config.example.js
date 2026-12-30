// Example settings. Names are placeholders: real names and phone numbers do not
// belong in this repository.
(function (root, config) {
  if (typeof module === 'object' && module.exports) module.exports = config;
  else root.DispatchConfig = config;
})(typeof self !== 'undefined' ? self : this, (function () {
  const range = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => String(from + i).padStart(3, '0'));
  return {
    ownerTz: 'America/New_York',
    weeklyReleaseTime: '18:00', // Sunday evening, owner's time
    ownerReminderMinutes: 30,
    technicianReplyMinutes: 15,
    customerTextTime: '10:00', // the day before the job, local time. To confirm
    textingHours: ['08:00', '21:00'], // local time
    businessName: 'Bathtub Refinishing & Tile Reglazing', // to confirm
    showPriceToTechnician: true, // to confirm
    showCustomerPhoneToTechnician: false, // to confirm

    // First three digits of the ZIP codes each area covers. To confirm.
    areas: [
      { id: 'nynj', name: 'New York and New Jersey', tz: 'America/New_York', zipPrefixes: ['005', ...range(70, 89), ...range(100, 149)] },
      { id: 'tampa', name: 'Tampa', tz: 'America/New_York', zipPrefixes: ['335', '336', '337', '346'] },
      { id: 'chicago', name: 'Chicago', tz: 'America/Chicago', zipPrefixes: range(600, 608) },
      { id: 'sanjose', name: 'San Jose', tz: 'America/Los_Angeles', zipPrefixes: ['940', '943', '950', '951'] },
    ],

    // The number of technicians in Tampa, Chicago and San Jose is a guess.
    technicians: [
      { id: 'a', name: 'Tech A', channel: 'whatsapp', areas: ['nynj'] },
      { id: 'b', name: 'Tech B', channel: 'whatsapp', areas: ['nynj'] },
      { id: 'c', name: 'Tech C', channel: 'sms', areas: ['tampa'] },
      { id: 'd', name: 'Tech D', channel: 'sms', areas: ['chicago'] },
      { id: 'e', name: 'Tech E', channel: 'sms', areas: ['sanjose'] },
    ],
  };
})());
