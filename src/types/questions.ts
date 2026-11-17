// Confession Room question contract.

export type QuestionKind = "permission" | "question" | "choice" | "text";
export type QuestionStatus = "queued" | "in_confession" | "answered";

export interface QuestionView {
  id: string;
  harness: string;
  sessionId: string;
  housemateKey?: string;
  kind: QuestionKind;
  text: string;
  options?: string[];
  askedAt: number;
  status: QuestionStatus;
  answer?: { option?: number; text?: string };
  answeredAt?: number;
}
