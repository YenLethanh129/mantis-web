# Mantis Web

**[Tiếng Việt](#tiếng-việt) · [English](#english)**

---

## Tiếng Việt

Ứng dụng web cá nhân để ghi nhận số giờ làm cho từng Mantis theo ngày, tự quy đổi ra M/D (8 giờ = 1.00, bước 0.05) và xuất CSV theo ngày/tuần. Chạy trên **Cloudflare Workers + D1**, gói miễn phí là đủ dùng.

Mỗi người tự triển khai **bản riêng** trên tài khoản Cloudflare của mình. Dữ liệu không dùng chung với ai.

### 1. Chuẩn bị

- [Node.js](https://nodejs.org) **22.12 trở lên**.
- Tài khoản [Cloudflare](https://dash.cloudflare.com/sign-up) (miễn phí).
- (Tùy chọn) Một domain đã thêm vào Cloudflare, nếu muốn dùng địa chỉ riêng.

### 2. Tải code và cài đặt

```bash
git clone https://github.com/YenLethanh129/mantis-web.git
cd mantis-web
npm install
npm run login          # mở trình duyệt để đăng nhập Cloudflare
```

### 3. Tạo database và file cấu hình

```bash
npm run db:create      # tạo D1 "mantis-db", in ra database_id
npm run setup:config   # chép mantis-web/wrangler.example.toml -> mantis-web/wrangler.toml
```

Mở `mantis-web/wrangler.toml` và sửa:

| Mục | Giá trị |
| --- | ------- |
| `database_id` | Giá trị in ra ở lệnh `db:create` |
| `DEVELOPER` | Tên của bạn (cột Developer trong Weekly CSV) |
| `workers_dev` / `[[routes]]` | Giữ mặc định để dùng URL `*.workers.dev`, hoặc xem Bước 6 để dùng domain riêng |

`wrangler.toml` đã nằm trong `.gitignore`, không bị commit.

### 4. Tạo bảng

```bash
npm run db:migrate:local    # cho môi trường chạy thử trên máy
npm run db:migrate:remote   # cho database thật trên Cloudflare
```

### 5. Chạy thử trên máy

```bash
npm run dev
```

Mở địa chỉ hiển thị trên terminal (thường là `http://localhost:8787`). Dữ liệu local nằm trong `.wrangler/` và tách biệt với bản thật.

### 6. Deploy

```bash
npm run deploy
```

- **Cách A, nhanh (mặc định):** web chạy tại `https://mantis-web.<subdomain>.workers.dev`.
- **Cách B, domain riêng:** trong `wrangler.toml` đặt `workers_dev = false`, bỏ comment khối `[[routes]]` và điền `pattern` (ví dụ `mantis.ten-mien-cua-ban.com`). Domain phải thuộc tài khoản Cloudflare của bạn và chưa có bản ghi DNS trùng tên. Wrangler tự tạo DNS và chứng chỉ HTTPS.

### 7. Bật đăng nhập Cloudflare Access (bắt buộc)

> ⚠️ Ứng dụng **không có đăng nhập riêng**. Nếu bỏ qua bước này, bất kỳ ai biết địa chỉ đều xem và sửa được dữ liệu của bạn.

**Cách A (workers.dev):**
1. Dashboard Cloudflare → **Workers & Pages** → chọn `mantis-web` → **Settings** → **Domains & Routes**.
2. Ở dòng `workers.dev`, bật **Cloudflare Access**.
3. Vào **Zero Trust → Access → Applications**, mở application vừa được tạo, sửa policy để **chỉ cho phép email của bạn**.

**Cách B (domain riêng):**
1. **Zero Trust → Settings → Authentication**: thêm **One-time PIN** nếu chưa có.
2. **Zero Trust → Access → Applications → Add an application → Self-hosted**.
3. Điền hostname của bạn, áp dụng cho **toàn bộ** hostname (không chỉ `/api/*`).
4. Thêm policy **Allow**, selector **Emails** = email của bạn. Không dùng `Everyone`.
5. Login method: chỉ chọn **One-time PIN**.

Tên menu trên Cloudflare có thể thay đổi theo thời gian; nếu không thấy, tìm "Access application" trong tài liệu Cloudflare.

### 8. Kiểm tra sau deploy

- [ ] Mở web ở cửa sổ ẩn danh: phải hiện trang đăng nhập Cloudflare Access.
- [ ] Nhập mã OTP gửi tới email của bạn: vào được trang ghi nhận công việc.
- [ ] Thử email khác: bị từ chối.
- [ ] Mở trực tiếp `/api/sites`: cũng phải yêu cầu đăng nhập.

### 9. Sao lưu và cập nhật

```bash
npm run db:backup                  # xuất database thật ra backup-db.sql

git pull                           # lấy bản mới
npm install
npm run db:migrate:remote          # chỉ chạy migration mới (nên sao lưu trước)
npm run deploy
```

Khôi phục vào một database mới: chạy `npx wrangler d1 create mantis-db-restore`, đổi `database_name` và `database_id` trong `wrangler.toml` sang database mới, rồi:

```bash
npx wrangler d1 execute DB --remote --file=backup-db.sql --config mantis-web/wrangler.toml
npm run deploy
```

### 10. Lỗi thường gặp

| Hiện tượng | Cách xử lý |
| ---------- | ---------- |
| `Not logged in` / lỗi xác thực | `npm run login`, rồi `npm run whoami` để kiểm tra |
| `Couldn't find a D1 DB with the name or binding` | `database_id` trong `wrangler.toml` sai hoặc chưa sửa |
| `no such table` | Chưa chạy `npm run db:migrate:local` hoặc `db:migrate:remote` |
| Deploy báo domain đã có bản ghi DNS | Xóa bản ghi DNS trùng tên hoặc chọn subdomain khác |
| Lỗi CORS / API không tải sau một thời gian | Phiên Access hết hạn: tải lại trang và đăng nhập OTP lại |
| `npm run setup:config` báo file đã tồn tại | Bạn đã có `wrangler.toml`; sửa trực tiếp file đó |

### Cấu trúc thư mục

```
package.json                 scripts npm (chạy từ thư mục gốc)
mantis-web/
  wrangler.example.toml      cấu hình mẫu
  src/                       API (Hono trên Cloudflare Workers)
  web/index.html             giao diện (một file)
  migrations/                schema D1
```

---

## English

A personal web app to log hours per Mantis issue per day. It converts hours to M/D (8 h = 1.00, in 0.05 steps) and exports daily/weekly CSV. It runs on **Cloudflare Workers + D1**; the free plan is enough.

Everyone deploys **their own copy** on their own Cloudflare account. No data is shared.

### 1. Prerequisites

- [Node.js](https://nodejs.org) **22.12 or newer**.
- A [Cloudflare](https://dash.cloudflare.com/sign-up) account (free).
- (Optional) A domain added to Cloudflare, if you want your own address.

### 2. Get the code and install

```bash
git clone https://github.com/YenLethanh129/mantis-web.git
cd mantis-web
npm install
npm run login          # opens a browser to sign in to Cloudflare
```

### 3. Create the database and config file

```bash
npm run db:create      # creates D1 "mantis-db" and prints its database_id
npm run setup:config   # copies mantis-web/wrangler.example.toml -> mantis-web/wrangler.toml
```

Open `mantis-web/wrangler.toml` and set:

| Key | Value |
| --- | ----- |
| `database_id` | The value printed by `db:create` |
| `DEVELOPER` | Your name (Developer column in the Weekly CSV) |
| `workers_dev` / `[[routes]]` | Keep the defaults for a `*.workers.dev` URL, or see Step 6 for a custom domain |

`wrangler.toml` is listed in `.gitignore`, so it is never committed.

### 4. Create the tables

```bash
npm run db:migrate:local    # for local testing
npm run db:migrate:remote   # for the real database on Cloudflare
```

### 5. Run locally

```bash
npm run dev
```

Open the address shown in the terminal (usually `http://localhost:8787`). Local data lives in `.wrangler/` and is separate from production.

### 6. Deploy

```bash
npm run deploy
```

- **Option A, quick (default):** the app runs at `https://mantis-web.<subdomain>.workers.dev`.
- **Option B, custom domain:** in `wrangler.toml` set `workers_dev = false`, uncomment `[[routes]]` and fill in `pattern` (e.g. `mantis.your-domain.com`). The domain must be in your Cloudflare account with no conflicting DNS record. Wrangler creates the DNS record and HTTPS certificate.

### 7. Turn on Cloudflare Access login (required)

> ⚠️ The app has **no login of its own**. If you skip this step, anyone who knows the URL can read and change your data.

**Option A (workers.dev):**
1. Cloudflare dashboard → **Workers & Pages** → `mantis-web` → **Settings** → **Domains & Routes**.
2. On the `workers.dev` row, enable **Cloudflare Access**.
3. Go to **Zero Trust → Access → Applications**, open the new application and edit its policy to **allow only your email**.

**Option B (custom domain):**
1. **Zero Trust → Settings → Authentication**: add **One-time PIN** if it is not there.
2. **Zero Trust → Access → Applications → Add an application → Self-hosted**.
3. Enter your hostname and protect the **whole** hostname (not just `/api/*`).
4. Add an **Allow** policy with selector **Emails** = your email. Do not use `Everyone`.
5. Login methods: **One-time PIN** only.

Cloudflare menu names change over time; if you cannot find one, search the Cloudflare docs for "Access application".

### 8. Post-deploy checks

- [ ] Open the site in a private window: the Cloudflare Access login page appears.
- [ ] Enter the one-time code sent to your email: the work log page loads.
- [ ] Try another email: it is rejected.
- [ ] Open `/api/sites` directly: it also asks you to log in.

### 9. Backup and update

```bash
npm run db:backup                  # export the real database to backup-db.sql

git pull                           # get the latest version
npm install
npm run db:migrate:remote          # applies only new migrations (back up first)
npm run deploy
```

Restore into a new database: run `npx wrangler d1 create mantis-db-restore`, point `database_name` and `database_id` in `wrangler.toml` to the new database, then:

```bash
npx wrangler d1 execute DB --remote --file=backup-db.sql --config mantis-web/wrangler.toml
npm run deploy
```

### 10. Troubleshooting

| Symptom | Fix |
| ------- | --- |
| `Not logged in` / auth error | `npm run login`, then check with `npm run whoami` |
| `Couldn't find a D1 DB with the name or binding` | `database_id` in `wrangler.toml` is wrong or still a placeholder |
| `no such table` | Run `npm run db:migrate:local` or `db:migrate:remote` |
| Deploy says the domain already has a DNS record | Remove the conflicting DNS record or pick another subdomain |
| CORS error / API stops loading after a while | Access session expired: reload the page and log in again |
| `npm run setup:config` says the file exists | You already have `wrangler.toml`; edit it directly |

### Folder layout

```
package.json                 npm scripts (run from the repo root)
mantis-web/
  wrangler.example.toml      example config
  src/                       API (Hono on Cloudflare Workers)
  web/index.html             UI (single file)
  migrations/                D1 schema
```
