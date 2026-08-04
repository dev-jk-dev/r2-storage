# R2 Streaming File Library

Small Express app that streams multipart uploads directly into a private Cloudflare R2 bucket and streams downloads back to the browser.

## Setup

1. Create an R2 bucket and an R2 API token with Object Read & Write permissions.
2. Copy `.env.example` to `.env` and fill in the values.
3. Install dependencies and start the app:

```bash
npm install
npm run dev
```

Open <http://localhost:3000>.

## API

- `POST /api/files` — multipart upload with a `file` field (25 MB maximum)
- `GET /api/files` — list stored files
- `GET /api/files/:key` — stream a file download

The upload route uses Busboy and passes the incoming file stream directly to the S3-compatible R2 client; files are not first written to local disk.
