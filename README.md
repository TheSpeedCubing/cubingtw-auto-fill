# cubingtw-auto-fill

* 自動報名 https://cubing-tw.net/ 的比賽
* 自動等到開放報名的時間
* 可選擇手動按送出、自動送出
* 支援重新開放報名
* 支援有 WCA ID 的選手和首次報名的選手
* 可自訂報名項目
* 可用 headless mode
* 可用 autoregister mode 持續報名所有比賽

## 使用方式

### 系統需求

- Node.js 18 以上
- Windows、macOS 或 Linux（Linux 不需要桌面環境，見 [Linux / headless](#linux--headless)）

### 步驟

1. 下載專案：
    ```bash
    git clone https://github.com/TheSpeedCubing/cubingtw-auto-fill.git
    cd cubingtw-auto-fill
    ```

2. 安裝依賴套件：
    ```bash
    npm install
    npx playwright install chromium
    ```
    Linux 還要安裝 Chromium 需要的函式庫（會用到 `sudo`）：
    ```bash
    npx playwright install --with-deps chromium
    ```
3. 建立設定檔：
    ```bash
    cp config.json.example config.json
    ```
   
    `event`：比賽代號，也就是比賽網址的最後一段
    - 例如：`https://cubing-tw.net/event/2018TaiwanChampionship` -> `2018TaiwanChampionship`

    `autosubmit_delay`（選填）：預覽出現後，等幾秒自動按下 `報名送出 Send！`
    - `-1`（預設）：不自動送出，由你自己按
    - `0`：立刻送出

    `events`（選填）：要報名的項目，例如 `"events": { "33": true, "3oh": true, "pyra": false }`
    - 設為 `true` 且比賽有開的項目全部都會報，比賽沒有的項目會跳過
    - 如果沒有任何項目設為 `true`，或比賽沒有你選的項目，就依下面的順序，只報第一個可報的項目

	項目代號：  
	`33`, `22`, `44`, `55`, `66`, `77`, `3bld`, `3fmc`, `3oh`, `clock`, `mega`, `pyra`, `skewb`, `sq1`, `4bld`, `5bld`, `mbld`, `fto`

	**有 WCA ID 的選手**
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

	**首次報名的選手**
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

4. 執行：  
    ```bash
    node cubingtw-auto-fill.js
    ```
    程式會從比賽的 `/registration` 頁面讀取報名開始時間，等到開始前 10 秒，再不斷重新整理，直到開放報名。  
    如果頁面上有重新開放報名的時間，就改用那個時間。  
    額滿或報名截止時會停止。

### 參數

```
node cubingtw-auto-fill.js [options]

  -c, --config <file>     設定檔（預設：config.json）
  -e, --event <id>        覆蓋設定檔的 "event"
  -a, --autosubmit <sec>  覆蓋設定檔的 "autosubmit_delay"（-1：不自動送出）
      --headless          不顯示瀏覽器視窗
                          （Linux 沒有螢幕時預設開啟）
      --autoregister      報名列表上的所有比賽和之後的新比賽，headless 執行
                          （自動送出的秒數必須是 0 以上）
  -h, --help              顯示說明
```

負數要用 `=` 傳入：`--autosubmit=-1`

結束代碼：

- `0`：完成
- `1`：錯誤
- `2`：額滿或報名已截止
- `3`：沒有送出（沒有確認）
- `4`：按下送出後發生錯誤，請自行確認是否報名成功
- `5`：已經報名過

### Autoregister

```bash
node cubingtw-auto-fill.js --autoregister --autosubmit 0
```

每 60 秒檢查一次 https://cubing-tw.net/event/ ，並為每一場近期的比賽在背景（headless）執行本程式，等到開放後報名。不會用到設定檔的 `event`。

- **所有**近期的比賽都會直接報名送出，不會先詢問，也不分地點，**包括啟動時就已經在列表上的比賽**。如果比賽沒有你在 `events` 選的項目，會改報第一個可報的項目。
- 不會儲存任何紀錄。重新啟動後會再檢查列表上的每一場比賽，如果你已經在參賽名單上、額滿或報名已截止，就會跳過。已取消的報名會再報一次。
- 首次報名的選手，只要參賽名單上有相同的姓名，就視為已報名。
- 如果新比賽還沒公布報名時間，會持續檢查到公布為止。
- 送出前失敗會自動重試，按下送出後就不會再重試。
- 程式必須一直開著，例如放在 `tmux` 裡執行（見下方）。

### Linux / headless

使用 `--headless` 時（Linux 沒有設定 `DISPLAY` / `WAYLAND_DISPLAY` 時預設開啟）不會顯示瀏覽器視窗，所以：

- 預覽會顯示在終端機。
- 如果 `autosubmit_delay` 是 `-1`，終端機會顯示 `type y to send`，輸入 `y` 才會送出。  
  沒有終端機時（cron、systemd、`nohup`），必須加上 `--autosubmit <sec>`。
- 送出後，結果頁面會顯示在終端機。

程式可能要等好幾天才開放報名，登出後也要讓它繼續執行，例如使用 `tmux`：

```bash
tmux new -s cubingtw
node cubingtw-auto-fill.js --headless
# 離開：先按 Ctrl+B 再按 D，回來：tmux attach -t cubingtw
```

等待時間是依照系統時鐘計算，請確認時鐘已同步（`timedatectl` 應顯示 `System clock synchronized: yes`）。


