const { Server } = require("socket.io");
const { createAdapter } = require("@socket.io/redis-adapter");
const config = require("../config/env");
const logger = require("../config/logger");
const { createRedisConnection } = require("../config/redis");
const tokenService = require("./token.service");
const userRepository = require("../repositories/user.repository");
const { ACCOUNT_STATUS } = require("../constants/user.constants");
const {
  MAX_WATCHED_MATCHES,
  SOCKET_EVENT,
  matchRoom,
  userRoom,
} = require("../constants/realtime.constants");

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Socket.IO for instant pushes: notifications (private room "user:<uuid>" per signed-in user)
// and live scores (public room "match:<uuid>", read-only, visitors welcome). With Redis, the adapter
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

// Visitors connect without a token (live match rooms only). A token that is sent must be valid,
// like the HTTP `authenticate` middleware, so the app refreshes it instead of silently degrading.
const authenticateSocket = async (socket, next) => {
  const token = socket.handshake.auth?.token;
  if (!token) return next();
  try {
    const payload = tokenService.verifyAccessToken(token);
    const user = await userRepository.findUserByUuid(payload.sub);
    if (!user || [ACCOUNT_STATUS.BLOCKED, ACCOUNT_STATUS.DELETED].includes(user.accountStatus))
      throw new Error("not allowed");
    socket.data.user = user;
    return next();
  } catch {
    return next(new Error("unauthorized"));
  }
};

const reply = (ack, body) => typeof ack === "function" && ack(body);

// Join a match room after the same visibility check as GET /matches/:id/live; the ack
// carries the current state so the page is up to date the moment it subscribes
const watchMatch = async (socket, matchUuid, ack) => {
  if (typeof matchUuid !== "string" || !UUID_PATTERN.test(matchUuid))
    return reply(ack, { ok: false, message: "Invalid match" });
  const rooms = [...socket.rooms].filter((room) => room.startsWith("match:"));
  if (rooms.length >= MAX_WATCHED_MATCHES && !socket.rooms.has(matchRoom(matchUuid)))
    return reply(ack, { ok: false, message: "Watching too many matches" });
  try {
    // Loaded here to avoid a require cycle (liveState pushes through this module)
    const { getCachedLive } = require("./liveState.service");
    const state = await getCachedLive(socket.data.user ?? null, matchUuid);
    socket.join(matchRoom(matchUuid));
    return reply(ack, { ok: true, state });
  } catch (err) {
    return reply(ack, { ok: false, message: err.message ?? "Match not found" });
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
  io.on("connection", (socket) => {
    if (socket.data.user) socket.join(userRoom(socket.data.user.uuid));
    socket.on(SOCKET_EVENT.MATCH_WATCH, (matchUuid, ack) => watchMatch(socket, matchUuid, ack));
    socket.on(SOCKET_EVENT.MATCH_UNWATCH, (matchUuid) => {
      if (typeof matchUuid === "string") socket.leave(matchRoom(matchUuid));
    });
  });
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

const emitToRoom = (room, event, payload) => {
  io?.to(room).emit(event, payload);
};

const closeRealtime = async () => {
  if (io) await new Promise((resolve) => io.close(() => resolve()));
  io = null;
  await Promise.all(redisClients.map((client) => client.quit().catch(() => {})));
  redisClients.length = 0;
};

module.exports = { initRealtime, initEmitterOnly, emitToUser, emitToRoom, closeRealtime };
