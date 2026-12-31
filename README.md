# cubingtw-auto-fill

自動報名 https://cubing-tw.net/ 的比賽

## How to (As a User)

### Requirements

- Node.js 18+
- Windows, macOS or Linux (a desktop is not required on Linux, see [Linux / headless](#linux--headless))

### Steps

1. Clone this repository:
    ```bash
    git clone https://github.com/TheSpeedCubing/cubingtw-auto-fill.git
    cd cubingtw-auto-fill
    ```

2. Install dependencies:
    ```bash
    npm install
    npx playwright install chromium
    ```
    On Linux, install the libraries Chromium needs as well (uses `sudo`):
    ```bash
    npx playwright install --with-deps chromium
    ```
3. Configuration File:
    ```bash
    cp config.json.example config.json
    ```
   
    `event`: 
    - for instance: `https://cubing-tw.net/event/2018TaiwanChampionship` -> `2018TaiwanChampionship`

    `autosubmit_delay` (optional): seconds to wait after the preview shows up before clicking `報名送出 Send！` automatically.
    - `-1` (default): disabled, click Send yourself
    - `0`: submit immediately

    `autoregister_interval` (optional): how often [`--autoregister`](#autoregister) looks for new competitions, in seconds (default `60`, at least `10`)

    `events` (optional): events to register for, e.g. `"events": { "33": true, "3oh": true, "pyra": false }`
    - every event set to `true` that the competition has is registered, the ones it doesn't have are skipped
    - if no event is `true`, or the competition has none of them, only the first event available in the form is registered, in the order below

	Event ids:  
	`33`, `22`, `44`, `55`, `66`, `77`, `3bld`, `3fmc`, `3oh`, `clock`, `mega`, `pyra`, `skewb`, `sq1`, `4bld`, `5bld`, `mbld`, `fto`

	**Competitors with a WCA ID**
	```json
	{
	  "event": "2018TaiwanChampionship",
	  "autosubmit_delay": -1,
	  "competitor": {
	    "wcaid": "2003BRUCH01",
	    "year": "1970",
	    "month": "1",
	    "day": "1",
	    "email": "username@example.com"
	  }
	}
	```

	**First-time competitors**
	```json
	{
	  "event": "2018TaiwanChampionship",
	  "autosubmit_delay": -1,
	  "competitor": {
	    "new": true,
	    "local_name": "王小名",
	    "english_name": "Xiao-Ming Wang",
	    "gender": "male",
	    "country": "Taiwan",
	    "year": "1970",
	    "month": "1",
	    "day": "1",
	    "email": "username@example.com"
	  }
	}
	```

4. Run the script:  
    ```bash
    node cubingtw-auto-fill.js
    ```
    The script reads the registration start time from the event's `/registration` page, waits until 10 seconds before it, then keeps reloading until registration opens.  
    If the page shows a reopen date, its start time is used instead.  
    It stops when registration is full or has closed.

    When it starts, it also looks for your WCA ID on the event's `/competitors` page and stops if you are already registered (paid or not).  
    First-time competitors can only be found by name, so they just get a warning. If the page can't be read, the script goes on.

### Options

```
node cubingtw-auto-fill.js [options]

  -c, --config <file>     config file (default: config.json)
  -e, --event <id>        override "event" in the config
  -a, --autosubmit <sec>  override "autosubmit_delay" in the config (-1: don't click Send)
      --headless          run without a browser window
                          (default on Linux when there is no display)
      --dry-run           stop at the preview, never click Send
      --autoregister      register for every listed competition and every new one, headless
                          (needs an autosubmit delay of 0 or more, or --dry-run)
  -h, --help              show this help
```

Pass a negative value with `=`: `--autosubmit=-1`.

Exit codes: `0` done, `1` error, `2` registration is full or has closed, `3` not sent (dry run, or not confirmed), `4` failed after Send was clicked (check the registration yourself), `5` already registered.

### Autoregister

```bash
node cubingtw-auto-fill.js --autoregister --autosubmit 0
```

Keeps watching https://cubing-tw.net/event/ and, for every upcoming competition on it, starts this script in the background (headless) to wait for registration and register. `event` in the config is not used.

- **Every** upcoming competition is registered and sent without asking, wherever it is held, **including those already listed when it starts**. If it has none of your `events`, the first available event is registered instead.
- Nothing is saved. After a restart every listed competition is checked again, and skipped if you are already on its competitor list, or registration is full or has closed. A registration you cancelled is made again.
- First-time competitors count as registered if their name is on the list.
- If a new competition has no registration time yet, it is checked again until there is one.
- If the script fails before Send, it is started again. After Send it never is.
- It has to keep running, e.g. in `tmux` as shown below.

### Linux / headless

With `--headless` (the default on Linux when `DISPLAY` / `WAYLAND_DISPLAY` is not set) no browser window is shown, so:

- The preview is printed in the terminal.
- If `autosubmit_delay` is `-1`, the terminal asks `type y to send` instead of waiting for a click.  
  Without a terminal (cron, systemd, `nohup`), `--autosubmit <sec>` or `--dry-run` is required.
- After Send, the result page is printed in the terminal.

The script may wait for days before registration opens, so keep it running after you log out, e.g. with `tmux`:

```bash
tmux new -s cubingtw
node cubingtw-auto-fill.js --headless
# detach: Ctrl+B then D, come back: tmux attach -t cubingtw
```

Make sure the system clock is synced (`timedatectl` should show `System clock synchronized: yes`), the waiting is based on it.


