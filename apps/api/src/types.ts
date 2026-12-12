import { Request } from "express";

export type User = { id: string; email: string };
export type AuthRequest = Request & { user?: User };

export type SearchQuery = {
  searchQuery: string;
  keywords: string[];
};

export type SearchHit = {
  id: string;
  content: string;
  pageNumber: number;
  documentName: string;
  versionNumber: number;
  blockType: string;
  sectionTitle: string | null;
  score?: number;
};
