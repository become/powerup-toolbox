# 發版設定入口

- Apple 公證識別資料的權威來源是 `release-config.json`；Issuer ID 與 Key ID 已於 2026-12-05 實際驗證，不必重新搜尋私人資料夾。
- 公證憑證存於 macOS Keychain 的設定名稱由上述檔案指定。若 profile 遺失，執行 `python3 tools/configure_notarization.py` 還原並驗證。
- 私鑰只保存在本機；不得將私鑰內容、密碼或 token 寫入 Git、對話或 log。
- `_brain/toolbox-release.json` 是這份設定的本機索引，版本化的識別資料仍以本專案為準。
- macOS 最低版本為 14.0；編譯必須明確指定 deployment target，不能使用編譯器的預設最低版本。
- 正式發佈必須先通過簽章、公證與票據驗證，再更新官網版本清單與安裝包。
