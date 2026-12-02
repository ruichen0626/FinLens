# 財報透鏡 FinLens 獨立版

要上傳 GitHub？根目錄已附 `index.html`。請先看 [GITHUB-上傳說明.md](GITHUB-上傳說明.md)，將解壓後的內容直接放進 repository 根目錄。GitHub Pages 可執行畫面、搜尋與瀏覽器內的 SGD 掃描；啟用下方的 Supabase 免費方案後，也能使用雲端會員、個人追蹤及分析紀錄。

這是可自行執行的完整專案，不依賴 Lovable。本機版使用 Node.js 與 SQLite；雲端版可選擇 GitHub Pages 搭配 Supabase Free。網頁版與手機版分開實作，各有自己的 HTML、JavaScript 入口、首頁、導覽與 CSS。

| 版本 | 程式資料夾 | Windows 啟動檔 | 預設網址 |
| --- | --- | --- | --- |
| 網頁版 | `public/web/` | `start-web.cmd` | http://localhost:3000/web/ |
| 手機版 | `public/mobile/` | `start-mobile.cmd` | http://localhost:3000/mobile/ |

網頁版使用側邊欄與桌面研究工作台。手機版使用獨立的首頁、公司列表與底部導覽，在電腦上開啟手機版也會維持手機配置。登入資料庫、文件解析與原始 SGD 模型共同使用；同一個帳號可在兩個入口使用。

## 開啟方式

1. 電腦需有 **Node.js 22.13 以上版本**（建議使用目前的 Node.js LTS）。
2. 解壓縮整個資料夾，保留內部目錄。
3. Windows 要看網頁版就雙擊 `start-web.cmd`，要看手機版就雙擊 `start-mobile.cmd`。程式會自動開啟該版本的獨立頁面。`start.cmd` 與 `啟動財報透鏡.cmd` 預設開啟網頁版。也可以執行：

   ```powershell
   node launcher.mjs --web
   node launcher.mjs --mobile
   ```

4. 預設在瀏覽器開啟：
   - 網頁版：http://localhost:3000/web/
   - 手機版：http://localhost:3000/mobile/
5. 保持執行中的視窗開啟，按 `Ctrl+C` 可停止。

重複開啟時，如果相同專案與資料庫的服務已在執行，就會直接開啟現有網站。若 3000 被其他服務占用，會自動嘗試 3001、3002 等連接埠；請以視窗中實際顯示的網址為準。程式不會關閉其他服務。

Windows 啟動檔使用純 ASCII 內容與 CRLF 換行，避免中文批次指令解析亂碼。Node.js 22 顯示的 SQLite ExperimentalWarning 是版本提示，不代表啟動失敗。

交付的壓縮檔已包含原始 SGD 模型與 PDF.js，不必先安裝 npm 套件，也沒有前端編譯步驟。完整會員與資料庫功能需要 Node.js 伺服器。

若使用 GitHub Pages，請透過 GitHub 提供的 HTTPS 網址開啟，不要以 `file://` 直接開啟 HTML。靜態模式會顯示後端未啟動的提示，但搜尋、文件掃描與摘要匯出仍可使用。

## 可以操作的功能

- 正式台股公司名單搜尋，支援上市／上櫃篩選；輸入完整四位數公司代碼並按 Enter，可直接進入個股研究頁。名稱、部分代碼與不存在的代碼維持搜尋結果。
- PDF、UTF-8 TXT、貼上文字分析；最大 25 MB。
- 選擇公司、西元年度與文件類型，自動取得觀測站的中文年度／第四季合併財報 PDF 並分析；雲端版需先啟用下方取檔函式。
- 原始 SGD 模型在瀏覽器 Web Worker 執行，保持原始權重、分數與分類門檻。
- 分析分數、財報原文與文字標示、同一份原檔重載驗證。
- 僅以帳號與密碼註冊、登入、登出；個人名稱與預設年度設定，電子郵件可之後選填。
- 追蹤公司、保存與刪除分析摘要、歷年模型分數圖。
- PDF 摘要透過瀏覽器列印產生，搭配系統中文字型；請在列印視窗選「另存為 PDF」。
- JSON 摘要匯出，不包含原始全文。
- 分開的網頁版、手機版，兩個入口都能登入、掃描、保存與查看紀錄。

「使用示範文字體驗」使用明確標示的操作示範文字，並非任何公司的真實財報。示範分數仍由原始模型計算，示範結果不寫入資料庫。

## 觀測站財報自動分析

財報分析預設選用「觀測站財報」。選擇公司、西元財報年度與文件類型後，按「取得財報並分析」，系統將西元年換算成觀測站的民國年，從電子文件清單中核對公司、年度、第四季與中文合併財報類型，再下載 PDF、擷取文字及執行原始 SGD 模型。年度／第四季合併財報在觀測站皆對應第四季；不會替換成其他年度、個體財報、英文版或股東會年報。尚未申報、來源暫時不可用或 PDF 無文字時會顯示明確訊息。

本機 Node.js 版已包含 `/api/mops-report`。GitHub Pages 版需在既有 Supabase 專案部署一次免費 Edge Function；完整程式與操作步驟在 [supabase/MOPS-部署說明.md](supabase/MOPS-部署說明.md)。部署只需要貼上已打包的 [supabase/mops-report-dashboard.ts](supabase/mops-report-dashboard.ts)，不需要修改資料表或提供管理金鑰。來源：使用者指定的[公開資訊觀測站財務報告書](https://mopsov.twse.com.tw/mops/web/t57sb01_q1)。

取檔版本 3 修正 2 支援舊制母子公司合併報表及金控母公司選擇頁，Deno 以固定來源 HTTPS 連線保留原站要求的 Range 標頭格式。取檔使用 64 KiB 小分段下載，同時最多 2 段。瀏覽器顯示已下載百分比與大小，中斷時只重試失敗的一段（最多 3 次），不必從頭下載。函式逐段核對原站路徑、公司年度、申報版本、HTTP Content-Range、總大小、ETag 與 Last-Modified，收齊整份 PDF 才進行文字擷取、SHA-256 與原始模型分析。每段函式最多等待 50 秒，其中 PDF 傳輸最多 20 秒；瀏覽器總等待上限 15 分鐘，支援取消。來源若拒絕存取、限制速率或變更檔案版本，會停止並顯示原因。保留 25 MB 單檔限制與清單 10 分鐘記憶體快取；成功 PDF 僅在瀏覽器記憶體保留最多 5 分鐘、2 份、合計 32 MB，不寫入資料庫、Storage 或瀏覽器持久儲存。既有 Supabase 專案需依 [版本 3 部署步驟](supabase/MOPS-部署說明.md)更新取檔函式。

## 手機版

手機版由 `public/mobile/index.html` 載入自己的 `app.js`、`views.js` 與 `styles.css`，使用固定的手機導覽；不會因為螢幕寬度改成桌面版。手機專用的 App manifest 與 Service Worker 範圍限於 `/mobile/`，可使用手機瀏覽器的「加入主畫面」。**未提供 Android APK 或 iOS 原生安裝檔。**

如要在同一個 Wi-Fi 的手機上開啟，可在 PowerShell 執行：

```powershell
$env:HOST = '0.0.0.0'
node server.mjs
```

手機使用 `http://電腦的區域網路IP:3000/mobile/` 開啟。部分瀏覽器功能（包含文件 SHA-256 指紋與加入主畫面）需要安全環境；**完整手機掃描與安裝請使用 HTTPS 網址**。電腦的 `http://localhost:3000` 屬於瀏覽器支援的安全本機環境。

## 資料庫與資料保留

第一次啟動時自動建立 `data/finlens.sqlite`。每個帳號的報告、追蹤與設定均由伺服器依登入者 ID 限定查詢。報告與分析結果在同一個 SQLite transaction 內保存，不會留下只存一半的資料。

密碼以隨機鹽值與 scrypt 雜湊保存；登入憑證使用 HttpOnly、SameSite=Strict cookie，資料庫只存憑證雜湊。

使用者上傳的原始檔案與財報全文只在瀏覽器工作階段處理，重新整理或關閉後不保留。從觀測站取得的公開 PDF 經取檔函式轉送，不寫入 Storage 或會員資料庫。資料庫只保存公司代碼、年度、文件類型、檔名、SHA-256 指紋、模型版本、分數、最多 24 個文字特徵與處理時間。匯出 JSON 也不包含全文。

註冊只需要帳號與密碼，預設顯示名稱等同帳號。帳號為 3–40 個字元，可用英文、數字、底線、句點與連字號，不區分大小寫。電子郵件是「個人資料」頁面的選填欄位，可之後補上、修改或清空；不作為登入識別。此版本未串接驗證信、忘記密碼寄信或第三方登入。

壓縮檔不含開發時的資料庫與測試帳號。換電腦時，請先停止服務，再備份或搬移整個 `data` 目錄。

## 金融新聞與模型

研究工作台的「金融新聞」改用[鉅亨網台股新聞 RSS](https://news.cnyes.com/rss/v1/news/category/tw_stock)，依發布時間顯示近 7 天的最新 20 則報導。公司研究頁依公司名稱或明確證券代號篩選最近 5 則，來源內沒有相關報導時顯示提示，並提供「查看金融新聞」連結。新聞標示鉅亨網來源、發布時間與原文連結，不保存新聞全文或圖片；原文在[鉅亨網](https://news.cnyes.com/news/cat/tw_stock)閱讀。網站不再提供股價行情區塊。

`.github/workflows/pages.yml` 在程式更新、手動執行及每半小時排程時更新金融新聞清單，並發布到原本的 GitHub Pages 網址。新聞資料於部署時產生，頁面會顯示實際擷取時間及文章發布時間。若來源暫時不可用，保留先前快照與時間標示；新聞失敗不影響財報分析。GitHub 的排程可能延後，長期無活動時也可能停用，可在 Actions 手動重新執行。

本機更新新聞可執行 `npm.cmd run news`；`npm.cmd` 開發依賴安裝完成後也能執行 `node scripts/build-pages.mjs`，產生只包含首頁與公開資源的 `_site/`。本機資料庫與已打包的模型仍可獨立執行。

`public/model/` 內的四個檔案與原專案內容一致：`sgd.json`、`model-core.mjs`、`model-worker.mjs`、`explain.mjs`。模型解釋獨立計算，不更動分類。歷年圖依模型版本及文件類型分組，缺少年份插入空值並斷線。

額外的 `portable-worker.mjs` 只調整模型檔案的載入位置，讓 GitHub Pages 的 repository 子路徑可讀取模型；不修改上述四個原始檔案或分數。

## 專案結構

```text
server.mjs                Node.js HTTP API、帳號與 SQLite
index.html                GitHub repository 根目錄首頁
.nojekyll                 直接發布靜態檔案
GITHUB-上傳說明.md         GitHub Pages 上傳與完整後端說明
launcher.mjs              偵測重複啟動、選擇連接埠與開啟瀏覽器
start-web.cmd             獨立開啟網頁版
start-mobile.cmd          獨立開啟手機版
start.cmd                 預設開啟網頁版
public/index.html         舊入口相容，導向網頁版
public/web/index.html     網頁版 HTML
public/web/app.js         網頁版程式入口
public/web/home.js        網頁版公司搜尋首頁
public/web/shell.js       網頁版側邊欄與桌面導覽
public/web/styles.css     網頁版專用樣式
public/mobile/index.html  手機版 HTML
public/mobile/app.js      手機版程式入口
public/mobile/views.js    手機版專屬首頁、公司列表與底部導覽
public/mobile/styles.css  手機版專用樣式
public/mobile/manifest.webmanifest  手機加入主畫面設定
public/shared/application.js       共用的文件、會員、分析與紀錄控制流程
public/shared/styles.css           共用表單、報告元件與列印樣式
public/documents.js       PDF/TXT 解析與原始模型 Worker 呼叫
public/paths.js           支援 GitHub Pages repository 子路徑的資源位置
public/ui.js              介面工具與 SVG 圖示
public/companies.json     官方公司名單快照
public/news.js            新聞讀取、公司相關性及日期檢查
public/finance-news.json  鉅亨網台股 RSS 新聞快照
public/model/             原始 SGD 模型與解釋程式
public/vendor/pdfjs/      本機 PDF.js 與其授權文件
test/                     模型、API、資料隔離與 DOM 互動測試
scripts/                  PDF 元件整理
.github/workflows/pages.yml  新聞更新與 GitHub Pages 發布
data/                     啟動後建立的私有 SQLite 資料庫
```

修改前端檔案後重新整理瀏覽器即可；修改 `server.mjs` 後請重新啟動服務。

## 開發與驗證

需要執行測試或重新整理 PDF 元件時，再安裝開發依賴：

```powershell
npm.cmd ci --omit=optional --ignore-scripts
npm.cmd run vendor
npm.cmd test
```

測試會啟動記憶體資料庫，不污染正式資料。包含原始模型精確分數、檔案限制、歷年缺值、帳號登入、密碼雜湊、Cookie、跨來源限制、使用者隔離、原子保存與 DOM 操作流程。DOM 測試不等同實際瀏覽器的視覺截圖驗證。

## 自行部署

### 免費雲端版：GitHub Pages + Supabase

既有網站網址可維持不變，無須建立 Render Web Service。會員驗證使用 Supabase Auth，資料表使用 PostgreSQL，訓練完成的 `sgd.json` 使用 Storage。原始訓練樣本及使用者的財報全文不會上傳。

1. 在 [Supabase Dashboard](https://supabase.com/dashboard) 建立 `FinLens` 專案，選 Free；資料庫密碼自行保存。
2. 打開 **SQL Editor**，執行 [supabase/schema.sql](supabase/schema.sql)。這會建立個人資料、報告摘要、分析紀錄、追蹤清單、模型版本資料表及模型儲存桶。所有會員資料表都啟用 RLS；模型版本與模型檔可公開讀取，訪客不能修改。
3. 在 **Authentication → Sign In / Providers → Email** 關閉 **Confirm email** 並儲存，讓自訂帳號建立後可以直接登入。Email provider 本身保持啟用，供 Supabase Auth 管理密碼與登入工作階段。URL Configuration 可保留既有網址：

   ```text
   https://ruichen0626.github.io/FinLens/public/web/
   https://ruichen0626.github.io/FinLens/public/mobile/
   ```

4. 將專案 **Project URL** 與 **Publishable key**（或舊版 `anon` key）填入 [public/cloud-config.js](public/cloud-config.js) 的 `url`、`publishableKey`。`hosts` 已設定為 `ruichen0626.github.io`；本機 localhost 仍使用原有的 SQLite。網站只接受公開金鑰，不能填入 `secret`、`service_role` 或資料庫密碼。
5. 在 **Storage → finlens-models** 建立資料夾 `original-sgd-70-30-v1`，上傳 [public/model/sgd.json](public/model/sgd.json)。接著在 SQL Editor 執行 [supabase/register-model.sql](supabase/register-model.sql)，登記原始版本、檔案大小、80,000 個特徵及 SHA-256。
6. 在 `public/cloud-config.js` 設定模型的公開網址與校驗碼：

   ```js
   modelUrl: 'https://你的專案.supabase.co/storage/v1/object/public/finlens-models/original-sgd-70-30-v1/sgd.json',
   modelSha256: 'fc890a46c0dc39e908f876c0e2a4571ad6617561d2b5fcacbed617b8282a5ff5'
   ```

7. 將更新後的程式推送到 GitHub `main`。待 Pages 發布後，兩版會使用同一個雲端會員資料庫。註冊只需自訂帳號與密碼；電子郵件在建立帳號後，可於個人資料中選填、修改或清除。

已部署舊版本的專案，需先在 SQL Editor 執行 [supabase/username-login.sql](supabase/username-login.sql)，再關閉 **Confirm email**。更新保留現有會員 UUID、報告、追蹤清單與聯絡資料；原有電子郵件帳號也能繼續登入。新的註冊流程不寄信，不需要 SMTP。

雲端帳號使用 3–40 個英文字母、數字、底線、句點或連字號，忽略大小寫。Supabase Auth 內部以帳號名稱的 SHA-256 加上保留網域 `accounts.finlens.invalid` 作為不可投遞的登入識別碼，並繼續使用原生密碼雜湊、存取權杖與更新權杖。這不是使用者的聯絡電子郵件。資料庫會驗證帳號與識別碼的一致性，`finlens_profiles.email` 在新帳號建立時為空字串，後續選填不會修改登入識別碼。

Free 方案有使用額度，連續一週沒有活動可能暫停；建立專案時確認仍選 Free，避免升級付費項目。[官方方案說明](https://supabase.com/pricing)

也可在本機複製 `.env.example` 為 `.env`，填入設定後執行：

```powershell
node --env-file=.env scripts/configure-cloud.mjs
node --env-file=.env scripts/publish-cloud-model.mjs
```

第一個指令只寫入公開連線資訊；第二個指令會上傳模型並登記版本，需要只保存在本機的管理金鑰。`.env` 不可上傳到 GitHub。若使用 Dashboard 手動上傳與執行 SQL，則不需要這個管理金鑰。

### Node.js 與本機資料庫

使用支援 Node.js 22.13 以上且具持久磁碟的主機即可。可設定 `HOST`、`PORT`、`FINLENS_DB`（資料庫絕對路徑）；以 HTTPS 提供服務時設定 `COOKIE_SECURE=1`。請將 `data` 放在持久磁碟，並定期備份；不要放在公開靜態目錄。

本版本不依賴 Lovable 託管，也不會自動發布或變更原有網站。

## 判讀說明

模型分數大於 0 表示較高風險，其餘為較低風險。特徵貢獻不是舞弊機率。結果只供財報研究參考，不代表已證實的舞弊事實，也不是投資建議。
