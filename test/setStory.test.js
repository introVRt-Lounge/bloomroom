const { describe, it } = require("node:test");
const assert = require("node:assert/strict");

const { setStory, linerNotes } = require("../dist/audio/setStory");

const track = (name, playedBpm, loudnessLufs, startMs = 0) => ({
    name,
    artist: "A",
    playedBpm,
    loudnessLufs,
    startMs,
    camelot: "8A",
});

describe("set story", () => {
    it("says what the tempo, keys and loudness do", () => {
        const story = setStory({
            tracks: [track("One", 120, -12), track("Two", 123, -7), track("Three", 126, -10)],
            joins: [{ keyRelation: "adjacent" }, { keyRelation: "clash" }],
        });
        assert.deepEqual(story, [
            "Tempo climbs from 120 to 126 BPM; the biggest step between neighbouring tracks is 2.5%.",
            "1 of 2 joins stay in the same or a neighbouring key; 1 clashes.",
            "The loudest master is A - Two, track 2 of 3.",
        ]);
    });

    it("guesses nothing for tracks it has no figures for", () => {
        const story = setStory({
            tracks: [track("One", 124, -8), track("Two", null, null), track("Three", 118, -9)],
            joins: [{ keyRelation: null }, { keyRelation: null }],
        });
        assert.deepEqual(story, ["Tempo eases from 124 down to 118 BPM; 1 track has no tempo yet."]);
    });

    it("writes a timestamped tracklist", () => {
        const notes = linerNotes({
            tracks: [track("One", 120, null, 0), track("Two", null, null, 195_000)],
            joins: [{ keyRelation: null }],
        });
        assert.match(notes, /^0:00 A - One \[8A, 120 BPM\]\n3:15 A - Two \[8A\]/);
    });
});

describe("set story at half time", () => {
    it("does not call a half-time neighbour a tempo jump", () => {
        const [tempo] = setStory({
            tracks: [track("One", 130, -9), track("Two", 65, -9), track("Three", 130, -9)],
            joins: [{ keyRelation: null }, { keyRelation: null }],
        });
        assert.equal(tempo, "Tempo holds at 130 BPM.");
    });
});
