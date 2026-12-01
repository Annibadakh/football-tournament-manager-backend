// Socket.IO events and rooms
const SOCKET_EVENT = Object.freeze({
  NOTIFICATION: "notification",
  MATCH_UPDATE: "match:update",
  // client → server
  MATCH_WATCH: "match:watch",
  MATCH_UNWATCH: "match:unwatch",
});

const userRoom = (userUuid) => `user:${userUuid}`;
const matchRoom = (matchUuid) => `match:${matchUuid}`;

// A tab rarely shows more than a couple of matches; this caps abuse
const MAX_WATCHED_MATCHES = 10;

module.exports = { SOCKET_EVENT, userRoom, matchRoom, MAX_WATCHED_MATCHES };
