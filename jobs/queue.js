const { Queue, Worker } = require("bullmq");
const config = require("../config/env");
const logger = require("../config/logger");
const { reportError } = require("../config/sentry");
const { createRedisConnection } = require("../config/redis");
const { QUEUE, QUEUE_DEFAULTS } = require("../constants/job.constants");
const { getRequestStore, runWithRequestStore } = require("../utils/requestStore");

// The request that queued a job travels with it, so worker logs and errors can be traced back
const REQUEST_ID_KEY = "_requestId";

// One small job layer for the whole app:
//   addJob(queue, name, data, options) → runs handlers[queue][name](data) in a worker.
// With Redis: BullMQ queues with retries and delays (jobs survive restarts).
// Without Redis (local dev, unit tests): the handler runs in this process right after the
// current request, and delayed jobs use a timer, so nothing needs Redis to work locally.

const handlers = {};
const queues = {};
const workers = [];
const timers = new Set();
const intervals = new Set();
// Longest delay a Node timer supports (~24.8 days)
const MAX_TIMER_MS = 2 ** 31 - 1;

const registerHandler = (queueName, jobName, handler) => {
  handlers[queueName] ??= {};
  handlers[queueName][jobName] = handler;
};

const runHandler = async (queueName, jobName, data) => {
  const handler = handlers[queueName]?.[jobName];
  if (!handler) throw new Error(`No handler for job ${queueName}/${jobName}`);
  const { [REQUEST_ID_KEY]: requestId, ...payload } = data ?? {};
  return runWithRequestStore({ requestId }, () => handler(payload));
};

const getQueue = (queueName) => {
  queues[queueName] ??= new Queue(queueName, {
    connection: createRedisConnection(`queue-${queueName}`),
    defaultJobOptions: QUEUE_DEFAULTS[queueName],
  });
  return queues[queueName];
};

const runInProcess = (queueName, jobName, data, delay = 0) => {
  if (delay > MAX_TIMER_MS) {
    logger.warn({ queueName, jobName }, "Job delay too long without Redis; skipped");
    return;
  }
  const timer = setTimeout(async () => {
    timers.delete(timer);
    try {
      await runHandler(queueName, jobName, data);
    } catch (err) {
      logger.error({ err, queueName, jobName }, "Job failed");
      reportError(err, {
        job: { queue: queueName, name: jobName },
        requestId: data?.[REQUEST_ID_KEY],
      });
    }
  }, delay);
  timer.unref?.();
  timers.add(timer);
};

// Never throws: a queue problem must not fail the user's request
const addJob = async (queueName, jobName, data, options = {}) => {
  const { requestId } = getRequestStore();
  const jobData = requestId ? { ...data, [REQUEST_ID_KEY]: requestId } : data;
  try {
    if (!config.redis.isConfigured) return runInProcess(queueName, jobName, jobData, options.delay);
    await getQueue(queueName).add(jobName, jobData, options);
  } catch (err) {
    logger.error({ err, queueName, jobName }, "Could not queue job");
  }
};

/**
 * A job that runs on a schedule. With Redis it's a BullMQ job scheduler (one run per schedule
 * even with several servers); without Redis this process runs it once a day, starting an hour
 * after start-up.
 */
const scheduleDaily = async (queueName, jobName, { id, pattern, timezone }) => {
  if (!config.redis.isConfigured) {
    const run = () => runInProcess(queueName, jobName, {});
    const first = setTimeout(run, 60 * 60 * 1000);
    const daily = setInterval(run, 24 * 60 * 60 * 1000);
    first.unref?.();
    daily.unref?.();
    timers.add(first);
    intervals.add(daily);
    return;
  }
  try {
    await getQueue(queueName).upsertJobScheduler(
      id,
      { pattern, tz: timezone },
      { name: jobName, data: {} },
    );
  } catch (err) {
    logger.error({ err, id }, "Could not schedule job");
  }
};

/** Like scheduleDaily, but every `everyMs` (e.g. writing counters to MySQL every 5 minutes). */
const scheduleEvery = async (queueName, jobName, { id, everyMs }) => {
  if (!config.redis.isConfigured) {
    const timer = setInterval(() => runInProcess(queueName, jobName, {}), everyMs);
    timer.unref?.();
    intervals.add(timer);
    return;
  }
  try {
    await getQueue(queueName).upsertJobScheduler(
      id,
      { every: everyMs },
      { name: jobName, data: {} },
    );
  } catch (err) {
    logger.error({ err, id }, "Could not schedule job");
  }
};

const startWorkers = () => {
  if (!config.redis.isConfigured || workers.length) return;
  Object.values(QUEUE).forEach((queueName) => {
    const worker = new Worker(queueName, (job) => runHandler(queueName, job.name, job.data), {
      connection: createRedisConnection(`worker-${queueName}`),
      concurrency: { [QUEUE.EMAIL]: 5, [QUEUE.MAINTENANCE]: 1 }[queueName] ?? 10,
    });
    worker.on("failed", (job, err) => {
      logger.warn(
        { err, queueName, jobName: job?.name, attempt: job?.attemptsMade },
        "Job attempt failed",
      );
      // Report once, when the last retry has failed
      if (job && job.attemptsMade >= (job.opts.attempts ?? 1))
        reportError(err, {
          job: { queue: queueName, name: job.name },
          requestId: job.data?.[REQUEST_ID_KEY],
        });
    });
    workers.push(worker);
  });
  logger.info("Queue workers started");
};

const closeQueues = async () => {
  timers.forEach(clearTimeout);
  timers.clear();
  intervals.forEach(clearInterval);
  intervals.clear();
  await Promise.all(workers.map((worker) => worker.close()));
  await Promise.all(Object.values(queues).map((queue) => queue.close()));
  workers.length = 0;
};

module.exports = {
  registerHandler,
  addJob,
  scheduleDaily,
  scheduleEvery,
  startWorkers,
  closeQueues,
  runHandler,
};
