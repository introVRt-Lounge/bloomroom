const { describe, it, beforeEach } = require("node:test");
const assert = require("node:assert/strict");

const jobs = require("../dist/audio/audioJobs");

const jpeg = (n) => Buffer.from(`frame ${n}`);
const paint = (jobId, count) => {
    for (let n = 1; n <= count; n += 1) jobs.setAudioJobPreview(jobId, jpeg(n));
};
const frames = (job) => jobs.audioJobPublicView(job).frames;

describe("render frame strip", () => {
    beforeEach(() => jobs.resetAudioJobsForTests());

    it("stays bounded, evenly spread, and ends on the last frame", () => {
        const job = jobs.createAudioJob({ albumId: "a", ttlMs: 1 });
        paint(job.jobId, 1000);
        jobs.finishAudioJobPreview(job.jobId, true);
        const kept = frames(job);
        assert.ok(kept.length >= 24 && kept.length <= 49, `${kept.length} kept`);
        assert.equal(kept[0], 1);
        assert.equal(kept.at(-1), 1000);
        const gaps = kept.slice(1, -1).map((n, i) => n - kept[i]);
        assert.equal(new Set(gaps).size, 1);
        assert.deepEqual(jobs.getAudioJobFrame(job.jobId, 1000), jpeg(1000));
        assert.equal(jobs.audioJobPublicView(job).previewSeq, undefined);
    });

    it("leaves a long mix at least two frames a track", () => {
        assert.equal(jobs.stripCapacity(3), 48);
        assert.equal(jobs.stripCapacity(30), 120);
        assert.equal(jobs.stripCapacity(500), 160);
    });

    it("drops the frames of a render that failed", () => {
        const job = jobs.createAudioJob({ albumId: "a", ttlMs: 1 });
        paint(job.jobId, 5);
        jobs.finishAudioJobPreview(job.jobId, false);
        assert.deepEqual(frames(job), []);
    });

    it("keeps the last few renders only", () => {
        const made = [1, 2, 3, 4, 5].map(() => jobs.createAudioJob({ albumId: "a", ttlMs: 1 }));
        made.forEach((job) => paint(job.jobId, 1));
        assert.deepEqual(frames(made[0]), []);
        assert.deepEqual(frames(made[4]), [1]);
    });
});
