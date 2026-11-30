# 上傳 GitHub 與開啟 GitHub Pages

`FinLens-GitHub-ready.zip` 已在壓縮檔最外層放好 `index.html`，不需要再移動首頁。

## 上傳檔案

1. 解壓縮 `FinLens-GitHub-ready.zip`。
2. 在 GitHub 建立或開啟你的 repository。
3. 選擇 **Add file → Upload files**。
4. 上傳解壓後的全部內容，讓 repository 最外層直接看得到 `index.html`。
5. 儲存這次上傳（Commit changes）。

不要只上傳 ZIP 檔，也不要再把全部內容包進另一層資料夾。上傳後應該是：

```text
你的 repository/
├── index.html                  ← 首頁，必須在這一層
├── .nojekyll
├── public/
│   ├── entry.js                ← 開啟獨立的網頁版
│   ├── web/                    ← 網頁版
│   ├── mobile/                 ← 手機版
│   ├── shared/                 ← 共用流程與元件
│   ├── model/                  ← 原始 SGD 模型與相對路徑載入器
│   └── vendor/pdfjs/           ← PDF 讀取元件
├── server.mjs                  ← 完整版 Node.js 後端
├── launcher.mjs
├── start-web.cmd
├── start-mobile.cmd
├── package.json
└── README.md
```

ZIP 已排除資料庫、測試帳號、環境變數和 node_modules。後續更新也不要上傳自己執行後建立的 `data/` 或 `.env`。

## 啟用 GitHub Pages

在 repository 選擇 **Settings → Pages**：

- Source 選 **GitHub Actions**。
- 確認 `.github/workflows/pages.yml` 已上傳到 `main`。
- 到 **Actions → Publish FinLens and refresh finance news** 確認部署成功；也可按 **Run workflow** 手動發布。
- 工作流程會每半小時更新新聞並重新發布，網站網址維持不變。

例如首頁是 `https://你的帳號.github.io/你的repository/`：

- 首頁：上述網址，會開啟網頁版。
- 網頁版：`https://你的帳號.github.io/你的repository/public/web/`
- 手機版：`https://你的帳號.github.io/你的repository/public/mobile/`

兩版仍然分開，不會合併顯示。資源路徑不必寫死 repository 名稱。

## GitHub Pages 與完整後端

若要免費啟用雲端會員、追蹤清單、分析紀錄與訓練完成模型的保存，請依 [README 的免費雲端部署步驟](README.md#免費雲端版github-pages--supabase) 連接 Supabase Free。下表是尚未連接 Supabase 時的功能比較。

GitHub Pages 提供靜態檔案，不執行 Node.js 伺服器或 SQLite 帳號資料庫。[GitHub 官方說明](https://docs.github.com/en/pages/getting-started-with-github-pages/creating-a-github-pages-site)

| 功能 | 只用 GitHub Pages | 執行附帶的 Node.js 後端 |
| --- | --- | --- |
| 分開的網頁版、手機版 | 可使用 | 可使用 |
| 公司名單搜尋 | 可使用 | 可使用 |
| PDF、TXT、貼上文字的 SGD 掃描 | 可使用，在瀏覽器內執行 | 可使用，在瀏覽器內執行 |
| 匯出 PDF / JSON 摘要 | 可使用 | 可使用 |
| 帳號密碼註冊、登入與個人資料 | 需要後端 | 可使用 |
| 保存、追蹤與跨次研究紀錄 | 需要後端 | 可使用 |
| 近期財經新聞 | 可使用，由 Actions 定期更新 | 可使用，本機可執行 `npm run news` 更新 |

靜態版本會顯示後端未啟動的提示，不會模擬登入或保存成功。

若要完整會員功能，請將同一個 repository 部署到支援 Node.js 22.13 以上與持久磁碟的主機，啟動指令為 `node server.mjs`。使用該主機的網站網址，即可同時提供兩個前端和真正的資料庫服務；不依賴 Lovable。

## 在電腦執行完整版本

- 網頁版：雙擊 `start-web.cmd`。
- 手機版：雙擊 `start-mobile.cmd`。

需要 Node.js 22.13 以上；一般使用不必先 npm install。註冊只需帳號與密碼，電子郵件仍是在個人資料中選填。
