// Background jobs the app queues while the seed works (notifications, emails, live pushes).
// Nothing runs while seeding; jobs are recorded with the in-app time they belong to (`clock`,
// set by the steps as they move through the story), and the notifications step replays the
// notification jobs through the app's own handlers. Emails are never sent.
const recorded = [];
// Job handlers by "queue/name", captured as the services register them
const handlers = {};
let clock = null;

const setClock = (date) => {
  clock = date ?? null;
};

const record = (queue, name, data, options = {}) => {
  recorded.push({ queue, name, data, delay: options.delay ?? 0, at: clock });
};

module.exports = { recorded, handlers, setClock, record };
