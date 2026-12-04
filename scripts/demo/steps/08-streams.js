// YouTube live streams through the app's stream service: tournament streams (ceremonies) and
// match streams that follow their match (replays, live now, upcoming), one with embedding off.
// The YouTube link check is answered from the data file instead of the network.
const youtubeService = require("../../../services/youtube.service");
const streamService = require("../../../services/stream.service");
const { parseYouTubeId } = require("../../../utils/youtube");
const { STREAM_STATUS } = require("../../../constants/stream.constants");
const { MATCH_STATUS } = require("../../../constants/match.constants");
const { STAFF_ROLE, STAFF_STATUS } = require("../../../constants/team.constants");
const { STREAMS } = require("../data/streams");

const run = async (ctx) => {
  const { models, time } = ctx;
  const { Match, Stream, User } = models;
  const counts = { tournament: 0, match: 0, live: 0, scheduled: 0, ended: 0, "embedding off": 0 };

  // Answer the link check from the data file (what YouTube's oEmbed would say)
  const known = new Map();
  Object.values(STREAMS)
    .flat()
    .forEach((s) => known.set(parseYouTubeId(s.video), s));
  youtubeService.lookupVideo = async (videoId) => {
    const spec = known.get(videoId);
    return spec?.embeddable === false
      ? { reachable: true, found: true, isEmbeddable: false }
      : {
          reachable: true,
          found: true,
          isEmbeddable: true,
          title: spec?.title ?? null,
          channelName: spec?.channel ?? null,
          thumbnailUrl: null,
        };
  };

  for (const [key, specs] of Object.entries(STREAMS)) {
    const { tournament, organizer, staff } = ctx.tournaments[key];
    const organizerUser = await User.findByPk(organizer.id);
    const mediaStaff = staff.find(
      (s) => s.row.staffRole === STAFF_ROLE.MEDIA_OPERATOR && s.row.status === STAFF_STATUS.ACTIVE,
    );
    const mediaUser = await User.findByPk(mediaStaff.user.id);

    for (const spec of specs) {
      const actor = spec.by === "media" ? mediaUser : organizerUser;
      const match = spec.match
        ? await Match.findOne({ where: { tournamentId: tournament.id, matchNumber: spec.match } })
        : null;

      // When it was on: a match stream starts 10 min before kick-off and ends 10 min after
      let status;
      let scheduledAt;
      let startedAt = null;
      let endedAt = null;
      if (match) {
        scheduledAt = new Date(match.scheduledAt.getTime() - 10 * time.MINUTE);
        status =
          {
            [MATCH_STATUS.LIVE]: STREAM_STATUS.LIVE,
            [MATCH_STATUS.SCHEDULED]: STREAM_STATUS.SCHEDULED,
          }[match.status] ?? STREAM_STATUS.ENDED;
        if (status !== STREAM_STATUS.SCHEDULED) {
          startedAt = new Date((match.startedAt ?? match.scheduledAt).getTime() - 10 * time.MINUTE);
        }
        if (status === STREAM_STATUS.ENDED) {
          endedAt = new Date((match.endedAt ?? match.scheduledAt).getTime() + 10 * time.MINUTE);
        }
      } else {
        scheduledAt = time.at(spec.day, spec.at);
        status = STREAM_STATUS[spec.status];
        if (status !== STREAM_STATUS.SCHEDULED) startedAt = scheduledAt;
        if (status === STREAM_STATUS.ENDED) {
          endedAt = new Date(scheduledAt.getTime() + spec.minutes * time.MINUTE);
        }
      }

      // Through the app: add the stream, then go live / end it as the operator would
      const { stream } = await streamService.createStream(actor, tournament.uuid, {
        title: spec.title,
        url: spec.video,
        scheduledAt,
        matchId: match?.uuid,
      });
      if (status !== STREAM_STATUS.SCHEDULED) {
        await streamService.updateStream(actor, stream.id, { status: STREAM_STATUS.LIVE });
      }
      if (status === STREAM_STATUS.ENDED) {
        await streamService.updateStream(actor, stream.id, { status: STREAM_STATUS.ENDED });
      }

      // Added the day before it was due (an hour before, for today's), then the real times
      const createdAt = new Date(
        Math.min(scheduledAt.getTime() - time.DAY, time.runStartedAt.getTime() - time.HOUR),
      );
      const row = await Stream.findOne({ where: { uuid: stream.id } });
      await ctx.sequelize.query(
        "UPDATE streams SET created_at = ?, started_at = ?, ended_at = ?, updated_at = ? WHERE id = ?",
        {
          replacements: [createdAt, startedAt, endedAt, endedAt ?? startedAt ?? createdAt, row.id],
        },
      );

      counts[match ? "match" : "tournament"] += 1;
      counts[{ 1: "scheduled", 2: "live", 3: "ended" }[status]] += 1;
      if (spec.embeddable === false) counts["embedding off"] += 1;
    }
  }

  return {
    streams: `${counts.tournament + counts.match} (${counts.tournament} tournament, ${counts.match} match)`,
    status: `live ${counts.live}, scheduled ${counts.scheduled}, ended ${counts.ended}`,
    "embedding off": counts["embedding off"],
  };
};

module.exports = {
  name: "streams",
  description: "tournament and match streams: live, upcoming, replays, embedding off",
  run,
};
