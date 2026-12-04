const { AsyncLocalStorage } = require("async_hooks");

// Per-request values (request id, IP) that deeper layers and queued jobs can read without passing req
const storage = new AsyncLocalStorage();

const runWithRequestStore = (values, callback) => storage.run(values, callback);

const getRequestStore = () => storage.getStore() ?? {};

module.exports = { runWithRequestStore, getRequestStore };
