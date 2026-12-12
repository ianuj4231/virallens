import { Request, Response } from "express";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { z } from "zod";
import { pool } from "../db";
import { config } from "../config";

const credentials = z.object({
  email: z
    .string()
    .email()
    .transform((value) => value.toLowerCase()),
  password: z.string().min(8),
});
function issueSession(
  res: Response,
  user: { id: string; email: string },
): void {
  const token = jwt.sign(
    { userId: user.id, email: user.email },
    config.jwtSecret,
    { expiresIn: "24h" },
  );
  res.cookie("access_token", token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge: 86_400_000,
  });
}

export async function signup(req: Request, res: Response): Promise<void> {
  const input = credentials.parse(req.body);
  const hash = await bcrypt.hash(input.password, 12);
  try {
    const result = await pool.query(
      `INSERT INTO users (email, password_hash) VALUES ($1,$2) RETURNING id,email`,
      [input.email, hash],
    );
    issueSession(res, result.rows[0]);
    res.status(201).json({ user: result.rows[0] });
  } catch {
    res.status(409).json({ error: "Email is already registered" });
  }
}
export async function signin(req: Request, res: Response): Promise<void> {
  const input = credentials.parse(req.body);
  const result = await pool.query(
    `SELECT id,email,password_hash FROM users WHERE email = $1`,
    [input.email],
  );
  const user = result.rows[0];
  if (!user || !(await bcrypt.compare(input.password, user.password_hash))) {
    res.status(401).json({ error: "Invalid email or password" });
    return;
  }
  issueSession(res, user);
  res.json({ user: { id: user.id, email: user.email } });
}
export function signout(_req: Request, res: Response): void {
  res.clearCookie("access_token");
  res.status(204).end();
}
