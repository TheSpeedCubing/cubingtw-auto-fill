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

### Options

```
node cubingtw-auto-fill.js [options]

  -c, --config <file>     config file (default: config.json)
  -e, --event <id>        override "event" in the config
  -a, --autosubmit <sec>  override "autosubmit_delay" in the config (-1: don't click Send)
      --headless          run without a browser window
                          (default on Linux when there is no display)
      --dry-run           stop at the preview, never click Send
  -h, --help              show this help
```

Pass a negative value with `=`: `--autosubmit=-1`.

Exit codes: `0` done, `1` error, `2` registration is full or has closed, `3` not sent (dry run, or not confirmed).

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


