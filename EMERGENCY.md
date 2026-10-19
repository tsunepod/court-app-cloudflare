<!--- 管理者パスワード忘れ等の緊急手順書。保管場所：このリポジトリ（関係者のみ共有） --->

# 緊急手順書（管理者用）

## 1. 管理者がパスワードを忘れたとき

管理画面からの再設定は使えないため、DBに直接つないで直書きする。
以下のいずれかで実行する

#まず　tsunepod  tsuneo123で　/adminで入る。

### 方法A：CLI（`wrangler`）で直す

```sh
cd ~/projects/court-app-cloudflare
# 1) 新パスワードのハッシュ入りSQLを作る（画面には出さずファイルへ）
node scripts/make-admin.mjs "管理者" "admin" "新しいパスワード" > /tmp/newpw.sql
# 2) ハッシュ部分だけ取り出して更新文にする
HASH=$(sed -n "s/.*pbkdf2\\$\\([^\"]*\\)'.*/pbkdf2\$\\1/p" /tmp/newpw.sql)
cat > /tmp/fix.sql <<EOF
UPDATE users SET password_hash = '${HASH}', failed_attempts = 0, locked_until = NULL WHERE account_name = 'admin';
DELETE FROM sessions WHERE user_id = (SELECT id FROM users WHERE account_name = 'admin');
EOF
# 3) 本番DBに適用して確認
npx wrangler d1 execute court-db --remote --file=/tmp/fix.sql
npx wrangler d1 execute court-db --remote --command="SELECT account_name, failed_attempts FROM users WHERE account_name = 'admin'"
# 4) 一時ファイルを消す
rm /tmp/newpw.sql /tmp/fix.sql
```

`account_name = 'admin'` の部分は自分の管理者アカウント名に読み替える。
成功したらその新パスワードで `/login` から入り直す（管理者は `/admin` に飛ぶ）。

### 方法B：Cloudflareダッシュボード（D1コンソール）で直す

1. 手元のPCで `node scripts/make-admin.mjs "管理者" "admin" "新しいパスワード"` を実行し、`pbkdf2$...` 全体をコピーする
2. ブラウザで Cloudflareダッシュボード → ワーカーと Pages → D1 → `court-db` → コンソール を開く
3. 以下を実行する（`pbkdf2$...` と `admin` は読み替え）

```sql
UPDATE users SET password_hash = 'pbkdf2$...', failed_attempts = 0, locked_until = NULL WHERE account_name = 'admin';
DELETE FROM sessions WHERE user_id = (SELECT id FROM users WHERE account_name = 'admin');
```

4. `/login` から新パスワードで入り直す

## 2. 団体がパスワードを忘れたとき（緊急ではない）

管理画面（`/admin`）→ 該当団体の「編集」→「パスワードの直接設定」で直す。
DB操作は不要。

## 3. 注意

- 新パスワードは4文字以上にする（ system の下限）
- `DELETE FROM sessions` を忘れると古いログインが残ることがある。必ず一緒に流す
- 一時ファイル（ハッシュ入り）は使い終わったら必ず消す
- この手順書自体が悪用されると危険なため、保管場所は関係者のみに限定する
