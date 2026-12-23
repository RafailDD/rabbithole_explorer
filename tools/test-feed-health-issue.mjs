import assert from "node:assert/strict";
import { ISSUE_TITLE, buildIssueBody, chooseIssue, emptyHealthState, updateHealthState } from "./feed-health-issue.mjs";

let failed = 0;
const test = (name, fn) => {
  try {
    fn();
    console.log(`PASS  ${name}`);
  } catch (error) {
    failed++;
    console.log(`FAIL  ${name}: ${error.message}`);
  }
};
const report = (results, generated = "2026-12-23T04:17:00Z") => ({ generated, results });
const failure = (id = "usgs", verdict = "DOWN") => ({ id, kind: "direct", verdict, message: "HTTP 503" });
const media = (ok) => [{ kind: "stream", report: report([{ id: "video1", title: "Test stream", verdict: ok ? "live" : "GONE", ok }]) }, { kind: "drive", report: report([]) }];

await test("first feed failure does not open an issue", () => {
  const transition = updateHealthState(emptyHealthState(), report([failure()]), null, "2026-12-23T04:17:00Z");
  assert.equal(transition.state.feeds["direct:usgs"].days, 1);
  assert.equal(transition.shouldOpen, false);
});

await test("second consecutive daily failure opens one issue", () => {
  const first = updateHealthState(emptyHealthState(), report([failure()]), null, "2026-12-23T04:17:00Z");
  const second = updateHealthState(first.state, report([failure()]), null, "2026-12-24T04:17:00Z");
  assert.equal(second.state.feeds["direct:usgs"].days, 2);
  assert.equal(second.state.feeds["direct:usgs"].firstFailedDate, "2026-12-23");
  assert.equal(second.shouldOpen, true);
});

await test("same-day rerun does not increment the consecutive day count", () => {
  const first = updateHealthState(emptyHealthState(), report([failure()]), null, "2026-12-23T04:17:00Z");
  const second = updateHealthState(first.state, report([failure()]), null, "2026-12-23T05:17:00Z");
  assert.equal(second.state.feeds["direct:usgs"].days, 1);
});

await test("a missed day breaks the consecutive failure count", () => {
  const first = updateHealthState(emptyHealthState(), report([failure()]), null, "2026-12-23T04:17:00Z");
  const second = updateHealthState(first.state, report([failure()]), null, "2026-12-25T04:17:00Z");
  assert.equal(second.state.feeds["direct:usgs"].days, 1);
  assert.equal(second.shouldOpen, false);
});

await test("recovery closes an open issue and clears feed failures", () => {
  const first = updateHealthState({ ...emptyHealthState(), issueOpen: true, issueNumber: 7 }, report([failure()]), null, "2026-12-23T04:17:00Z");
  const recovered = updateHealthState(first.state, report([{ id: "usgs", kind: "direct", verdict: "OK" }]), null, "2026-12-24T04:17:00Z");
  assert.equal(recovered.shouldClose, true);
  assert.equal(recovered.shouldOpen, false);
  assert.deepEqual(recovered.state.feeds, {});
});

await test("key-only SKIPPED checks are not failures", () => {
  const transition = updateHealthState(emptyHealthState(), report([{ id: "openaq", kind: "direct", verdict: "SKIPPED" }]), null, "2026-12-23T04:17:00Z");
  assert.equal(transition.currentFailures.length, 0);
  assert.equal(transition.shouldOpen, false);
});

await test("dead weekly video opens the issue and recovery closes it", () => {
  const dead = updateHealthState(emptyHealthState(), report([]), media(false), "2026-12-21T04:17:00Z");
  assert.equal(dead.shouldOpen, true);
  assert.equal(dead.mediaFailures.length, 1);
  const recovered = updateHealthState({ ...dead.state, issueOpen: true }, report([]), media(true), "2026-12-28T04:17:00Z");
  assert.equal(recovered.shouldClose, true);
  assert.deepEqual(recovered.state.media, {});
});

await test("issue body lists feed age and dead videos without raw URLs", () => {
  const transition = updateHealthState(emptyHealthState(), report([failure()]), media(false), "2026-12-23T04:17:00Z");
  const body = buildIssueBody(transition.state);
  assert.match(body, /direct\/usgs/);
  assert.match(body, /Test stream/);
  assert.doesNotMatch(body, /https?:/);
});

await test("exactly one matching open issue is selected and duplicates are identified", () => {
  const selected = chooseIssue([
    { number: 9, title: ISSUE_TITLE, state: "CLOSED" },
    { number: 8, title: ISSUE_TITLE, state: "OPEN" },
    { number: 7, title: ISSUE_TITLE, state: "OPEN" },
    { number: 6, title: "Another issue", state: "OPEN" },
  ]);
  assert.equal(selected.primary.number, 7);
  assert.deepEqual(selected.duplicates.map((issue) => issue.number), [8]);
});

if (failed) {
  console.error(`${failed} feed health issue test(s) failed`);
  process.exitCode = 1;
} else {
  console.log("All feed health issue tests passed");
}
