// Demo live streams. The links are PLACEHOLDERS: well-formed YouTube IDs that don't exist, so the
// app's player shows "Video unavailable" and thumbnails fall back to YouTube's grey image.
// To make them play, replace a link with one of your own videos (youtube.com/watch?v=…,
// youtube.com/live/… or youtu.be/…) and re-run the seed. Nothing here calls YouTube.
//
// Per stream:
//   video        link (see above)
//   match        match number in the tournament (a match stream), or none (a tournament stream)
//   title        optional; match streams default to the app's "M13 · Home v Away"
//   status       tournament streams only: SCHEDULED | LIVE | ENDED with `day` + `at` (IST) and
//                `minutes` (how long it ran); a match stream follows its match
//                (completed → ended replay, live → live, scheduled → upcoming)
//   embeddable   false: the channel blocks embedding, viewers get "Watch on YouTube"
//   by           who added it: "media" (the media operator) or "organizer"
//   channel      the YouTube channel name the app shows (YouTube gives none when embedding is off)

/* prettier-ignore */
const STREAMS = {
  // Ongoing: a replayed opening, group replays, both semi-finals live, the final coming up
  ongoingStreaming: [
    { video: "https://youtu.be/demoBlr0001", title: "Opening ceremony & group draw", status: "ENDED", day: -4, at: "15:30", minutes: 50, by: "organizer", channel: "Bengaluru 7s Live" },
    { video: "https://www.youtube.com/watch?v=demoBlr0002", match: 1, by: "media", channel: "Bengaluru 7s Live" },
    { video: "https://www.youtube.com/watch?v=demoBlr0003", match: 4, by: "media", channel: "Bengaluru 7s Live" },
    { video: "https://www.youtube.com/live/demoBlr0004", match: 9, by: "media", channel: "Bengaluru 7s Live" },
    { video: "https://www.youtube.com/live/demoBlr0005", match: 13, title: "Semi-final 1 · LIVE from Turf A", by: "media", channel: "Bengaluru 7s Live" },
    { video: "https://www.youtube.com/live/demoBlr0006", match: 14, title: "Semi-final 2 · LIVE from Turf B", embeddable: false, by: "media" },
    { video: "https://www.youtube.com/live/demoBlr0007", match: 15, title: "THE FINAL · Bengaluru 7s Premier", by: "organizer", channel: "Bengaluru 7s Live" },
    { video: "https://youtu.be/demoBlr0008", title: "Prize distribution & closing show", status: "SCHEDULED", day: 2, at: "20:15", by: "organizer", channel: "Bengaluru 7s Live" },
  ],
  // Completed 12 days ago: every knockout match as a replay, plus the ceremonies
  completedRecent: [
    { video: "https://youtu.be/demoDcc0001", title: "Inauguration · Deccan Champions Cup", status: "ENDED", day: -16, at: "15:00", minutes: 40, by: "organizer", channel: "Deccan Football TV" },
    { video: "https://www.youtube.com/watch?v=demoDcc0002", match: 1, by: "media", channel: "Deccan Football TV" },
    { video: "https://www.youtube.com/watch?v=demoDcc0003", match: 2, by: "media", channel: "Deccan Football TV" },
    { video: "https://www.youtube.com/watch?v=demoDcc0004", match: 5, by: "media", channel: "Deccan Football TV" },
    { video: "https://www.youtube.com/watch?v=demoDcc0005", match: 6, embeddable: false, by: "media" },
    { video: "https://www.youtube.com/watch?v=demoDcc0006", match: 7, by: "media", channel: "Deccan Football TV" },
    { video: "https://www.youtube.com/live/demoDcc0007", match: 8, title: "FINAL · Deccan Champions Cup", by: "organizer", channel: "Deccan Football TV" },
    { video: "https://youtu.be/demoDcc0008", title: "Trophy ceremony & awards", status: "ENDED", day: -12, at: "21:15", minutes: 35, by: "organizer", channel: "Deccan Football TV" },
  ],
};

module.exports = { STREAMS };
