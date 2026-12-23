import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

export const ISSUE_TITLE = "Feed health";
const DAY = 86400000;
const failed = (result) => !["OK", "SKIPPED"].includes(result.verdict);
const clean = (value) => String(value ?? "").replace(/\s+/g, " ").replace(/\|/g, "\\|").slice(0, 500);

export function emptyHealthState() {
  return { version: 1, feeds: {}, media: {}, issueNumber: null, issueOpen: false, lastGenerated: null };
}

export function updateHealthState(previous, feedReport, mediaReports, date) {
  const state = { ...emptyHealthState(), ...previous, feeds: {}, media: { ...(previous.media ?? {}) } };
  const today = date.slice(0, 10);
  const yesterday = new Date(Date.parse(`${today}T00:00:00Z`) - DAY).toISOString().slice(0, 10);
  const currentFailures = feedReport.results.filter(failed);
  for (const result of currentFailures) {
    const key = `${result.kind}:${result.id}`;
    const prior = previous.feeds?.[key];
    const consecutive = prior && (prior.lastFailedDate === yesterday || prior.lastFailedDate === today);
    state.feeds[key] = {
      id: result.id,
      kind: result.kind,
      verdict: result.verdict,
      message: clean(result.message),
      firstFailedDate: consecutive ? prior.firstFailedDate : today,
      lastFailedDate: today,
      days: consecutive ? prior.lastFailedDate === today ? prior.days : prior.days + 1 : 1,
    };
  }
  if (mediaReports) {
    state.media = {};
    for (const { kind, report } of mediaReports) {
      for (const result of report.results.filter((entry) => !entry.ok)) {
        state.media[`${kind}:${result.id}`] = { id: result.id, kind, title: clean(result.title), verdict: clean(result.verdict), lastFailedDate: today };
      }
    }
  }
  const activeFeeds = Object.values(state.feeds).filter((entry) => entry.days >= 2);
  const mediaFailures = Object.values(state.media);
  const shouldOpen = activeFeeds.length > 0 || mediaFailures.length > 0 || Boolean(previous.issueOpen && currentFailures.length);
  const shouldClose = !currentFailures.length && !mediaFailures.length;
  state.issueOpen = shouldOpen;
  state.issueNumber = previous.issueNumber ?? null;
  state.lastGenerated = feedReport.generated;
  return { state, currentFailures, activeFeeds, mediaFailures, shouldOpen, shouldClose };
}

export function buildIssueBody(state) {
  const lines = [
    "Automated feed health report. Feed failures appear after two consecutive UTC days; dead weekly streams and drives appear immediately.",
    "",
    `Last feed check: ${clean(state.lastGenerated)}`,
    "",
  ];
  const feeds = Object.values(state.feeds);
  if (feeds.length) {
    lines.push("## Feeds", "", "| Source | Verdict | Consecutive days | First failed | Detail |", "| --- | --- | ---: | --- | --- |");
    for (const feed of feeds.sort((a, b) => b.days - a.days || a.id.localeCompare(b.id))) {
      lines.push(`| ${clean(feed.kind)}/${clean(feed.id)} | ${clean(feed.verdict)} | ${feed.days} | ${feed.firstFailedDate} | ${clean(feed.message)} |`);
    }
    lines.push("");
  }
  const media = Object.values(state.media);
  if (media.length) {
    lines.push("## Dead or unavailable videos", "", "| Kind | Video | Verdict | Last checked |", "| --- | --- | --- | --- |");
    for (const item of media.sort((a, b) => a.id.localeCompare(b.id))) {
      lines.push(`| ${clean(item.kind)} | ${clean(item.title)} (` + clean(item.id) + `) | ${clean(item.verdict)} | ${item.lastFailedDate} |`);
    }
    lines.push("");
  }
  lines.push("This issue closes automatically when the feeds and the latest weekly video checks recover. Key-only checks marked SKIPPED are not failures.");
  return lines.join("\n");
}

export function chooseIssue(issues) {
  const matching = issues.filter((issue) => issue.title === ISSUE_TITLE).sort((a, b) => Number(b.state === "OPEN") - Number(a.state === "OPEN") || a.number - b.number);
  return { primary: matching[0], duplicates: matching.slice(1).filter((issue) => issue.state === "OPEN") };
}

const argument = (name) => {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : null;
};
const readJson = (path) => JSON.parse(readFileSync(path, "utf8"));

async function main() {
  const statePath = argument("--state");
  const feedsPath = argument("--feeds");
  if (!statePath || !feedsPath) throw new Error("--state and --feeds are required");
  const previous = existsSync(statePath) ? readJson(statePath) : emptyHealthState();
  const streamsPath = argument("--streams");
  const drivesPath = argument("--drives");
  const mediaReports = streamsPath && drivesPath ? [
    { kind: "stream", report: readJson(streamsPath) },
    { kind: "drive", report: readJson(drivesPath) },
  ] : null;
  const feedReport = readJson(feedsPath);
  const repo = argument("--repo") ?? process.env.GH_REPO;
  const repoArgs = repo ? ["--repo", repo] : [];
  const gh = (args) => execFileSync("gh", [...args, ...repoArgs], { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });
  const listed = JSON.parse(gh(["issue", "list", "--state", "all", "--limit", "100", "--search", `${ISSUE_TITLE} in:title`, "--json", "number,title,state,url"]));
  let { primary, duplicates } = chooseIssue(listed);
  const effectivePrevious = { ...previous, issueOpen: Boolean(previous.issueOpen || primary?.state === "OPEN"), issueNumber: previous.issueNumber ?? primary?.number ?? null };
  const transition = updateHealthState(effectivePrevious, feedReport, mediaReports, new Date().toISOString());
  for (const duplicate of duplicates) gh(["issue", "close", String(duplicate.number), "--comment", "Closing duplicate; this repository keeps one automated Feed health issue."]);
  const directory = mkdtempSync(join(tmpdir(), "rhe-feed-health-"));
  const bodyPath = join(directory, "body.md");
  try {
    if (transition.shouldOpen) {
      writeFileSync(bodyPath, buildIssueBody(transition.state));
      if (primary?.state === "OPEN") {
        gh(["issue", "edit", String(primary.number), "--body-file", bodyPath]);
      } else if (primary) {
        gh(["issue", "reopen", String(primary.number)]);
        gh(["issue", "edit", String(primary.number), "--body-file", bodyPath]);
      } else {
        const answer = gh(["issue", "create", "--title", ISSUE_TITLE, "--body-file", bodyPath]);
        primary = { number: Number(answer.trim().match(/\/issues\/(\d+)/)?.[1]), state: "OPEN" };
      }
      transition.state.issueNumber = primary.number;
      transition.state.issueOpen = true;
    } else if (transition.shouldClose && primary?.state === "OPEN") {
      gh(["issue", "close", String(primary.number), "--comment", "All monitored feeds and the latest weekly video checks have recovered."]);
      transition.state.issueOpen = false;
    } else {
      transition.state.issueOpen = false;
    }
    writeFileSync(statePath, `${JSON.stringify(transition.state, null, 2)}\n`);
    console.log(transition.shouldOpen ? `Feed health issue #${primary.number} is open and up to date` : "No feed health issue needs to be open");
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
