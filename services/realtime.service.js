const { Server } = require("socket.io");
const { createAdapter } = require("@socket.io/redis-adapter");
const config = require("../config/env");
const logger = require("../config/logger");
const { createRedisConnection } = require("../config/redis");
const tokenService = require("./token.service");
const userRepository = require("../repositories/user.repository");
const { ACCOUNT_STATUS } = require("../constants/user.constants");
const { userRoom } = require("../constants/notification.constants");

// Socket.IO for instant pushes (notifications now, live scores in Phase 8B).
// Each signed-in user joins a private room "user:<uuid>". With Redis, the adapter
// forwards emits between servers and from a separate worker process.

let io = null;
const redisClients = [];

const withRedisAdapter = (server) => {
  if (!config.redis.isConfigured) return server;
  const pub = createRedisConnection("socket-pub");
  const sub = createRedisConnection("socket-sub");
  redisClients.push(pub, sub);
  server.adapter(createAdapter(pub, sub));
  return server;
};

// Same check as the HTTP `authenticate` middleware: valid access token, existing, not blocked
const authenticateSocket = async (socket, next) => {
  try {
    const payload = tokenService.verifyAccessToken(socket.handshake.auth?.token);
    const user = await userRepository.findUserByUuid(payload.sub);
    if (!user || user.accountStatus === ACCOUNT_STATUS.BLOCKED) throw new Error("not allowed");
    socket.data.userUuid = user.uuid;
    return next();
  } catch {
    return next(new Error("unauthorized"));
  }
};

const initRealtime = (httpServer) => {
  io = withRedisAdapter(
    new Server(httpServer, {
      cors: { origin: config.corsOrigins, credentials: true },
      serveClient: false,
    }),
  );
  io.use(authenticateSocket);
  io.on("connection", (socket) => socket.join(userRoom(socket.data.userUuid)));
  logger.info(`Realtime ready${config.redis.isConfigured ? " (Redis adapter)" : ""}`);
  return io;
};

// A worker process without HTTP still emits through the Redis adapter
const initEmitterOnly = () => {
  if (!config.redis.isConfigured || io) return;
  io = withRedisAdapter(new Server());
};

const emitToUser = (userUuid, event, payload) => {
  io?.to(userRoom(userUuid)).emit(event, payload);
};

const closeRealtime = async () => {
  if (io) await new Promise((resolve) => io.close(() => resolve()));
  io = null;
  await Promise.all(redisClients.map((client) => client.quit().catch(() => {})));
  redisClients.length = 0;
};

module.exports = { initRealtime, initEmitterOnly, emitToUser, closeRealtime };
