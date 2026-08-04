import "dotenv/config";
import crypto from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import Busboy from "busboy";
import {
  GetObjectCommand,
  ListObjectsV2Command,
  S3Client,
} from "@aws-sdk/client-s3";
import { Upload } from "@aws-sdk/lib-storage";

const app = express();
const port = Number(process.env.PORT || 3000);
const bucket = process.env.R2_BUCKET_NAME;
const required = [
  "R2_ACCOUNT_ID",
  "R2_ACCESS_KEY_ID",
  "R2_SECRET_ACCESS_KEY",
  "R2_BUCKET_NAME",
];

if (required.some((key) => !process.env[key])) {
  console.warn("Missing R2 configuration. Copy .env.example to .env before using file routes.");
}

const s3 = new S3Client({
  region: "auto",
  endpoint: process.env.R2_ACCOUNT_ID
    ? `https://${process.env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`
    : undefined,
  credentials: process.env.R2_ACCESS_KEY_ID
    ? {
        accessKeyId: process.env.R2_ACCESS_KEY_ID,
        secretAccessKey: process.env.R2_SECRET_ACCESS_KEY,
      }
    : undefined,
});

function safeFilename(filename) {
  return path.basename(filename).replace(/[^a-zA-Z0-9._-]/g, "-");
}

app.use(express.static(path.join(path.dirname(fileURLToPath(import.meta.url)), "public")));

app.get("/api/files", async (_req, res, next) => {
  try {
    const result = await s3.send(new ListObjectsV2Command({ Bucket: bucket }));
    res.json(
      (result.Contents || []).map((object) => ({
        key: object.Key,
        size: object.Size,
        lastModified: object.LastModified,
        downloadUrl: `/api/files/${encodeURIComponent(object.Key)}`,
      })),
    );
  } catch (error) {
    next(error);
  }
});

app.post("/api/files", (req, res, next) => {
  const contentType = req.headers["content-type"] || "";
  if (!contentType.startsWith("multipart/form-data")) {
    return res.status(400).json({ error: "Expected a multipart/form-data upload." });
  }

  let upload;
  let fileSeen = false;
  let uploadError;

  const busboy = Busboy({
    headers: req.headers,
    limits: { files: 1, fileSize: 25 * 1024 * 1024 },
  });

  busboy.on("file", (fieldname, file, info) => {
    if (fieldname !== "file") {
      file.resume();
      return;
    }

    fileSeen = true;
    const key = `${crypto.randomUUID()}-${safeFilename(info.filename)}`;
    upload = new Upload({
      client: s3,
      queueSize: 1,
      partSize: 5 * 1024 * 1024,
      leavePartsOnError: false,
      params: {
        Bucket: bucket,
        Key: key,
        Body: file,
        ContentType: info.mimeType || "application/octet-stream",
        Metadata: { originalname: info.filename },
      },
    }).done();

    file.on("limit", () => {
      uploadError = new Error("File is larger than the 25 MB limit.");
      file.resume();
    });

    upload = upload.then(() => ({ key, filename: info.filename }));
  });

  busboy.on("finish", async () => {
    try {
      if (!fileSeen) return res.status(400).json({ error: "Choose a file to upload." });
      if (uploadError) return res.status(413).json({ error: uploadError.message });
      const result = await upload;
      res.status(201).json({ ...result, downloadUrl: `/api/files/${encodeURIComponent(result.key)}` });
    } catch (error) {
      next(error);
    }
  });

  req.pipe(busboy);
});

app.get("/api/files/:key", async (req, res, next) => {
  try {
    const key = req.params.key;
    const result = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
    res.setHeader("Content-Type", result.ContentType || "application/octet-stream");
    res.setHeader("Content-Disposition", `attachment; filename="${safeFilename(result.Metadata?.originalname || key)}"`);
    result.Body.pipe(res);
  } catch (error) {
    if (error.name === "NoSuchKey") return res.status(404).json({ error: "File not found." });
    next(error);
  }
});

app.use((error, _req, res, _next) => {
  console.error(error);
  res.status(500).json({ error: "Something went wrong while talking to R2." });
});

app.listen(port, () => {
  console.log(`R2 file library running at http://localhost:${port}`);
});
