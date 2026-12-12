import "express-async-errors";
import express from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import multer from "multer";
import path from "node:path";
import { config } from "./config";
import { migrate } from "./db";
import { ensureUploadDir } from "./services/ingestion";
import { requireAuth } from "./middleware/auth";
import { signup, signin, signout } from "./controllers/auth";
import {
  listDocuments,
  uploadDocument,
  replaceDocument,
  deleteDocument,
} from "./controllers/documents";
import { chat } from "./controllers/chat";

const app = express();
const upload = multer({
  dest: path.resolve(config.uploadDir),
  limits: { fileSize: 25 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => cb(null, file.mimetype === "application/pdf"),
});
app.use(cors({ origin: config.webOrigin, credentials: true }));
app.use(express.json({ limit: "1mb" }));
app.use(cookieParser());
app.get("/health", (_req, res) => res.json({ ok: true }));
app.post("/auth/signup", signup);
app.post("/auth/signin", signin);
app.post("/auth/signout", signout);
app.get("/documents", requireAuth, listDocuments);
app.post("/documents", requireAuth, upload.single("file"), uploadDocument);
app.post(
  "/documents/:id/replace",
  requireAuth,
  upload.single("file"),
  replaceDocument,
);
app.delete("/documents/:id", requireAuth, deleteDocument);
app.post("/chat", requireAuth, chat);
app.use(
  (
    error: unknown,
    _req: express.Request,
    res: express.Response,
    _next: express.NextFunction,
  ) => {
    console.error(error);
    res
      .status(400)
      .json({
        error: error instanceof Error ? error.message : "Request failed",
      });
  },
);

void (async () => {
  await ensureUploadDir();
  await migrate();
  app.listen(config.port, () =>
    console.log(`API listening on http://localhost:${config.port}`),
  );
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
