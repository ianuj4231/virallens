"use client";

import { FormEvent, useEffect, useState } from "react";

const API = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";
type DocumentItem = {
  id: string;
  name: string;
  versionNumber: number;
  status: string;
};
type Citation = {
  chunkId: string;
  pageNumber: number;
  documentName: string;
  versionNumber: number;
  quote: string;
};

function Spinner({ label }: { label: string }) {
  return (
    <span className="inline-flex items-center gap-2 text-sm text-slate-500">
      <span className="h-4 w-4 animate-spin rounded-full border-2 border-slate-300 border-t-slate-800" />
      {label}
    </span>
  );
}

export default function Home() {
  const [mode, setMode] = useState<"signin" | "signup">("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [signedIn, setSignedIn] = useState(false);
  const [documents, setDocuments] = useState<DocumentItem[]>([]);
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState("");
  const [message, setMessage] = useState("");
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState("");
  const [citations, setCitations] = useState<Citation[]>([]);

  async function request(path: string, options: RequestInit = {}) {
    const response = await fetch(`${API}${path}`, {
      ...options,
      credentials: "include",
    });
    const data = response.status === 204 ? null : await response.json();
    if (!response.ok) throw new Error(data?.error ?? "Request failed");
    return data;
  }
  async function loadDocuments() {
    const data = await request("/documents");
    setDocuments(data.documents);
  }
  async function authenticate(event: FormEvent) {
    event.preventDefault();
    setBusy("auth");
    setMessage("");
    try {
      await request(`/auth/${mode}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      setSignedIn(true);
      await loadDocuments();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Unable to sign in");
    } finally {
      setBusy("");
    }
  }
  async function upload(event: FormEvent) {
    event.preventDefault();
    if (!file) return;
    setBusy("upload");
    setMessage("");
    const data = new FormData();
    data.append("file", file);
    try {
      await request("/documents", { method: "POST", body: data });
      setMessage("Uploaded. Ingestion is running.");
      setFile(null);
      await loadDocuments();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Upload failed");
    } finally {
      setBusy("");
    }
  }
  async function replace(id: string, selected: File | undefined) {
    if (!selected) return;
    setBusy(`replace:${id}`);
    setMessage("");
    const data = new FormData();
    data.append("file", selected);
    try {
      await request(`/documents/${id}/replace`, { method: "POST", body: data });
      setMessage("New version uploaded. Ingestion is running.");
      await loadDocuments();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Replacement failed");
    } finally {
      setBusy("");
    }
  }
  async function ask(event: FormEvent) {
    event.preventDefault();
    setBusy("chat");
    setAnswer("");
    setCitations([]);
    try {
      const data = await request("/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question }),
      });
      setAnswer(data.answer);
      setCitations(data.citations ?? []);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Question failed");
    } finally {
      setBusy("");
    }
  }
  async function remove(id: string) {
    setBusy(`delete:${id}`);
    try {
      await request(`/documents/${id}`, { method: "DELETE" });
      await loadDocuments();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Delete failed");
    } finally {
      setBusy("");
    }
  }
  useEffect(() => {
    void request("/documents")
      .then((data) => {
        setSignedIn(true);
        setDocuments(data.documents);
      })
      .catch(() => undefined);
  }, []);
  useEffect(() => {
    if (
      !signedIn ||
      !documents.some((document) => document.status === "processing")
    )
      return;
    const timer = window.setInterval(() => {
      void loadDocuments();
    }, 2000);
    return () => window.clearInterval(timer);
  }, [signedIn, documents]);

  if (!signedIn)
    return (
      <main className="mx-auto flex min-h-screen max-w-md items-center px-6">
        <section className="w-full rounded-2xl bg-white p-8 shadow-sm ring-1 ring-slate-200">
          <p className="mb-2 text-sm font-semibold text-indigo-600">
            ViralLens
          </p>
          <h1 className="text-2xl font-semibold">Chat with your documents</h1>
          <p className="mt-2 text-sm text-slate-500">
            Answers are grounded in your uploaded files and show their sources.
          </p>
          <form onSubmit={authenticate} className="mt-8 space-y-4">
            <input
              className="w-full rounded-lg border p-3"
              type="email"
              required
              placeholder="Email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
            <input
              className="w-full rounded-lg border p-3"
              type="password"
              required
              minLength={8}
              placeholder="Password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
            {message && <p className="text-sm text-red-600">{message}</p>}
            <button
              className="w-full rounded-lg bg-slate-900 p-3 font-medium text-white"
              disabled={busy === "auth"}
            >
              {busy === "auth" ? (
                <Spinner label="Working..." />
              ) : mode === "signin" ? (
                "Sign in"
              ) : (
                "Create account"
              )}
            </button>
          </form>
          <button
            className="mt-4 text-sm text-indigo-600"
            onClick={() => setMode(mode === "signin" ? "signup" : "signin")}
          >
            {mode === "signin"
              ? "Create an account"
              : "Already have an account? Sign in"}
          </button>
        </section>
      </main>
    );

  return (
    <main className="mx-auto min-h-screen max-w-5xl px-6 py-10">
      <header className="flex items-center justify-between">
        <div>
          <p className="text-sm font-semibold text-indigo-600">ViralLens</p>
          <h1 className="text-3xl font-semibold">Your document workspace</h1>
        </div>
        <button
          className="rounded-lg border px-3 py-2 text-sm"
          onClick={async () => {
            await request("/auth/signout", { method: "POST" });
            setSignedIn(false);
          }}
        >
          Sign out
        </button>
      </header>
      <div className="mt-8 grid gap-6 lg:grid-cols-[280px_1fr]">
        <aside className="rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200">
          <h2 className="font-semibold">Documents</h2>
          <form onSubmit={upload} className="mt-4 space-y-3">
            <input
              type="file"
              accept="application/pdf"
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            />
            <button
              className="w-full rounded-lg bg-indigo-600 p-2 text-sm font-medium text-white"
              disabled={!file || busy === "upload"}
            >
              {busy === "upload" ? (
                <Spinner label="Uploading..." />
              ) : (
                "Upload PDF"
              )}
            </button>
          </form>
          <div className="mt-6 space-y-3">
            {documents.map((doc) => (
              <div key={doc.id} className="rounded-lg border p-3 text-sm">
                <div className="flex justify-between gap-2">
                  <span className="truncate font-medium">{doc.name}</span>
                  <button
                    className="text-red-600"
                    onClick={() => void remove(doc.id)}
                    disabled={busy === `delete:${doc.id}`}
                  >
                    {busy === `delete:${doc.id}` ? "…" : "Delete"}
                  </button>
                </div>
                <p className="mt-1 text-xs text-slate-500">
                  v{doc.versionNumber ?? 1} ·{" "}
                  {doc.status === "processing" ? "processing" : doc.status}
                </p>
                <label className="mt-2 inline-block cursor-pointer text-xs text-indigo-600">
                  Replace
                  <input
                    className="hidden"
                    type="file"
                    accept="application/pdf"
                    onChange={(e) => void replace(doc.id, e.target.files?.[0])}
                    disabled={busy === `replace:${doc.id}`}
                  />
                </label>
                {busy === `replace:${doc.id}` && (
                  <span className="ml-2">
                    <Spinner label="Uploading..." />
                  </span>
                )}
              </div>
            ))}
            {!documents.length && (
              <p className="text-sm text-slate-500">No documents yet.</p>
            )}
          </div>
        </aside>
        <section className="rounded-2xl bg-white p-6 shadow-sm ring-1 ring-slate-200">
          <h2 className="text-xl font-semibold">Ask a question</h2>
          <p className="mt-1 text-sm text-slate-500">
            If the documents do not support an answer, ViralLens will say so.
          </p>
          <form onSubmit={ask} className="mt-6 flex gap-3">
            <input
              className="min-w-0 flex-1 rounded-lg border p-3"
              placeholder="What does the policy say about..."
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
            />
            <button
              className="rounded-lg bg-slate-900 px-4 font-medium text-white"
              disabled={!question || busy === "chat"}
            >
              {busy === "chat" ? <Spinner label="Searching..." /> : "Ask"}
            </button>
          </form>
          {message && <p className="mt-4 text-sm text-slate-600">{message}</p>}
          {answer && (
            <div className="mt-8 border-t pt-6">
              <h3 className="font-semibold">Answer</h3>
              <p className="mt-3 whitespace-pre-wrap leading-7">{answer}</p>
              {citations.length > 0 && (
                <div className="mt-6">
                  <h3 className="font-semibold">Sources</h3>
                  <div className="mt-3 space-y-3">
                    {citations.map((citation) => (
                      <div
                        key={citation.chunkId}
                        className="rounded-lg bg-slate-50 p-3 text-sm"
                      >
                        <p className="font-medium">
                          {citation.documentName} · version{" "}
                          {citation.versionNumber} · page {citation.pageNumber}
                        </p>
                        <p className="mt-1 text-slate-600">
                          “{citation.quote}”
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </section>
      </div>
    </main>
  );
}
