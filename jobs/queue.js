const { Queue, Worker } = require("bullmq");
const config = require("../config/env");
const logger = require("../config/logger");
const { createRedisConnection } = require("../config/redis");
const { QUEUE, QUEUE_DEFAULTS } = require("../constants/job.constants");

// One small job layer for the whole app:
//   addJob(queue, name, data, options) → runs handlers[queue][name](data) in a worker.
// With Redis: BullMQ queues with retries and delays (jobs survive restarts).
// Without Redis (local dev, unit tests): the handler runs in this process right after the
// current request, and delayed jobs use a timer, so nothing needs Redis to work locally.

const handlers = {};
const queues = {};
const workers = [];
const timers = new Set();
// Longest delay a Node timer supports (~24.8 days)
const MAX_TIMER_MS = 2 ** 31 - 1;

const registerHandler = (queueName, jobName, handler) => {
  handlers[queueName] ??= {};
  handlers[queueName][jobName] = handler;
};

const runHandler = async (queueName, jobName, data) => {
  const handler = handlers[queueName]?.[jobName];
  if (!handler) throw new Error(`No handler for job ${queueName}/${jobName}`);
  return handler(data);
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
    }
  }, delay);
  timer.unref?.();
  timers.add(timer);
};

// Never throws: a queue problem must not fail the user's request
const addJob = async (queueName, jobName, data, options = {}) => {
  try {
    if (!config.redis.isConfigured) return runInProcess(queueName, jobName, data, options.delay);
    await getQueue(queueName).add(jobName, data, options);
  } catch (err) {
    logger.error({ err, queueName, jobName }, "Could not queue job");
  }
};

const startWorkers = () => {
  if (!config.redis.isConfigured || workers.length) return;
  Object.values(QUEUE).forEach((queueName) => {
    const worker = new Worker(queueName, (job) => runHandler(queueName, job.name, job.data), {
      connection: createRedisConnection(`worker-${queueName}`),
      concurrency: queueName === QUEUE.EMAIL ? 5 : 10,
    });
    worker.on("failed", (job, err) =>
      logger.warn(
        { err, queueName, jobName: job?.name, attempt: job?.attemptsMade },
        "Job attempt failed",
      ),
    );
    workers.push(worker);
  });
  logger.info("Queue workers started");
};

const closeQueues = async () => {
  timers.forEach(clearTimeout);
  timers.clear();
  await Promise.all(workers.map((worker) => worker.close()));
  await Promise.all(Object.values(queues).map((queue) => queue.close()));
  workers.length = 0;
};

module.exports = { registerHandler, addJob, startWorkers, closeQueues, runHandler };
