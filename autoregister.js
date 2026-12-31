import { spawn } from "child_process";
import readline from "readline";

const LIST_URL = "https://cubing-tw.net/event/";
const FETCH_TIMEOUT_MS = 20 * 1000;

const EXIT_DONE = 0;
const EXIT_UNAVAILABLE = 2;
const EXIT_NOT_SENT = 3;
const EXIT_SENT_UNKNOWN = 4;
const EXIT_ALREADY_REGISTERED = 5;

// a failed registration script is started again after this long, doubled on every quick failure
const RETRY_MIN_MS = 5 * 1000;
const RETRY_MAX_MS = 5 * 60 * 1000;
// a script that ran at least this long did not fail right away, so start over from RETRY_MIN_MS
const RETRY_RESET_MS = 10 * 60 * 1000;

async function fetchText(url) {
    const res = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
    if (!res.ok) {
        throw new Error(`${url} returned HTTP ${res.status}`);
    }
    return await res.text();
}

// ids of the competitions in the "近期的比賽 (Present)" tab, links to other sites are left out
async function fetchCompetitions() {
    const html = await fetchText(LIST_URL);
    const from = html.indexOf('id="Present"');
    const to = html.indexOf('id="Past"');
    if (from < 0 || to < from) {
        throw new Error("cannot find the list of competitions in the page");
    }
    const ids = [...html.slice(from, to).matchAll(/<a\s[^>]*?href=['"]([\w-]+)\/?['"]/g)].map(m => m[1]);
    return [...new Set(ids)];
}

// a new competition may be listed before its registration time is announced
async function isAnnounced(event) {
    const html = await fetchText(`${LIST_URL}${event}/registration`);
    return /報名時間[\s\S]{0,500}?\d{4}\/\d{1,2}\/\d{1,2}\D+?\d{1,2}:\d{2}:\d{2}/.test(html)
        || html.includes("registration/select");
}

/**
 * Watch the list of competitions and run the registration script once for each. Never returns.
 *
 * Nothing is saved: after a restart every listed competition is tried again, and the script itself
 * stops if the competitor is already registered, or registration is full or has closed.
 */
export async function autoregister({ script, configFile, autosubmitDelay, dryRun, intervalMs, log }) {
    const started = new Set();
    for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
        process.on(signal, () => {
            log(`${signal}: stopping, unfinished registrations are stopped too.`);
            process.exit(130);
        });
    }

    function register(event, retryMs = RETRY_MIN_MS) {
        started.add(event);
        const startedAt = Date.now();
        let sent = false;
        // the ipc channel is only there for the script to notice when this process is gone, and stop too
        const child = spawn(process.execPath, [
            script, "--config", configFile, "--event", event, "--headless",
            `--autosubmit=${autosubmitDelay}`, ...(dryRun ? ["--dry-run"] : []),
        ], { stdio: ["ignore", "pipe", "pipe", "ipc"] });
        for (const stream of [child.stdout, child.stderr]) {
            readline.createInterface({ input: stream }).on("line", line => {
                sent ||= line === "Send";
                console.log(`[${event}] ${line}`);
            });
        }

        child.on("error", err => log(`${event}: ${err.message}`));
        child.on("close", code => {
            const result = {
                [EXIT_DONE]: "Send was clicked, check the result above",
                [EXIT_UNAVAILABLE]: "registration is full or has closed",
                [EXIT_NOT_SENT]: "not sent (dry run)",
                [EXIT_SENT_UNKNOWN]: "Send was clicked but the result is unknown, CHECK IT YOURSELF",
                [EXIT_ALREADY_REGISTERED]: "already registered",
            }[sent && code !== EXIT_DONE ? EXIT_SENT_UNKNOWN : code];
            if (result) {
                log(`${event}: ${result}`);
                return;
            }
            const delay = Date.now() - startedAt >= RETRY_RESET_MS ? RETRY_MIN_MS : retryMs;
            log(`${event}: failed before Send (exit code ${code}), trying again in ${delay / 1000}s`);
            setTimeout(() => register(event, Math.min(delay * 2, RETRY_MAX_MS)), delay);
        });
    }

    log(`autoregister: checking ${LIST_URL} every ${intervalMs / 1000}s` + (dryRun ? ", dry run" : ""));

    const seen = new Set();
    while (true) {
        try {
            for (const event of await fetchCompetitions()) {
                if (!seen.has(event)) {
                    seen.add(event);
                    log(`${event}: found`);
                }
            }
        } catch (err) {
            log(`cannot check for new competitions: ${err.message}`);
        }

        for (const event of [...seen].filter(id => !started.has(id))) {
            try {
                if (await isAnnounced(event)) {
                    log(`${event}: starting the registration script`);
                    register(event);
                }
            } catch (err) {
                log(`${event}: cannot check the registration time: ${err.message}`);
            }
        }
        await new Promise(resolve => setTimeout(resolve, intervalMs));
    }
}
