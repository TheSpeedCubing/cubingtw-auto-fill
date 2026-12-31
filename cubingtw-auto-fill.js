import { chromium } from "playwright";
import fs from "fs";
import readline from "readline/promises";
import { fileURLToPath } from "url";
import { parseArgs } from "util";
import { autoregister } from "./autoregister.js";

const USAGE = `Usage: node cubingtw-auto-fill.js [options]

Options:
  -c, --config <file>     config file (default: config.json)
  -e, --event <id>        override "event" in the config
  -a, --autosubmit <sec>  override "autosubmit_delay" in the config (-1: don't click Send)
      --headless          run without a browser window
                          (default on Linux when there is no display)
      --dry-run           stop at the preview, never click Send
      --autoregister      register for every listed competition and every new one, headless
                          (needs an autosubmit delay of 0 or more, or --dry-run)
  -h, --help              show this help

Exit codes: 0 done, 1 error, 2 registration is full or has closed, 3 not sent,
            4 failed after Send was clicked (check the registration yourself),
            5 already registered`;

const EXIT_ERROR = 1;
const EXIT_UNAVAILABLE = 2;
const EXIT_NOT_SENT = 3;
const EXIT_SENT_UNKNOWN = 4;
const EXIT_ALREADY_REGISTERED = 5;

let args;
try {
    ({ values: args } = parseArgs({
        options: {
            config: { type: "string", short: "c", default: "config.json" },
            event: { type: "string", short: "e" },
            autosubmit: { type: "string", short: "a" },
            headless: { type: "boolean" },
            "dry-run": { type: "boolean" },
            autoregister: { type: "boolean" },
            help: { type: "boolean", short: "h" },
        },
    }));
} catch (err) {
    console.error(`${err.message}\n\n${USAGE}`);
    process.exit(EXIT_ERROR);
}
if (args.help) {
    console.log(USAGE);
    process.exit(0);
}

const config = JSON.parse(fs.readFileSync(args.config, "utf-8"));
if (args.event) {
    config.event = args.event;
}
if (args.autoregister && args.event) {
    console.error("--autoregister finds the events itself, it cannot be used with --event");
    process.exit(EXIT_ERROR);
}
if (!config.event && !args.autoregister) {
    console.error(`"event" is missing, set it in ${args.config} or pass --event`);
    process.exit(EXIT_ERROR);
}

const competitor = config.competitor;

const EVENT_IDS = [
    "33", "22", "44", "55", "66", "77",
    "3bld", "3fmc", "3oh",
    "clock", "mega", "pyra", "skewb", "sq1",
    "4bld", "5bld", "mbld",
    "fto",
];

// checked up front: a typo should not surface only after registration opens
for (const [id, wanted] of Object.entries(config.events ?? {})) {
    if (!EVENT_IDS.includes(id)) {
        console.error(`unknown event "${id}" in "events", expected one of: ${EVENT_IDS.join(", ")}`);
        process.exit(EXIT_ERROR);
    }
    if (typeof wanted !== "boolean") {
        console.error(`"events.${id}" must be true or false`);
        process.exit(EXIT_ERROR);
    }
}
const WANTED_EVENTS = EVENT_IDS.filter(id => config.events?.[id]);

// seconds to wait after the preview shows up before clicking "報名送出 Send！", -1 to disable
const AUTOSUBMIT_DELAY = Number(args.autosubmit ?? config.autosubmit_delay ?? -1);
if (Number.isNaN(AUTOSUBMIT_DELAY)) {
    console.error("autosubmit_delay must be a number of seconds, or -1 to disable");
    process.exit(EXIT_ERROR);
}

const DRY_RUN = Boolean(args["dry-run"]);
const HAS_DISPLAY = process.platform !== "linux" || Boolean(process.env.DISPLAY || process.env.WAYLAND_DISPLAY);
const HEADLESS = args.headless || !HAS_DISPLAY;

// how often --autoregister looks for new competitions, in seconds
const AUTOREGISTER_INTERVAL = Number(config.autoregister_interval ?? 60);
if (args.autoregister) {
    if (!(AUTOREGISTER_INTERVAL >= 10)) {
        console.error("autoregister_interval must be a number of seconds, at least 10");
        process.exit(EXIT_ERROR);
    }
    if (AUTOSUBMIT_DELAY < 0 && !DRY_RUN) {
        console.error("--autoregister runs unattended: set autosubmit_delay to 0 or more (or pass --autosubmit <sec> or --dry-run)");
        process.exit(EXIT_ERROR);
    }
}

// --autoregister starts this script with an ipc channel
const STARTED_BY_AUTOREGISTER = Boolean(process.channel);

// without a window nobody can click Send, so ask in the terminal instead
const CONFIRM_IN_TERMINAL = HEADLESS && AUTOSUBMIT_DELAY < 0 && !DRY_RUN;
if (CONFIRM_IN_TERMINAL && !process.stdin.isTTY) {
    console.error("running headless without a terminal: pass --autosubmit <sec> (or --dry-run), nobody can click Send");
    process.exit(EXIT_ERROR);
}

async function printText(locator, title) {
    const text = (await locator.innerText()).split("\n").map(line => line.trim()).filter(Boolean);
    console.log(`----- ${title} -----\n${text.join("\n")}\n${"-".repeat(title.length + 12)}`);
}

async function fillField(page, type, selector, value) {
    await page.waitForSelector(selector);
    if (type === "fill") {
        await page.fill(selector, value);
    } else if (type === "check") {
        await page.check(selector);
    } else if (type === "select") {
        await page.selectOption(selector, value);
    }
    console.log(`${selector} -> ${type}`);
}

// check every wanted event the competition has, or the first available one if there is none
async function checkEvents(page) {
    await page.waitForSelector('[id^="form_event_"]', {state: "attached"});

    let checked = 0;
    for (const id of WANTED_EVENTS) {
        const selector = `#form_event_${id}`;
        if (await page.locator(selector).count() === 0) {
            console.log(`${selector} -> not in this competition, skipped`);
            continue;
        }
        await page.check(selector);
        console.log(`${selector} -> check`);
        checked++;
    }
    if (checked > 0) {
        return;
    }
    if (WANTED_EVENTS.length > 0) {
        console.log("none of the wanted events are available, using the first available one.");
    }

    for (const id of EVENT_IDS) {
        const selector = `#form_event_${id}`;
        if (await page.locator(selector).count() > 0) {
            await page.check(selector);
            console.log(`${selector} -> check`);
            return;
        }
    }
    throw new Error("no known event found in the form");
}

const REFRESH_LEAD_MS = 10 * 1000;

// the page may still show the previous "額滿" around the (re)open time, so don't trust it until this long after
const FULL_GRACE_MS = 5 * 1000;

// refresh without delay around the (re)open time, then slow down
const FAST_REFRESH_MS = 60 * 1000;
const SLOW_REFRESH_INTERVAL_MS = 5 * 1000;

function formatTaiwanTime(date) {
    return new Intl.DateTimeFormat('en-TW', {
        timeZone: 'Asia/Taipei',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
    }).format(date);
}

const DATETIME_RE = /(\d{4})\/(\d{1,2})\/(\d{1,2})\D+?(\d{1,2}):(\d{2}):(\d{2})/g;

// "2026/10/19 (一) 20:00:00 ~ 2026/10/30 (五) 23:59:59" -> { start, end }
function parsePeriod(text) {
    const dates = [...text.matchAll(DATETIME_RE)].map(m => {
        const [year, month, day, hour, minute, second] = m.slice(1).map(Number);
        return new Date(Date.UTC(year, month - 1, day, hour - 8, minute, second));
    });
    if (dates.length === 0) {
        return null;
    }
    return { start: dates[0], end: dates[1] ?? null };
}

// "報名人數額滿" / "重新報名人數額滿", shown before a reopen as well, so it only counts once registration has started
async function isFull(page, start) {
    if (start && Date.now() < start.getTime() + FULL_GRACE_MS) {
        return false;
    }
    return await page.locator('button.disabled', {hasText: "人數額滿"}).count() > 0;
}

async function getRegistrationPeriod(page, url) {
    await page.goto(url, {waitUntil: "domcontentloaded"});
    const closed = await page.locator('button.disabled', {hasText: "報名結束"}).count() > 0;

    // when spots are released, a "重新開放報名時間：..." period is shown under the original one
    const reopen = page.locator('p', {hasText: /重新開放報名時間：\s*\d{4}\//}).first();
    if (await reopen.count() > 0) {
        const period = parsePeriod(await reopen.textContent());
        if (period) {
            return { ...period, reopen: true, closed };
        }
    }

    const regular = page.locator('h3:has-text("報名時間") + p').first();
    const period = await regular.count() > 0 ? parsePeriod(await regular.textContent()) : null;
    return { start: null, end: null, ...period, reopen: false, closed };
}

const COMPETITORS_TIMEOUT_MS = 5 * 1000;

// true if the competitor is on the public list, which includes registrations that are not paid yet.
// never throws: when the list can't be read, registering is better than missing the competition
async function isAlreadyRegistered(event) {
    try {
        const res = await fetch(`https://cubing-tw.net/event/${event}/competitors`, {
            signal: AbortSignal.timeout(COMPETITORS_TIMEOUT_MS),
        });
        if (!res.ok) {
            throw new Error(`HTTP ${res.status}`);
        }
        const html = await res.text();

        if (!competitor.new) {
            const listed = [...html.matchAll(/\/persons\/(\w+)/g)].map(m => m[1].toUpperCase());
            return listed.includes(competitor.wcaid.trim().toUpperCase());
        }

        // without a WCA ID there is only the name, which someone else may have too, so just warn.
        // --autoregister tries every competition again after a restart, there it has to count as registered
        const text = html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").toLowerCase();
        const name = [competitor.local_name, competitor.english_name]
            .find(n => n?.trim() && text.includes(n.trim().toLowerCase()));
        if (name && STARTED_BY_AUTOREGISTER) {
            console.log(`"${name}" is already on the competitor list.`);
            return true;
        }
        if (name) {
            console.log(`WARNING: "${name}" is already on the competitor list, this may be a second registration.`);
        }
    } catch (err) {
        console.log(`cannot check the competitor list, going on: ${err.message}`);
    }
    return false;
}

async function sleepUntil(time) {
    while (true) {
        const remaining = time - Date.now();
        if (remaining <= 0) {
            return;
        }
        await new Promise(resolve => setTimeout(resolve, Math.min(remaining, 60 * 1000)));
    }
}

// true: registration available, false: registration is full or has ended
async function waitUntilValid(page, url, { start, end }) {
    const fastUntil = (start ? Math.max(start.getTime(), Date.now()) : Date.now()) + FAST_REFRESH_MS;
    let i = 1;
    while (true) {
        const taiwanTime = formatTaiwanTime(new Date());

        console.log(`[${taiwanTime}] attempting... (${i})`);
        await page.goto(url, {waitUntil: "domcontentloaded"});
        const canSelect = page.url().endsWith("/registration/select");
        console.log("result: " + (canSelect ? "registration available." : "redirected to /registration"));
      
        if (canSelect) {  
            return true;
        }
        if (await isFull(page, start)) {
            console.log("registration is full.");
            return false;
        }
        if (end && end.getTime() <= Date.now()) {
            console.log(`registration has closed. (ended at ${formatTaiwanTime(end)})`);
            return false;
        }
        if (Date.now() >= fastUntil) {
            await page.waitForTimeout(SLOW_REFRESH_INTERVAL_MS);
        }
        i++;
    }
}

async function register() {
    console.log(`event: ${config.event}, ${HEADLESS ? "headless" : "with browser window"}` +
        (DRY_RUN ? ", dry run" : AUTOSUBMIT_DELAY >= 0 ? `, auto submit after ${AUTOSUBMIT_DELAY}s` : ""));

    const browser = await chromium.launch({ headless: HEADLESS });
    const context = await browser.newContext({ 
        viewport: HEADLESS ? undefined : null,
        serviceWorkers: 'block'
    });
    const page = await context.newPage();

    let exitCode = 0;
    // with a window, leave the browser open so the page can be checked or finished by hand
    let keepOpen = false;
    let sendClicked = false;

    try {
        const url = `https://cubing-tw.net/event/${config.event}/registration/select`;

        const [period, alreadyRegistered] = await Promise.all([
            getRegistrationPeriod(page, `https://cubing-tw.net/event/${config.event}/registration`),
            isAlreadyRegistered(config.event),
        ]);
        if (alreadyRegistered) {
            console.log("already registered.");
            exitCode = EXIT_ALREADY_REGISTERED;
            return;
        }
        if (period.closed || (period.end && period.end.getTime() <= Date.now())) {
            console.log("registration has closed." + (period.end ? ` (ended at ${formatTaiwanTime(period.end)})` : ""));
            exitCode = EXIT_UNAVAILABLE;
            return;
        }

        const start = period.start;
        if (await isFull(page, start)) {
            console.log("registration is full.");
            exitCode = EXIT_UNAVAILABLE;
            return;
        }
        if (start) {
            const refreshAt = start.getTime() - REFRESH_LEAD_MS;
            console.log(`${period.reopen ? "registration reopens" : "registration starts"} at ${formatTaiwanTime(start)}`);
            if (refreshAt > Date.now()) {
                console.log(`waiting until ${formatTaiwanTime(new Date(refreshAt))} to start refreshing...`);
                await sleepUntil(refreshAt);
            }
        } else {
            console.log("cannot parse registration time, start refreshing now.");
        }

        if (!await waitUntilValid(page, url, period)) {
            exitCode = EXIT_UNAVAILABLE;
            return;
        }

        if (!competitor.new) {
            await fillField(page, "fill", 'input[id^="WCAID_input_"]', competitor.wcaid);
            await page.waitForSelector('input[id^="WCAID_input_"].is-valid');
            await page.click('#WCAID_Button');
            console.log("Go");

            var fields = [
                { type: "select", selector: "#form_birthday_year", value: competitor.year },
                { type: "select", selector: "#form_birthday_month", value: competitor.month },
                { type: "select", selector: "#form_birthday_day", value: competitor.day },
                { type: "fill", selector: "#form_email", value: competitor.email },
            ];
        } else {
            await page.click('button.btn.btn-outline-primary.btn-lg');
            console.log("首次報名");

            await fillField(page, "fill", "#form_english_name", competitor.english_name);
            await fillField(page, "fill", "#form_local_name", competitor.local_name);

            var fields = [
                { type: "fill", selector: "#form_country", value: competitor.country },
                { type: "check", selector: "#form_gender_" + (competitor.gender === "male" ? "m" : "f") },
                { type: "select", selector: "#form_birthday_year", value: competitor.year },
                { type: "select", selector: "#form_birthday_month", value: competitor.month },
                { type: "select", selector: "#form_birthday_day", value: competitor.day },
                { type: "fill", selector: "#form_email", value: competitor.email },
            ];
        }

        // one at a time: filling in parallel sends typed text to whichever field has focus, and clicks can cancel each other
        for (const f of fields) {
            await fillField(page, f.type, f.selector, f.value);
        }
        await checkEvents(page);

        await page.click('#BTN_Preview');
        console.log("Preview");

        keepOpen = !HEADLESS;

        // the preview (with the token Send needs) is loaded by ajax after the modal opens
        await page.waitForSelector('#Preview_main #modal_form_token', {state: "attached"});
        await page.waitForSelector('#BTN_Send', {state: "visible"});
        await printText(page.locator('#Preview_main'), "preview");

        if (DRY_RUN) {
            console.log("dry run: Send was not clicked.");
            exitCode = EXIT_NOT_SENT;
            return;
        }
        if (AUTOSUBMIT_DELAY >= 0) {
            console.log(`auto submit in ${AUTOSUBMIT_DELAY} second(s)...`);
            await page.waitForTimeout(AUTOSUBMIT_DELAY * 1000);
        } else if (CONFIRM_IN_TERMINAL) {
            const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
            const answer = await rl.question("send this registration? type y to send: ");
            rl.close();
            if (answer.trim().toLowerCase() !== "y") {
                console.log("not sent.");
                exitCode = EXIT_NOT_SENT;
                return;
            }
        } else {
            console.log("check the preview and click Send in the browser window.");
            return;
        }

        const before = page.url();
        sendClicked = true;
        await page.click('#BTN_Send');
        console.log("Send");

        // wait for the result: either a new page or the preview modal going away
        await Promise.race([
            page.waitForURL(u => u.toString() !== before, {timeout: 20 * 1000}),
            page.locator('#BTN_Send').waitFor({state: "hidden", timeout: 20 * 1000}),
        ]).catch(() => console.log("no response to Send within 20 seconds."));
        await page.waitForLoadState("load").catch(() => {});
        console.log(`result page: ${page.url()}`);
        await printText(page.locator('body'), "result");
        console.log("DONE!");
    } catch (err) {
        console.error("ERROR：", err);
        exitCode = sendClicked ? EXIT_SENT_UNKNOWN : EXIT_ERROR;
        keepOpen = !HEADLESS;
    } finally {
        if (!keepOpen) {
            await browser.close();
        }
        process.exitCode = exitCode;
    }
}

if (args.autoregister) {
    await autoregister({
        script: fileURLToPath(import.meta.url),
        configFile: args.config,
        autosubmitDelay: AUTOSUBMIT_DELAY,
        dryRun: DRY_RUN,
        intervalMs: AUTOREGISTER_INTERVAL * 1000,
        log: message => console.log(`[${formatTaiwanTime(new Date())}] ${message}`),
    });
} else {
    // don't outlive --autoregister, or a restart would register twice
    if (STARTED_BY_AUTOREGISTER) {
        process.on("disconnect", () => process.exit(EXIT_ERROR));
        process.channel.unref();
    }
    await register();
}
